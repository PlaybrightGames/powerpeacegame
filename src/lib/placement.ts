/**
 * placement.ts — where a thing may be placed on the board.
 *
 * Everything on the board (a nation flag, a facility, a settlement, a grounded unit) has a
 * `BoardPosition` — planet-local `{planetId, q, r, layer}` on a surface, or a world cell in the
 * travel space. This module answers "may X go on cell (q, r)?" as a pure, testable check, composed
 * from parts that don't depend on undecided game-design:
 *   - TERRAIN buildability (is the ground valid to build on) — derived from the baked `mapData`,
 *   - OCCUPANCY (is the cell already taken) — a set of occupied cell keys the caller supplies,
 *   - TERRITORY (is it land you're allowed to build on) — a predicate the caller supplies, so the
 *     eventual territory model (radius around your flag, claimed cells, …) plugs in without changes.
 *
 * Type-specific rules (a port must be on a coast cell, a mine on a resource cell, some things are
 * auto-placed rather than player-placed) layer ON TOP of this via the caller's own checks. Pure: no
 * three.js, no React, no DB.
 */
import { axialNeighbors, axialDistance, type Axial } from './hex';
import type { PlanetMap } from './mapData';
import type { TerrainType } from './terrain';

/** Tunable terrain rules for buildability. */
export interface BuildRules {
  /** Terrain types nothing can be built on. Default: ocean and space (water / the void). */
  nonBuildableTypes?: readonly TerrainType[];
  /**
   * Optional max layer difference to any neighbour for a cell to count as "flat enough" to build.
   * Undefined (default) skips the slope check — any buildable-type cell qualifies.
   */
  maxSlope?: number;
}

const DEFAULT_NON_BUILDABLE: readonly TerrainType[] = ['ocean', 'space'];

/**
 * True when cell `(q, r)` is valid GROUND to build on: it exists, its terrain type is buildable,
 * and (if `maxSlope` is set) it isn't too steep relative to its neighbours. This is terrain only —
 * occupancy and territory are separate ({@link canPlace}).
 */
export function isBuildable(
  map: PlanetMap,
  q: number,
  r: number,
  rules: BuildRules = {},
): boolean {
  const tile = map.tileAt(q, r);
  if (!tile) return false;
  const nonBuildable = rules.nonBuildableTypes ?? DEFAULT_NON_BUILDABLE;
  if (nonBuildable.includes(tile.type)) return false;
  if (rules.maxSlope !== undefined) {
    for (const nb of axialNeighbors({ q, r })) {
      const nt = map.tileAt(nb.q, nb.r);
      if (nt && Math.abs(nt.layer - tile.layer) > rules.maxSlope) return false;
    }
  }
  return true;
}

/** Why a placement failed (or that it's allowed). */
export type PlaceResult =
  | { ok: true }
  | { ok: false; reason: 'off-map' | 'unbuildable-terrain' | 'occupied' | 'outside-territory' };

/** Inputs for a placement check on one planet. */
export interface PlaceContext {
  map: PlanetMap;
  /** Keys `"q,r"` of cells already taken on this planet (facilities, settlements, flags). */
  occupied?: ReadonlySet<string>;
  /** Optional territory gate: true when the placing nation may build on this cell. */
  inTerritory?: (q: number, r: number) => boolean;
  rules?: BuildRules;
}

/** The cell key used in the occupancy set — `"q,r"`. */
export const cellKey = (q: number, r: number): string => `${q},${r}`;

/**
 * May something be placed on cell `(q, r)` for the given context? Checks terrain, occupancy, and
 * (if supplied) territory, in that order, returning the first failure's reason. Type-specific rules
 * are the caller's responsibility on top of an `ok` result.
 */
export function canPlace(q: number, r: number, ctx: PlaceContext): PlaceResult {
  if (!ctx.map.tileAt(q, r)) return { ok: false, reason: 'off-map' };
  if (!isBuildable(ctx.map, q, r, ctx.rules)) return { ok: false, reason: 'unbuildable-terrain' };
  if (ctx.occupied?.has(cellKey(q, r))) return { ok: false, reason: 'occupied' };
  if (ctx.inTerritory && !ctx.inTerritory(q, r)) return { ok: false, reason: 'outside-territory' };
  return { ok: true };
}

/** How a nation's buildable territory on a planet is defined. */
export interface TerritoryParams {
  /** The nation's anchor cells on THIS planet — its flag and settlements. */
  anchors: readonly Axial[];
  /** How far (hex cells) territory spreads from each anchor. */
  radius: number;
  /**
   * True for an OPEN/frontier planet (the uninhabited moon): anyone may build anywhere, so territory
   * imposes no restriction. Home planets leave this false.
   */
  frontier?: boolean;
}

/**
 * Build the `inTerritory(q, r)` predicate for a nation on one planet (feeds {@link canPlace}).
 *
 * A frontier planet is open to all — the predicate always passes. Otherwise territory is the union
 * of hex discs of `radius` around the nation's anchors (flag + settlements), so land grows
 * organically as the nation builds. Recompute it when the nation's anchors change.
 */
export function buildTerritory(params: TerritoryParams): (q: number, r: number) => boolean {
  if (params.frontier) return () => true;
  const { anchors, radius } = params;
  return (q, r) => anchors.some((a) => axialDistance(a, { q, r }) <= radius);
}
