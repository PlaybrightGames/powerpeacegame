/**
 * lineOfSight.ts — whether a GROUND GUN ATTACK can see its target (founder, round 3, R3-5).
 *
 * Founder, 2026-12-16: "If a building or mountain is in the way, a ground gun attack can't go
 * through it and should be blocked with a reason why. Water is allowed to go over since it has no
 * height." Follow-up answers the same day:
 *   - "Taller than both ends": a cell STRICTLY BETWEEN the shooter's cell and the target cell
 *     blocks if its ground layer is higher than BOTH ends' ground layers, OR it holds any building
 *     (a facility or a settlement, any nation's). Water never blocks. Missiles/ICBMs never blocked.
 *   - "One air level for now": line of sight does not apply to shots BY flyers. Since R3-6 a cell
 *     has two levels, the ground and the air above it; line of sight concerns only a shot at the
 *     GROUND (`attack_cell` with level 'ground'), never one into the air.
 *
 * This is the client's copy of the server's `line_of_sight_block` (migration
 * 20261216105000_line_of_sight.sql). The two walk the SAME cells in the SAME order —
 * {@link axialLine} here, `board_hex_line` there, held together by `boardGeometry.parity.test.ts` —
 * and stop at the first blocking cell from the shooter's side, so the reason a player is shown
 * before firing is the reason the server gives. A cell the heights don't cover (a heights
 * migration not pushed yet, a grid that changed) never blocks by height: an attack is never made impossible because a
 * planet's heights are missing.
 *
 * Cells are never named by coordinates (founder: hidden in all cases) — the reason names WHAT is in
 * the way, not where.
 *
 * Pure: no React, no three.js, no I/O.
 */
import { axialLine, type Axial } from './hex';

/** What line of sight needs to know about one cell's ground. */
export interface LosGround {
  /** The cell's ground layer (`MapTile.layer`), or null when no height is known for it. */
  layer: number | null;
  /** Water never blocks: it has no height (founder). */
  water: boolean;
}

/** Everything line of sight reads about one planet, as lookups. */
export interface LosWorld {
  /** The ground of a cell, or undefined when nothing is known about it (never blocks by height). */
  groundAt: (q: number, r: number) => LosGround | undefined;
  /** The name of a building standing on a cell ("Steel Mill", "City"), or null when there is none. */
  buildingAt: (q: number, r: number) => string | null;
}

/** Why a line is blocked — the first blocking cell from the shooter's side. */
export type LosBlock =
  | { kind: 'building'; name: string; reason: string }
  | { kind: 'high_ground'; reason: string };

/** "a Steel Mill" / "an Oil Refinery" — the same vowel rule the server's sentences use. */
export function withArticle(name: string): string {
  return `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`;
}

/** "A Nuclear Warhead" / "An ICBM" — {@link withArticle} to start a sentence. */
export function withCapitalArticle(name: string): string {
  return `${/^[aeiou]/i.test(name) ? 'An' : 'A'} ${name}`;
}

/** The player-facing reason for a building in the way. Mirrors the SQL sentence word for word. */
export const buildingReason = (name: string): string => `Blocked: ${withArticle(name)} stands in the way.`;

/** The player-facing reason for high ground in the way. Mirrors the SQL sentence word for word. */
export const HIGH_GROUND_REASON = 'Blocked: high ground is in the way.';

/** The cells strictly between two cells, in order from `from` — `axialLine` without its ends. */
export function cellsBetween(from: Axial, to: Axial): Axial[] {
  const line = axialLine(from, to);
  return line.slice(1, -1);
}

/**
 * The first thing blocking the straight line from `from` to `to` on one planet, or null when the
 * line is clear. A cell blocks if it holds a building, or if it is not water and its ground layer is
 * higher than both ends' layers. When either end's layer (or the cell's own) is unknown, height
 * cannot block — only buildings can.
 */
export function lineOfSightBlock(from: Axial, to: Axial, world: LosWorld): LosBlock | null {
  const a = world.groundAt(from.q, from.r);
  const b = world.groundAt(to.q, to.r);
  const aLayer = a?.layer ?? null;
  const bLayer = b?.layer ?? null;
  for (const cell of cellsBetween(from, to)) {
    const building = world.buildingAt(cell.q, cell.r);
    if (building) return { kind: 'building', name: building, reason: buildingReason(building) };
    const g = world.groundAt(cell.q, cell.r);
    if (!g || g.water || g.layer === null || aLayer === null || bLayer === null) continue;
    if (g.layer > aLayer && g.layer > bLayer) return { kind: 'high_ground', reason: HIGH_GROUND_REASON };
  }
  return null;
}

/**
 * Does line of sight apply to this shot at all? Only a ground gun attack — by an attacker that is
 * not a flyer — aimed at a cell of the planet it stands on. Open space has no ground, and a shot
 * across frames (planet to planet, planet to open space) is not a ground shot.
 */
export function losApplies(attackerDomain: string | null | undefined, fromPlanetId: string | null, toPlanetId: string | null): boolean {
  if (attackerDomain === 'air') return false;
  return fromPlanetId !== null && fromPlanetId === toPlanetId;
}

/** The structure name a building row stands for: a facility by its type, a settlement by its type. */
export function buildingName(kind: string, typeKey: string | null | undefined): string | null {
  if (kind === 'facility') return typeKey || 'Facility';
  if (kind === 'settlement') return typeKey || 'Settlement';
  return null;
}

/**
 * The buildings on one planet as a lookup, picking the SAME one the server names when a cell holds
 * more than one: facilities before settlements, then the lowest id.
 */
export function buildingIndex(
  rows: readonly { kind: string; id: number; type_key: string | null; planet_id: string | null; q: number | null; r: number | null }[],
  planetId: string,
): (q: number, r: number) => string | null {
  const best = new Map<string, { rank: number; id: number; name: string }>();
  for (const row of rows) {
    if (row.planet_id !== planetId || !Number.isInteger(row.q) || !Number.isInteger(row.r)) continue;
    const name = buildingName(row.kind, row.type_key);
    if (name === null) continue;
    const rank = row.kind === 'facility' ? 0 : 1;
    const key = `${row.q},${row.r}`;
    const held = best.get(key);
    if (!held || rank < held.rank || (rank === held.rank && row.id < held.id)) best.set(key, { rank, id: row.id, name });
  }
  return (q, r) => best.get(`${q},${r}`)?.name ?? null;
}
