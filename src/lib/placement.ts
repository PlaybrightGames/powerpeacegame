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
 *     land model (the host's painted cell owners) plugs in without changes.
 *
 * Type-specific rules (a port must be on a coast cell, a mine on a resource cell, some things are
 * auto-placed rather than player-placed) layer ON TOP of this via the caller's own checks. Pure: no
 * three.js, no React, no DB.
 */
import { axialNeighbors } from './hex';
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
 * occupancy and land ownership are separate ({@link canPlace}).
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
  | { ok: false; reason: 'off-map' | 'unbuildable-terrain' | 'occupied' | 'not-your-land' };

/** Inputs for a placement check on one planet. */
export interface PlaceContext {
  map: PlanetMap;
  /** Keys `"q,r"` of cells already taken on this planet (facilities, settlements, flags). */
  occupied?: ReadonlySet<string>;
  /** Optional land gate: true when the placing nation may build on this cell. */
  onOwnLand?: (q: number, r: number) => boolean;
  rules?: BuildRules;
}

/** The cell key used in the occupancy set — `"q,r"`. */
export const cellKey = (q: number, r: number): string => `${q},${r}`;

/**
 * May something be placed on cell `(q, r)` for the given context? Checks terrain, occupancy, and
 * (if supplied) land ownership, in that order, returning the first failure's reason. Type-specific rules
 * are the caller's responsibility on top of an `ok` result.
 */
export function canPlace(q: number, r: number, ctx: PlaceContext): PlaceResult {
  if (!ctx.map.tileAt(q, r)) return { ok: false, reason: 'off-map' };
  if (!isBuildable(ctx.map, q, r, ctx.rules)) return { ok: false, reason: 'unbuildable-terrain' };
  if (ctx.occupied?.has(cellKey(q, r))) return { ok: false, reason: 'occupied' };
  if (ctx.onOwnLand && !ctx.onOwnLand(q, r)) return { ok: false, reason: 'not-your-land' };
  return { ok: true };
}

/** How a nation's buildable land on a planet is defined. */
export interface OwnedLandParams {
  /** The nation doing the building. */
  nationId: string;
  /**
   * Owner of a cell per the host's painted labels: a nation id, or `null` for unpainted land.
   * Omit it entirely when the planet has no painted set — every cell then reads as unpainted.
   */
  cellOwner?: (q: number, r: number) => string | null;
  /**
   * True for an OPEN/frontier body (Moon Zy): anyone may build anywhere. This is the database's own
   * `planets.is_frontier`, not a guess.
   */
  frontier?: boolean;
  /**
   * Cells this nation holds build rights on through an active contract, as `"q,r"` keys. A build
   * right is one-time and the server spends it, so this is display truth only — never the authority.
   */
  buildRights?: ReadonlySet<string>;
}

/**
 * Build the `onOwnLand(q, r)` predicate for a nation on one planet (feeds {@link canPlace}).
 *
 * Founder ruling, 2026-12-14: the painted per-cell owners ARE the border. This replaced a radius
 * rule — land as a hex disc around each settlement — which was never enforced anywhere but here, in
 * the player's own browser. `place_piece` now runs the same test server-side via `can_build_on_cell`,
 * and THAT is the authority; this predicate exists so an illegal cell is refused on click rather
 * than after a round trip.
 *
 * Unpainted land is open to all, which is what lets the rule ship before the painting is done.
 */
export function buildOwnedLand(params: OwnedLandParams): (q: number, r: number) => boolean {
  if (params.frontier) return () => true;
  const { cellOwner, nationId, buildRights } = params;
  if (!cellOwner) return () => true;
  return (q, r) => {
    const owner = cellOwner(q, r);
    if (owner === null || owner === nationId) return true;
    return buildRights ? buildRights.has(cellKey(q, r)) : false;
  };
}
