/**
 * generatePlanet.ts — ONE game-truth planet generator: elevation ⊕ biome type.
 *
 * This is the single source every downstream consumer reads, so what you SEE equals what the game
 * PLAYS on:
 *   - the board renderer drapes a realistic surface over it and colours it by biome,
 *   - `toMapData()` emits the exact `mapData` contract the engine bakes to (`pathfinding`,
 *     `placement`, `cost` all read that),
 *   - a mesh built from it (vertex colour = biome, via `terrainDictionary`) bakes back to the SAME
 *     types — so a hand-authored `.glb` painted to the dictionary is a drop-in replacement.
 *
 * It composes the tested `heightfield` (elevation) with `biome` (moisture/temperature → type). Pure:
 * seeded noise only, no three.js, no React. Same params → same world everywhere.
 */
import { waterEdgeMask } from './waterEdges';
import { axialToWorld } from './hex';
import {
  generateHeightfield,
  type Heightfield,
  type HeightfieldParams,
} from './heightfield';
import {
  classifyBiome,
  makeMoistureSampler,
  makeTemperatureSampler,
  type BiomeProfile,
} from './biome';
import { heightToLayer, type RoundingMode } from './layers';
import { loadPlanetMap, type PlanetMap } from './mapData';
import type { TerrainType } from './terrain';

/** Everything that determines a whole planet: its shape (heightfield) plus its biome climate. */
export interface PlanetParams extends HeightfieldParams {
  /** `terran` (seas, greenery, deserts) or `lunar` (barren, no water). Default `terran`. */
  profile?: BiomeProfile;
  /** Moisture-field frequency (lower = broader wet/dry regions). Default 0.35. */
  moistureScale?: number;
  /** Temperature-field frequency. Default 0.25. */
  temperatureScale?: number;
}

/** One cell of game truth: where the ground is and what kind of ground it is. */
export interface PlanetCell {
  q: number;
  r: number;
  elevation: number;
  type: TerrainType;
  /** Steps out of this cell that cross water — see `./waterEdges.ts`. */
  waterEdges?: number;
}

/** A fully generated planet: elevation + biome, with the samplers the renderer and bake share. */
export interface GeneratedPlanet {
  params: PlanetParams;
  profile: BiomeProfile;
  field: Heightfield;
  cells: PlanetCell[];
  /** Continuous ground height at world `(x, z)` — for the draped render surface. */
  sampleElevation(x: number, z: number): number;
  /** Continuous terrain type at world `(x, z)` — for per-vertex biome colour. */
  sampleType(x: number, z: number): TerrainType;
  /** Terrain type at hex cell `(q, r)`; `undefined` outside the disc. */
  typeAt(q: number, r: number): TerrainType | undefined;
  /**
   * Emit the engine's terrain contract (`mapData`) directly from game truth — the same
   * `{ q, r, height, layer, type }` a mesh bake produces, so the two paths agree.
   */
  toMapData(planetId: string, layerSize?: number, rounding?: RoundingMode): PlanetMap;
}

const cellKey = (q: number, r: number): string => `${q},${r}`;

/** Generate a planet's game truth (elevation + biome type) deterministically from `params`. */
export function generatePlanet(params: PlanetParams): GeneratedPlanet {
  const profile: BiomeProfile = params.profile ?? 'terran';
  const field = generateHeightfield(params);
  const { layout } = params;
  const seaLevelY = field.seaLevelY;

  // Adaptive relief: normalise the biome bands to the planet's ACTUAL peak, not the theoretical
  // maxElevation. Seeded fBm rarely reaches its ceiling, so a fixed ceiling would leave the tallest
  // ground stuck in the "hill" band and no mountains/snow would ever appear. Using the real peak
  // makes the highest ground read as mountain/snow on every planet, however tall it actually got.
  const peak = field.cells.reduce((m, c) => Math.max(m, c.elevation), seaLevelY + 1e-6);
  const biomeMax = Math.max(peak, params.maxElevation * 0.5);

  const moist = makeMoistureSampler(params.seed, params.moistureScale ?? 0.35);
  // Gentle altitude lapse (0.3) so only the coldest high ground snows; the rest stays rock.
  const temp = makeTemperatureSampler(params.seed, params.temperatureScale ?? 0.25, biomeMax, 0.3);

  const sampleType = (x: number, z: number): TerrainType => {
    const elevation = field.sampleElevation(x, z);
    return classifyBiome(profile, {
      elevation,
      seaLevelY,
      maxElevation: biomeMax,
      moisture: moist(x, z),
      temperature: temp(x, z, elevation),
    });
  };

  // Per-cell game truth, sampled at each hex centre (matches how the bake lays its grid).
  const cells: PlanetCell[] = [];
  const typeMap = new Map<string, TerrainType>();
  for (const cell of field.cells) {
    const p = axialToWorld({ q: cell.q, r: cell.r }, layout);
    const type = sampleType(p.x, p.z);
    // Which steps out of this cell cross water too thin for the grid to hold. Computed here,
    // where the continuous sampler lives — nothing downstream can recover it from the tiles.
    const waterEdges = waterEdgeMask({ q: cell.q, r: cell.r }, layout, sampleType);
    cells.push({ q: cell.q, r: cell.r, elevation: cell.elevation, type, waterEdges });
    typeMap.set(cellKey(cell.q, cell.r), type);
  }

  return {
    params,
    profile,
    field,
    cells,
    sampleElevation: field.sampleElevation,
    sampleType,
    typeAt: (q, r) => typeMap.get(cellKey(q, r)),
    toMapData: (planetId, layerSize = 1, rounding: RoundingMode = 'round') =>
      loadPlanetMap({
        planetId,
        tiles: cells.map((c) => ({
          q: c.q,
          r: c.r,
          height: c.elevation,
          layer: heightToLayer(c.elevation, layerSize, rounding),
          type: c.type,
          waterEdges: c.waterEdges,
        })),
      }),
  };
}
