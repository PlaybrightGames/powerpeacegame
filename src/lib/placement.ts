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
import { isWater, type TerrainType } from './terrain';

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
 * A BRIDGE section may go on any cell of a planet, water included — spanning water is the point of
 * it (founder, 2026-12-24: "Any cell type is fine"). Only the void between planets is out.
 */
export const BRIDGE_BUILD_RULES: BuildRules = { nonBuildableTypes: ['space'] };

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
  if (!tile || tile.wasteland) return false;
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

/**
 * Is cell `(q, r)` on the SHORE — land with water in at least one of its six neighbours? "Coast
 * required does mean shoreline" (founder, 2026-12-17), so a body with no water (Moon Zy) has no
 * shore at all. The cell itself must be buildable ground; this only adds the water next to it.
 */
export function isCoastal(map: PlanetMap, q: number, r: number): boolean {
  const tile = map.tileAt(q, r);
  if (!tile || isWater(tile.type)) return false;
  return axialNeighbors({ q, r }).some((nb) => {
    const nt = map.tileAt(nb.q, nb.r);
    return nt !== undefined && isWater(nt.type);
  });
}

/**
 * Is cell `(q, r)` a PORT cell — water with land in at least one of its six neighbours? "Port
 * required means it has to be placed on a water cell that is touching a land cell" (founder,
 * 2026-12-26) — the mirror of {@link isCoastal}.
 */
export function isPort(map: PlanetMap, q: number, r: number): boolean {
  const tile = map.tileAt(q, r);
  if (!tile || !isWater(tile.type)) return false;
  return axialNeighbors({ q, r }).some((nb) => {
    const nt = map.tileAt(nb.q, nb.r);
    return nt !== undefined && !isWater(nt.type) && nt.type !== 'space';
  });
}

/**
 * Is cell `(q, r)` on the planet's OUTER EDGE — one of its six neighbours is off the planet? "Edge
 * required means it has to be placed on the very outer edge of cells on a planet" (founder,
 * 2026-12-26). A cell the host deleted is past the edge too, so the cell inside it counts.
 */
export function isEdge(map: PlanetMap, q: number, r: number): boolean {
  const tile = map.tileAt(q, r);
  if (!tile || tile.type === 'space') return false;
  // Off the planet is EITHER no cell at all (deleted, or past the baked grid) OR a 'space' cell: the
  // bake keeps the cells around the disc that its ray missed, typed 'space'. Counting only missing
  // cells made every real planet edge-less, so a Solar Power Plant was refused on its outer ring
  // (founder bug report, 2026-12-26).
  return axialNeighbors({ q, r }).some((nb) => {
    const nt = map.tileAt(nb.q, nb.r);
    return nt === undefined || nt.type === 'space';
  });
}

/** Why a placement failed (or that it's allowed). */
export type PlaceResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'off-map'
        | 'wasteland'
        | 'unbuildable-terrain'
        | 'wrong-terrain'
        | 'not-coast'
        | 'not-port'
        | 'not-edge'
        | 'occupied'
        | 'not-your-land';
    };

/** Inputs for a placement check on one planet. */
export interface PlaceContext {
  map: PlanetMap;
  /** Keys `"q,r"` of cells already taken on this planet (facilities, settlements, flags). */
  occupied?: ReadonlySet<string>;
  /** Optional land gate: true when the placing nation may build on this cell. */
  onOwnLand?: (q: number, r: number) => boolean;
  rules?: BuildRules;
  /** The piece must stand on the shore ({@link isCoastal}) — a facility type's `requires_coast`. */
  requiresCoast?: boolean;
  /**
   * The only terrains it may stand on — a facility type's `allowed_terrains`, water included when
   * it lists `ocean`. Absent: the usual buildable ground ({@link isBuildable}).
   */
  allowedTerrains?: readonly TerrainType[];
  /** Must stand on water touching land ({@link isPort}) — a facility type's `requires_port`. */
  requiresPort?: boolean;
  /** Must stand on the planet's outer edge ({@link isEdge}) — a facility type's `requires_edge`. */
  requiresEdge?: boolean;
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
  if (ctx.map.tileAt(q, r)?.wasteland) return { ok: false, reason: 'wasteland' };
  if (ctx.allowedTerrains && ctx.allowedTerrains.length > 0) {
    const type = ctx.map.tileAt(q, r)?.type;
    if (type === undefined || !ctx.allowedTerrains.includes(type)) return { ok: false, reason: 'wrong-terrain' };
  } else if (!isBuildable(ctx.map, q, r, ctx.rules)) {
    return { ok: false, reason: 'unbuildable-terrain' };
  }
  if (ctx.requiresCoast && !isCoastal(ctx.map, q, r)) return { ok: false, reason: 'not-coast' };
  if (ctx.requiresPort && !isPort(ctx.map, q, r)) return { ok: false, reason: 'not-port' };
  if (ctx.requiresEdge && !isEdge(ctx.map, q, r)) return { ok: false, reason: 'not-edge' };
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
   * The unused build rights this nation holds through active contracts ({@link activeBuildRights}).
   * A build right is one-time and the server spends it, so this is display truth only — never the
   * authority (`can_build_on_cell`).
   */
  buildRights?: readonly BuildRight[];
  /** The planet being built on, for a right that names one. */
  planetId?: string | null;
  /** The piece being placed, for a right locked to one piece. */
  piece?: PlacingPiece | null;
}

/** A piece being placed, as a build right names one: its table and its `global_id`. */
export interface PlacingPiece {
  kind: string;
  id: number;
}

/**
 * One unused build right: the landowner who granted it, where (null = anywhere on their land), and
 * the one piece it is for (null = any piece — the landowner's own offer).
 */
export interface BuildRight {
  from: string;
  planetId: string | null;
  q: number | null;
  r: number | null;
  piece: PlacingPiece | null;
}

/** The contract rows {@link activeBuildRights} reads. */
interface ContractRow { id: number; status: string }
interface ClauseRow {
  contract_id: number;
  family: string;
  kind: string;
  from_nation: string | null;
  to_nation: string | null;
  subject_kind?: string | null;
  subject_id?: number | null;
  params?: Record<string, unknown> | null;
}

/**
 * The build rights `nationId` may still use: grants to it on ACTIVE contracts, not yet spent — the
 * same rows `has_build_rights` reads, so the board agrees with the server about where (and with
 * which piece) this nation may build on another's land.
 */
export function activeBuildRights(
  contracts: readonly ContractRow[],
  clauses: readonly ClauseRow[],
  nationId: string | null | undefined,
): BuildRight[] {
  if (!nationId) return [];
  const active = new Set(contracts.filter((c) => c.status === 'active').map((c) => c.id));
  const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));
  return clauses
    .filter((cl) => active.has(cl.contract_id) && cl.family === 'grant' && cl.kind === 'build_rights'
      && cl.to_nation === nationId && cl.from_nation != null && (cl.params?.used_by ?? null) === null)
    .map((cl) => ({
      from: cl.from_nation as string,
      planetId: typeof cl.params?.planet_id === 'string' ? cl.params.planet_id : null,
      q: num(cl.params?.q),
      r: num(cl.params?.r),
      piece: cl.subject_kind && cl.subject_id != null ? { kind: cl.subject_kind, id: Number(cl.subject_id) } : null,
    }));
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
  const { cellOwner, nationId, buildRights, planetId, piece } = params;
  if (!cellOwner) return () => true;
  return (q, r) => {
    const owner = cellOwner(q, r);
    if (owner === null || owner === nationId) return true;
    return (buildRights ?? []).some((g) =>
      g.from === owner
      && (g.planetId === null || g.planetId === planetId)
      && (g.q === null || g.q === q)
      && (g.r === null || g.r === r)
      && (g.piece === null || (piece != null && g.piece.kind === piece.kind && g.piece.id === piece.id)));
  };
}
