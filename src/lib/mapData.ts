/**
 * mapData.ts — the bake output schema and loader: the ONE terrain contract.
 *
 * The offline bake (Blender mesh → downward raycast → snap layer → classify type) emits
 * one `PlanetMap` per planet. At runtime the engine reads ONLY this — never the mesh
 * (`ART_SPEC.md` §0/§3). Art can be re-exported and re-baked without any code change, so
 * when the art team delivers `.glb` files we regenerate `mapData` and plug it in.
 *
 * A tile carries NO `cost`: cost is computed per move, per piece (see `./cost.ts`), because
 * elevation + per-piece speed enforce travel cost and terrain surcharge applies only where
 * needed — a static per-tile cost would be wrong. Pure: no three.js, no React.
 */
import type { TerrainType } from './terrain';
import { TERRAIN_TYPES } from './terrain';

/** One baked hex: its terrain type and where its ground sits, horizontally and vertically. */
export interface MapTile {
  q: number;
  r: number;
  /** Raw ground height from the raycast, in world-Y units (pre-snap; kept for rendering). */
  height: number;
  /** Discrete ground layer — `heightToLayer(height, …)` at bake time (see `./layers.ts`). */
  layer: number;
  /** Terrain/biome type sampled from the vertex-colour layer. */
  type: TerrainType;
  /**
   * Six-bit mask of the steps out of this tile that cross water — see `./waterEdges.ts`.
   *
   * Optional: a map baked before this existed simply has none, and routing falls back to
   * per-cell types alone (the behaviour that let a truck cross a thin channel).
   */
  waterEdges?: number;
  /**
   * Nuclear wasteland (a Nuclear Warhead struck its ground — `nuclear_wasteland`, founder
   * 2026-12-25): nothing is built, placed, driven, sailed, landed or stopped here; a flyer may only
   * pass over. Set by `withWasteland` (src/lib/wasteland.ts), never baked.
   */
  wasteland?: boolean;
}

/** All baked tiles for one planet, with O(1) lookup. */
export interface PlanetMap {
  planetId: string;
  tiles: MapTile[];
  /** The tile at `(q, r)`, or `undefined` if outside the baked extent. */
  tileAt(q: number, r: number): MapTile | undefined;
}

const cellKey = (q: number, r: number): string => `${q},${r}`;

const TYPE_SET: ReadonlySet<string> = new Set(TERRAIN_TYPES);

/** Shape of a raw baked planet before validation (e.g. parsed from `mapData.json`). */
export interface RawPlanetMap {
  planetId: string;
  tiles: readonly {
    q: number;
    r: number;
    height: number;
    layer: number;
    type: string;
    /** Channel marks; kept when a whole 6-bit mask, ignored otherwise. */
    waterEdges?: number;
  }[];
}

/**
 * Validate a raw baked planet and build its `PlanetMap` with lookup.
 *
 * Throws on malformed input — a missing field, a non-finite number, an unknown terrain
 * type, or duplicate cells — so a bad bake fails loudly at load rather than silently
 * mis-rendering. Unknown `type` strings are rejected against `TERRAIN_TYPES`; when the
 * real type dictionary lands, that set updates and this validation follows automatically.
 */
export function loadPlanetMap(raw: RawPlanetMap): PlanetMap {
  if (!raw || typeof raw.planetId !== 'string' || raw.planetId.length === 0) {
    throw new Error('mapData: planetId must be a non-empty string');
  }
  if (!Array.isArray(raw.tiles)) {
    throw new Error(`mapData: ${raw.planetId} tiles must be an array`);
  }

  const map = new Map<string, MapTile>();
  const tiles: MapTile[] = [];

  for (const t of raw.tiles) {
    for (const field of ['q', 'r', 'height', 'layer'] as const) {
      if (typeof t[field] !== 'number' || !Number.isFinite(t[field])) {
        throw new Error(
          `mapData: ${raw.planetId} tile has non-finite ${field}: ${JSON.stringify(t)}`,
        );
      }
    }
    if (!Number.isInteger(t.layer)) {
      throw new Error(`mapData: ${raw.planetId} tile layer must be an integer: ${t.layer}`);
    }
    if (!TYPE_SET.has(t.type)) {
      throw new Error(`mapData: ${raw.planetId} tile has unknown type "${t.type}"`);
    }
    const key = cellKey(t.q, t.r);
    if (map.has(key)) {
      throw new Error(`mapData: ${raw.planetId} has duplicate cell (${t.q}, ${t.r})`);
    }
    const tile: MapTile = {
      q: t.q,
      r: t.r,
      height: t.height,
      layer: t.layer,
      type: t.type as TerrainType,
    };
    // The channel marks (`./waterEdges.ts`). Dropped here until 2026-12-24, so the route finder
    // never saw one and a truck could still cross a thin river on an unpainted planet.
    if (Number.isInteger(t.waterEdges) && t.waterEdges! > 0 && t.waterEdges! <= 0b111111) {
      tile.waterEdges = t.waterEdges;
    }
    map.set(key, tile);
    tiles.push(tile);
  }

  return {
    planetId: raw.planetId,
    tiles,
    tileAt: (q, r) => map.get(cellKey(q, r)),
  };
}
