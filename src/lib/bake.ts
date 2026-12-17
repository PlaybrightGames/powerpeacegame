/**
 * bake.ts — the pure core of the raycast bake: hex grid → sample → snap layer → classify type.
 *
 * This is the build-time step that turns a planet mesh into `mapData` (`ART_SPEC.md` §3). It is
 * framework-agnostic: it lays one hex grid over the planet (in the planet's LOCAL, canonical
 * orientation) and, for each hex centre, asks a `sampler` for the ground height and terrain signal
 * there — then snaps the height to a discrete layer and classifies the type.
 *
 * The `sampler` is the ONLY thing that touches the mesh; supply the three.js downward-raycast
 * version (`./raycastSampler.ts`) in the real pipeline, or a fake one in tests. So this core has no
 * three.js dependency and is fully unit-testable. Cells the ray misses (outside the planet's
 * extent) are dropped. Pure: no three.js, no React, no `Date.now()`.
 *
 * TWO terrain signals, tried in order:
 *   1. the **block name** the sampler reports (`./blockDictionary.ts`) — exact, and the only signal
 *      the Minecraft-sourced art carries, since its materials share one texture atlas;
 *   2. the **vertex colour** (`./terrainDictionary.ts`) — for art painted with a COLOR_0 layer,
 *      which is what our own generated planets ship.
 */
import { hexesInRange, axialToWorld, type Layout } from './hex';
import { heightToLayer, type RoundingMode } from './layers';
import { classifyColor, DEFAULT_TERRAIN_DICTIONARY, type ColorDictionary, type RGB } from './terrainDictionary';
import { classifyBlock, DEFAULT_BLOCK_DICTIONARY, type BlockDictionary } from './blockDictionary';
import { TERRAIN_TYPES, type TerrainType } from './terrain';
import { loadPlanetMap, type PlanetMap } from './mapData';
import type { PlanetFieldData } from './planetField';

/** What the mesh sampler returns at a world `(x, z)`: the ground height and its terrain signal. */
export interface RaycastSample {
  /** Ground height in world-Y units (from the raycast hit). */
  height: number;
  /** Vertex colour at the hit, for terrain-type classification. */
  color: RGB;
  /** Name of the object hit, when the art labels terrain that way (e.g. `Green_Terracotta`). */
  block?: string;
}

/** Samples the mesh at a world `(x, z)`; returns `null` when the ray misses (outside the mesh). */
export type HeightColorSampler = (x: number, z: number) => RaycastSample | null;

/** Everything the bake needs besides the mesh sampler. */
export interface BakeParams {
  /** Planet id the emitted map is tagged with. */
  planetId: string;
  /** Hex-disc radius in cells — the planet's grid extent (§10-pending). */
  radius: number;
  /** Hex layout (size/orientation) — the same spec for every planet. */
  layout: Layout;
  /** World-Y units per vertical layer (see `./layers.ts`). */
  layerSize: number;
  /** How raw heights snap to layers; `round` by default. */
  layerRounding?: RoundingMode;
  /** Colour→type dictionary; the placeholder palette by default. */
  dictionary?: ColorDictionary;
  /** Block-name→type dictionary, used when the sampler reports a block name. */
  blocks?: BlockDictionary;
  /**
   * How many points to sample per hex. `1` (the default) reads the centre only.
   *
   * Higher values add a ring inside the cell and take the **modal** type and **median** height
   * across the hits, which matters when one hex covers a lot of ground: at the default grid a
   * planet is ~400 cells, so a 1296-block-wide world puts ~65×65 blocks under each hex, and a
   * single stray water block at the centre would otherwise type the whole cell as ocean.
   */
  samplesPerCell?: number;
  /**
   * Called once per block name the dictionary doesn't cover. An unmapped block falls back to the
   * colour path, which for texture-atlas art means a wrong-but-plausible type — so the bake reports
   * them rather than letting a whole planet come out one type without anything failing.
   */
  onUnknownBlock?: (name: string) => void;
}

/** Sample offsets within a cell: the centre, plus `count - 1` points on a ring around it. */
function cellSampleOffsets(count: number, ringRadius: number): Array<[number, number]> {
  const offsets: Array<[number, number]> = [[0, 0]];
  const ring = Math.max(0, Math.floor(count) - 1);
  for (let i = 0; i < ring; i++) {
    const angle = (2 * Math.PI * i) / ring;
    offsets.push([Math.cos(angle) * ringRadius, Math.sin(angle) * ringRadius]);
  }
  return offsets;
}

/** Middle value of an unsorted list (mean of the middle two when even). Assumes non-empty. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Most common type; ties break on `TERRAIN_TYPES` order so the bake is deterministic. */
function modalType(types: TerrainType[]): TerrainType {
  const counts = new Map<TerrainType, number>();
  for (const t of types) counts.set(t, (counts.get(t) ?? 0) + 1);
  let best = types[0];
  let bestCount = 0;
  for (const type of TERRAIN_TYPES) {
    const n = counts.get(type) ?? 0;
    if (n > bestCount) {
      best = type;
      bestCount = n;
    }
  }
  return best;
}

/** Block name first, vertex colour second. */
export function classifySample(
  sample: RaycastSample,
  dictionary: ColorDictionary,
  blocks: BlockDictionary,
  onUnknownBlock?: (name: string) => void,
): TerrainType {
  if (sample.block) {
    const byName = classifyBlock(sample.block, blocks);
    if (byName) return byName;
    onUnknownBlock?.(sample.block);
  }
  return classifyColor(sample.color, dictionary);
}

/**
 * Bake a planet's `mapData` from `params` and a mesh `sampler`.
 *
 * Lays a hex disc of `radius` cells, samples each cell, and emits one `MapTile` per hex the ray
 * hits: `{ q, r, height, layer, type }`. Cells where every sample misses are skipped (they're
 * beyond the planet's surface). The result is validated through `loadPlanetMap`, so a malformed
 * bake fails loudly.
 */
export function bakePlanetMap(params: BakeParams, sampler: HeightColorSampler): PlanetMap {
  const dictionary = params.dictionary ?? DEFAULT_TERRAIN_DICTIONARY;
  const blocks = params.blocks ?? DEFAULT_BLOCK_DICTIONARY;
  const rounding = params.layerRounding ?? 'round';
  // Keep the ring well inside the cell so neighbouring cells don't sample each other's ground.
  const offsets = cellSampleOffsets(params.samplesPerCell ?? 1, params.layout.size * 0.55);

  const tiles = [];
  for (const hex of hexesInRange(params.radius)) {
    const p = axialToWorld(hex, params.layout);

    const heights: number[] = [];
    const types: TerrainType[] = [];
    for (const [dx, dz] of offsets) {
      const sample = sampler(p.x + dx, p.z + dz);
      if (!sample) continue; // ray missed the mesh → nothing under this point
      heights.push(sample.height);
      types.push(classifySample(sample, dictionary, blocks, params.onUnknownBlock));
    }
    if (heights.length === 0) continue; // every sample missed → outside the planet extent

    const height = median(heights);
    tiles.push({
      q: hex.q,
      r: hex.r,
      height,
      layer: heightToLayer(height, params.layerSize, rounding),
      type: modalType(types),
    });
  }

  return loadPlanetMap({ planetId: params.planetId, tiles });
}

// ── Field bake ───────────────────────────────────────────────────────────────

/** Everything the field bake needs besides the mesh sampler. */
export interface FieldBakeParams {
  planetId: string;
  /** Samples per side of the square raster. */
  resolution: number;
  /** World radius the raster spans — half the planet's footprint. */
  worldRadius: number;
  dictionary?: ColorDictionary;
  blocks?: BlockDictionary;
  onUnknownBlock?: (name: string) => void;
}

/**
 * Bake a planet mesh into a CONTINUOUS field (`./planetField.ts`) rather than hex cells.
 *
 * This is what lets authored art drive the board render: `bakePlanetMap` emits the few hundred
 * cells the rules read, which is far too coarse to drape a mesh over, whereas this samples a dense
 * square raster the renderer can interpolate at any point. Both come from the same rays, so the
 * picture and the rules cannot drift.
 *
 * Output is NORMALISED — elevation as a fraction of `worldRadius`, datum at the lowest sample — so
 * one bake renders correctly at whatever radius a board slot gives the planet, and a re-export at a
 * different mesh scale changes nothing downstream.
 */
export function bakePlanetField(params: FieldBakeParams, sampler: HeightColorSampler): PlanetFieldData {
  const dictionary = params.dictionary ?? DEFAULT_TERRAIN_DICTIONARY;
  const blocks = params.blocks ?? DEFAULT_BLOCK_DICTIONARY;
  const { resolution: res, worldRadius: radius } = params;
  if (!Number.isInteger(res) || res < 2) throw new Error(`bakePlanetField: bad resolution ${res}`);
  if (!(radius > 0)) throw new Error(`bakePlanetField: bad worldRadius ${radius}`);

  // A point the ray misses is OFF the planet: 'space', not 'ocean'. It used to be ocean, which gave
  // the waterless Moon Zy four "water" cells at the corners of its hex grid, where the grid reaches
  // past the round edge of the art (founder, 2026-12-17: "did we put that water there?").
  const offPlanetIndex = TERRAIN_TYPES.indexOf('space');
  const raw = new Array<number>(res * res).fill(Number.NaN);
  const types = new Array<number>(res * res).fill(offPlanetIndex);
  let min = Infinity;

  for (let row = 0; row < res; row++) {
    const z = -radius + (2 * radius * row) / (res - 1);
    for (let col = 0; col < res; col++) {
      const x = -radius + (2 * radius * col) / (res - 1);
      const sample = sampler(x, z);
      if (!sample) continue; // ray missed → filled with the datum below
      const i = row * res + col;
      raw[i] = sample.height;
      types[i] = TERRAIN_TYPES.indexOf(
        classifySample(sample, dictionary, blocks, params.onUnknownBlock),
      );
      if (sample.height < min) min = sample.height;
    }
  }
  if (!Number.isFinite(min)) throw new Error('bakePlanetField: every ray missed the mesh');

  // Shift the datum to the lowest point and normalise by the radius, matching `heightfield.ts`
  // (elevation ≥ 0, sea level somewhere above it). The sampler's own zero IS sea level, so sea
  // level lands wherever that sits once shifted.
  const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
  const heights = raw.map((h) => round4(((Number.isFinite(h) ? h : min) - min) / radius));

  return {
    planetId: params.planetId,
    resolution: res,
    heights,
    types,
    seaLevel: round4(-min / radius),
    // 0 here, deliberately: this function only ever sees SAMPLES, and the offset is the distance
    // between the lowest sample and the model's lowest geometry — a fact about the mesh. Only the
    // caller holding the loaded mesh can measure it, so `tools/bake-planet.ts` fills it in. 0 is
    // also the honest default: with no mesh to compare against, the two grounds are the same.
    baseOffset: 0,
  };
}
