/**
 * planetField.ts — a baked planet as a CONTINUOUS field, so real art can drive the board render.
 *
 * `mapData` (`./mapData.ts`) is the far end of the pipeline: a few hundred discrete hex cells, and
 * the only thing the rules read. It is deliberately not a render source — `BiomePlanet` drapes a
 * mesh of ~21k vertices and needs `sampleElevation(x, z)` at *any* point, which a hex list cannot
 * answer. That's why a baked `.glb` couldn't be shown on `/board`: the bake emitted cells, and the
 * renderer wanted a field.
 *
 * This module is the missing half. The offline bake raycasts the art onto a square raster of
 * elevation + terrain type (`tools/bake-planet.ts`); {@link fieldPlanet} wraps that raster in the
 * same `GeneratedPlanet` shape `generatePlanet` produces, so authored art and procedural planets are
 * interchangeable everywhere — same renderer, same placement rules, same `toMapData`. The `.glb`
 * itself never ships: a raster is a couple of hundred KB where the source art is hundreds of MB.
 *
 * NORMALISED STORAGE. Heights are a fraction of the planet's radius, not world units, and the datum
 * sits at the lowest point (matching `heightfield.ts`, where elevation is ≥ 0 and sea level is
 * somewhere above it). So one bake renders correctly at whatever radius the board gives a slot, and
 * a re-bake at a different mesh scale changes nothing downstream.
 *
 * Pure: no three.js, no React, no `Date.now()`.
 */
import { axialToWorld, hexesInRange, type Layout } from './hex';
import { heightToLayer, type RoundingMode } from './layers';
import { loadPlanetMap, type PlanetMap } from './mapData';
import { TERRAIN_TYPES, type TerrainType } from './terrain';
import type { BiomeProfile } from './biome';
import type { HexCell, Heightfield, HeightfieldParams } from './heightfield';
import type { GeneratedPlanet, PlanetCell, PlanetParams } from './generatePlanet';
import { planetLayout, hexRadiusCells, PLANET_WORLD_RADIUS, DEFAULT_HEX_CELL_SIZE } from './planetPresets';

/** A baked planet raster. Row-major, `resolution × resolution` samples spanning the planet's square extent. */
export interface PlanetFieldData {
  planetId: string;
  /** Samples per side. */
  resolution: number;
  /** Elevation as a fraction of the planet's RADIUS, datum (lowest point) at 0. */
  heights: number[];
  /** Terrain type as an index into `TERRAIN_TYPES`. */
  types: number[];
  /** Sea level, in the same normalised units as `heights`. */
  seaLevel: number;
  /**
   * Where this field's zero sits above the ART's lowest geometry, in the same normalised units.
   *
   * The two do not have to coincide, and on sculpted art they don't. A field's zero is the lowest
   * point a downward ray HIT — the deepest visible surface. The renderer seats a planet by its
   * lowest GEOMETRY (`FittedModel` with `align: 'base'`), which includes the underside no ray can
   * reach. On the Minecraft worlds those are the same plane and this is ~0; on Zy the underside
   * dips a further 1.6% of the radius, and without this every piece stood that far inside the
   * ground. Consumers lower the art by this much so "where the data says the ground is" and
   * "where the art draws the ground" are the same height.
   *
   * Defaults to 0 for fields baked before it existed, which is the correct value for those.
   */
  baseOffset: number;
}

export interface FieldPlanetOptions {
  /** Physical radius to render at — the board's locked datum radius by default. */
  worldRadius?: number;
  /** Hex grid cell size (world units) — the independent grid knob. */
  cellSize?: number;
  profile?: BiomeProfile;
  /**
   * Multiplies elevation. `1` (default) is the art's true proportions.
   *
   * Applied to the FIELD, not just the render, so the mesh and `toMapData` move together and
   * "see == play == bake" still holds. It exists because a Minecraft world normalised to a board
   * planet is very flat — Acra's whole relief is ~11% of its radius, against ~40% on a generated
   * planet — so exaggeration may be needed to make elevation readable. Raising it is a game-design
   * decision, which is why the default lies about nothing.
   */
  reliefScale?: number;
}

const clamp01 = (t: number): number => (t < 0 ? 0 : t > 1 ? 1 : t);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Validate a raw baked field, so a truncated or mis-shaped file fails loudly at load rather than
 * rendering a silently wrong planet (the same contract `loadPlanetMap` enforces for cells).
 */
export function loadPlanetField(raw: unknown): PlanetFieldData {
  if (!raw || typeof raw !== 'object') throw new Error('planet field: expected a JSON object');
  const f = raw as Record<string, unknown>;
  const resolution = Number(f.resolution);
  if (!Number.isInteger(resolution) || resolution < 2) {
    throw new Error(`planet field: bad resolution ${String(f.resolution)}`);
  }
  const expected = resolution * resolution;
  if (!Array.isArray(f.heights) || f.heights.length !== expected) {
    throw new Error(`planet field: expected ${expected} heights, got ${(f.heights as unknown[])?.length}`);
  }
  if (!Array.isArray(f.types) || f.types.length !== expected) {
    throw new Error(`planet field: expected ${expected} types, got ${(f.types as unknown[])?.length}`);
  }
  const heights = (f.heights as unknown[]).map(Number);
  if (heights.some((h) => !Number.isFinite(h))) throw new Error('planet field: non-finite height');
  const types = (f.types as unknown[]).map(Number);
  if (types.some((t) => !Number.isInteger(t) || t < 0 || t >= TERRAIN_TYPES.length)) {
    throw new Error('planet field: terrain type index out of range');
  }
  const seaLevel = Number(f.seaLevel);
  if (!Number.isFinite(seaLevel)) throw new Error('planet field: non-finite seaLevel');
  // Optional, unlike the rest: fields baked before `baseOffset` existed are still valid, and 0 is
  // what they meant. A present-but-broken value is still an error — silence there would put every
  // piece on that planet at the wrong height with nothing to show for it.
  const rawOffset = f.baseOffset;
  if (rawOffset !== undefined && !Number.isFinite(Number(rawOffset))) {
    throw new Error('planet field: non-finite baseOffset');
  }
  return {
    planetId: String(f.planetId ?? 'baked'),
    resolution,
    heights,
    types,
    seaLevel,
    baseOffset: rawOffset === undefined ? 0 : Number(rawOffset),
  };
}

/**
 * Wrap a baked raster as a {@link GeneratedPlanet}, interchangeable with `generatePlanet` output.
 *
 * Elevation samples bilinearly (a smooth surface for the draped mesh); type samples nearest
 * (a discrete label has no meaningful in-between). Hex cells take a MODAL type and MEDIAN elevation
 * over the raster samples inside the cell, rather than a single point read: at a 192² raster over a
 * ~160-cell planet each hex covers roughly 200 samples, and point-reading the centre would throw
 * away the other 199 — the same reason the mesh bake samples a ring per cell.
 */
export function fieldPlanet(data: PlanetFieldData, options: FieldPlanetOptions = {}): GeneratedPlanet {
  const worldRadius = options.worldRadius ?? PLANET_WORLD_RADIUS;
  const cellSize = options.cellSize ?? DEFAULT_HEX_CELL_SIZE;
  const profile: BiomeProfile = options.profile ?? 'terran';
  const relief = options.reliefScale ?? 1;
  const { resolution: res, heights, types } = data;

  /** World (x, z) → fractional raster coordinates, clamped to the grid. */
  const toGrid = (v: number): number => clamp01((v / worldRadius + 1) / 2) * (res - 1);
  const at = (row: number, col: number): number => row * res + col;
  const scale = worldRadius * relief;

  const sampleElevation = (x: number, z: number): number => {
    const gx = toGrid(x);
    const gz = toGrid(z);
    const x0 = Math.floor(gx);
    const z0 = Math.floor(gz);
    const x1 = Math.min(x0 + 1, res - 1);
    const z1 = Math.min(z0 + 1, res - 1);
    const tx = gx - x0;
    const tz = gz - z0;
    const top = lerp(heights[at(z0, x0)], heights[at(z0, x1)], tx);
    const bottom = lerp(heights[at(z1, x0)], heights[at(z1, x1)], tx);
    return lerp(top, bottom, tz) * scale;
  };

  const sampleType = (x: number, z: number): TerrainType =>
    TERRAIN_TYPES[types[at(Math.round(toGrid(z)), Math.round(toGrid(x)))]];

  /** Modal type + median elevation over every raster sample within `radius` of `(x, z)`. */
  const sampleCell = (x: number, z: number, radius: number): { elevation: number; type: TerrainType } => {
    const step = (2 * worldRadius) / (res - 1); // world units per raster sample
    const span = Math.max(1, Math.round(radius / step));
    const cx = Math.round(toGrid(x));
    const cz = Math.round(toGrid(z));

    const found: number[] = [];
    const counts = new Array<number>(TERRAIN_TYPES.length).fill(0);
    for (let dz = -span; dz <= span; dz++) {
      for (let dx = -span; dx <= span; dx++) {
        if (dx * dx + dz * dz > span * span) continue; // stay inside the cell, not its bounding box
        const row = cz + dz;
        const col = cx + dx;
        if (row < 0 || row >= res || col < 0 || col >= res) continue;
        found.push(heights[at(row, col)]);
        counts[types[at(row, col)]]++;
      }
    }
    if (found.length === 0) return { elevation: sampleElevation(x, z), type: sampleType(x, z) };

    found.sort((a, b) => a - b);
    const mid = found.length >> 1;
    const elevation =
      (found.length % 2 === 1 ? found[mid] : (found[mid - 1] + found[mid]) / 2) * scale;

    let best = 0;
    for (let i = 1; i < counts.length; i++) if (counts[i] > counts[best]) best = i;
    return { elevation, type: TERRAIN_TYPES[best] };
  };

  const layout: Layout = planetLayout(cellSize);
  const radius = hexRadiusCells(cellSize, worldRadius);
  const seaLevelY = data.seaLevel * scale;

  const cells: PlanetCell[] = hexesInRange(radius).map((hex) => {
    const p = axialToWorld(hex, layout);
    const { elevation, type } = sampleCell(p.x, p.z, cellSize * 0.5);
    return { q: hex.q, r: hex.r, elevation, type };
  });

  const byCell = new Map(cells.map((c) => [`${c.q},${c.r}`, c]));
  const hexCells: HexCell[] = cells.map((c) => ({ q: c.q, r: c.r, elevation: c.elevation }));

  // `HeightfieldParams` describes how a planet was GENERATED, which a baked one wasn't. It is filled
  // in with the shape the field actually has so anything reading it sees the truth, not defaults.
  const peak = cells.reduce((m, c) => Math.max(m, c.elevation), 0);
  const params: HeightfieldParams = {
    radius,
    seed: 0,
    maxElevation: peak,
    seaLevel: peak > 0 ? seaLevelY / peak : 0,
    layout,
    noiseScale: 0,
    islandFalloff: 0,
  };

  const field: Heightfield = {
    params,
    radius,
    cells: hexCells,
    get: (q, r) => byCell.get(`${q},${r}`)?.elevation ?? 0,
    sampleElevation,
    seaLevelY,
  };

  return {
    params: { ...params, profile } as PlanetParams,
    profile,
    field,
    cells,
    sampleElevation,
    sampleType,
    typeAt: (q, r) => byCell.get(`${q},${r}`)?.type,
    toMapData: (planetId, layerSize = 1, rounding: RoundingMode = 'round') =>
      loadPlanetMap({
        planetId,
        tiles: cells.map((c) => ({
          q: c.q,
          r: c.r,
          height: c.elevation,
          layer: heightToLayer(c.elevation, layerSize, rounding),
          type: c.type,
        })),
      }) as PlanetMap,
  };
}
