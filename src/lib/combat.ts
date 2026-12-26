/**
 * combat.ts — the pure rules the military UI asks before it calls the server (`MILITARY_DESIGN.md`
 * §5.2 E0): how far a missile reaches, how many cells closer a piece must come, which planets a
 * nation's radar watches, which of its missiles could shoot an incoming one down, and where on a
 * planned route an attacker first comes within reach.
 *
 * The SERVER decides every one of these again and its answer is the truth (`launch_missile(s)`,
 * `intercept_missile(s)`, `attack_cell`); these exist so the board can say "in range" or "move 3
 * cells closer" BEFORE the player commits, instead of offering a button the server then refuses.
 * Each is written to give the server's answer for the same inputs — the distances by the same
 * formula `boardGeometry.parity.test.ts` holds to the SQL.
 *
 * Positions come in as world XZ: where a piece is DRAWN at that moment (founder, 2026-12-15, Q4 —
 * a piece is hit "where it's drawn at that moment"). The board works them out with
 * `journeyDrawnAt` / `missileXZAt` (src/board/journey.ts) and hands them over, so nothing here
 * depends on the renderer.
 */
import { axialDistance, type PlanePoint } from './hex';
import { DEFAULT_HEX_CELL_SIZE } from './planetPresets';
import { RADAR_TYPE, unitState, type UnitStateFields } from './militaryState';
import type { MissileStrike } from '../types';

/** The one unit type that can be intercepted (D14) — and the one that intercepts (D24, R2-1). */
export const CRUISE_MISSILE_TYPE = 'Cruise Missile';
/**
 * The unit type that always hits (D14) and splashes the cells around its target (rule 8). It is
 * never shot down and never shoots one down (founder, 2026-12-16).
 */
export const ICBM_TYPE = 'ICBM';
/**
 * The ICBM's bigger sibling (founder, 2026-12-25): the ICBM's art, hosts and rules, never shot down,
 * but every cell of its blast takes 99999 — and, aimed at a planet's ground, those cells become
 * nuclear wasteland for the rest of the game (src/lib/wasteland.ts).
 */
export const NUCLEAR_WARHEAD_TYPE = 'Nuclear Warhead';
/** The host whose radar watches everywhere, open space included (rule 7). */
export const MISSILE_SATELLITE_TYPE = 'Missile Satellite';
/** The riders that are launched rather than used in place. */
export const MISSILE_TYPES: readonly string[] = [CRUISE_MISSILE_TYPE, ICBM_TYPE, NUCLEAR_WARHEAD_TYPE];
/**
 * The missiles that can shoot an incoming one down: Cruise Missiles only — "only cruise missiles can
 * shoot down other cruise missiles. ICBM cannot shoot down or be shot down." (founder, 2026-12-16;
 * D24 restored, R2-1 — review fix F16, which let an ICBM intercept, is reverted.)
 */
export const INTERCEPTOR_TYPES: readonly string[] = [CRUISE_MISSILE_TYPE];

/** One cell of distance in world units — `board_cell_span()`: the cell size times √3. */
export const BOARD_CELL_SPAN = DEFAULT_HEX_CELL_SIZE * Math.sqrt(3);

// ── Distance ───────────────────────────────────────────────────────────────────────────────────

/**
 * Float slack for distances in cells. A distance that is a whole number of cells computes a hair
 * over it (24 cells comes out 24.000000000000004), so "within reach" and "how many cells" ignore
 * anything this small — the server's 1e-9 (`board_whole_cells`, and every out-of-range test).
 */
export const CELL_EPSILON = 1e-9;

/** A distance in cells as the whole number a player is told: rounded up, ignoring float noise — `board_whole_cells`. */
export function wholeCells(cells: number): number {
  const n = Math.ceil(cells - CELL_EPSILON);
  return n === 0 ? 0 : n; // never -0 (ceil of a hair under 0), which SQL's integer cannot be
}

/** True when `distance` cells is within `reach` — the server's `distance > reach + 1e-9` refusal, inverted. */
export function withinReach(distance: number, reach: number): boolean {
  return distance <= reach + CELL_EPSILON;
}

/**
 * The straight-line distance between two world points, in cells — how far a MISSILE must fly
 * (D27), across planets and open space alike. The server's `board_cells_between`, operation for
 * operation (`sqrt(dx·dx + dz·dz) / span`), so the two agree to the last bit.
 *
 * An ordinary attack in ONE frame is measured in hex steps instead (`hex_distance`); across frames
 * it is measured by this too (R2-6) — see {@link attackDistance}.
 */
export function rangeCells(a: PlanePoint, b: PlanePoint, cellSpan: number = BOARD_CELL_SPAN): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  return Math.sqrt(dx * dx + dz * dz) / cellSpan;
}

/**
 * How many whole cells closer a piece must come before a target `distance` cells away is within
 * `reach` — the number the server puts in "Move N−R cells closer", where N is the distance in
 * {@link wholeCells}. 0 when it is already in reach ({@link withinReach}); `Infinity` when it can
 * never be (a distance that is not a number — another frame, for an ordinary attack). A missing
 * reach counts as 0.
 */
export function cellsCloser(distance: number, reach: number | null | undefined): number {
  if (!Number.isFinite(distance)) return Infinity;
  const r = typeof reach === 'number' && Number.isFinite(reach) ? Math.max(0, reach) : 0;
  if (withinReach(distance, r)) return 0;
  return Math.max(1, wholeCells(distance) - Math.floor(r));
}

/** A launch as the server's `missile_plan` prices it. */
export interface MissilePlan {
  /** Straight-line cells from the launch point to the target cell where it stands at launch (D27). */
  rangeCells: number;
  /** What the flight is timed by: never less than one cell. */
  costCells: number;
  /** When it lands: game time at launch plus its cost over its speed. */
  impactInterval: number;
}

/**
 * How far a missile launched at game time `t` from `from` must fly to `target` (the target cell's
 * world XZ AT `t`), and when it lands — `missile_plan`. Null for a speed that cannot fly
 * (the server raises instead).
 */
export function missilePlan(from: PlanePoint, target: PlanePoint, t: number, speed: number): MissilePlan | null {
  if (!Number.isFinite(speed) || speed <= 0) return null;
  const range = rangeCells(from, target);
  const cost = Math.max(1, range);
  return { rangeCells: range, costCells: cost, impactInterval: t + cost / speed };
}

// ── Pieces ─────────────────────────────────────────────────────────────────────────────────────

/** The columns of a unit row these rules read. */
export interface CombatUnit extends UnitStateFields {
  global_id: number;
  unit_type: string;
  nation_id?: string | null;
  planet_id: string | null;
  q: number | null;
  r: number | null;
  hosting: string | null;
  host_unit: number | null;
  host_facility: number | null;
  attacks_remaining?: number | null;
  attack_range?: number | null;
}

/** The columns of a facility row these rules read. */
export interface CombatFacility {
  global_id: number;
  facility_type: string;
  planet_id: string | null;
  q: number | null;
  r: number | null;
  /** Refilled each interval from `facility_types.num_attacks` (B3). Null = not yet known. */
  attacks_remaining?: number | null;
}

/** The piece a rider is attached to, found among the nation's own rows. */
export type CombatHost =
  | { kind: 'unit'; id: number; type: string; row: CombatUnit }
  | { kind: 'facility'; id: number; type: string; row: CombatFacility };

/**
 * The host a unit is ATTACHED to, or null — not attached, or its host is not among the rows given
 * (another nation's, or not loaded).
 */
export function hostOf(
  rider: Pick<CombatUnit, 'hosting' | 'host_unit' | 'host_facility'>,
  units: readonly CombatUnit[],
  facilities: readonly CombatFacility[],
): CombatHost | null {
  if (rider.hosting !== 'attachment') return null;
  if (rider.host_unit != null) {
    const row = units.find((u) => u.global_id === rider.host_unit);
    return row ? { kind: 'unit', id: row.global_id, type: row.unit_type, row } : null;
  }
  if (rider.host_facility != null) {
    const row = facilities.find((f) => f.global_id === rider.host_facility);
    return row ? { kind: 'facility', id: row.global_id, type: row.facility_type, row } : null;
  }
  return null;
}

/**
 * True when a host is ON THE BOARD (D13: riders only work on a placed host; a radar on a Military
 * Base counts, the base is placed). A unit host must be placed — not stored, not itself riding
 * anything; a facility is placed when it has a cell.
 */
export function hostIsPlaced(host: CombatHost): boolean {
  if (host.kind === 'unit') return unitState(host.row) === 'placed';
  return host.row.planet_id != null && Number.isInteger(host.row.q) && Number.isInteger(host.row.r);
}

/**
 * True when a host has an attack left this interval. Launching a strike AND shooting an incoming
 * missile down each spend one of the HOST's attacks — "any combat even if 'defensive' still counts
 * as attack" (founder, 2026-12-16: D17 in full, R2-2; review fix F17 is reverted). Firing both of a
 * host's missiles together is ONE attack (R2-3). A facility whose count is not known yet (`null`,
 * before the first refill) is given the benefit of the doubt: the server decides.
 */
export function hostHasAttack(host: CombatHost): boolean {
  const left = host.row.attacks_remaining;
  if (host.kind === 'facility' && left == null) return true;
  return typeof left === 'number' && left > 0;
}

// ── Radar (rule 7, D13) ────────────────────────────────────────────────────────────────────────

/** Where a nation's radar sees an incoming missile's target. */
export interface RadarCoverage {
  /** A radar rides a Missile Satellite: every planet AND open space. */
  everywhere: boolean;
  /** Planets watched by a radar whose host stands on them. */
  planets: ReadonlySet<string>;
}

/**
 * Which targets the nation's radar covers, from its OWN rows: every Defense Radar attached to a
 * placed host. A radar on a Missile Satellite watches everywhere; any other host watches the
 * planet it stands on (planet-wide — rule 7). A radar on a host in open space that is not a
 * satellite watches nothing, and neither does one on a host stored in a base (D13).
 *
 * The host's planet is the one its row stands on. A unit host moving between planets is counted on
 * the planet it set out from until the server commits its arrival.
 */
export function radarCoverage(units: readonly CombatUnit[], facilities: readonly CombatFacility[]): RadarCoverage {
  let everywhere = false;
  const planets = new Set<string>();
  for (const radar of units) {
    if (radar.unit_type !== RADAR_TYPE) continue;
    const host = hostOf(radar, units, facilities);
    if (!host || !hostIsPlaced(host)) continue;
    if (host.type === MISSILE_SATELLITE_TYPE) everywhere = true;
    else if (host.row.planet_id != null) planets.add(host.row.planet_id);
  }
  return { everywhere, planets };
}

/** True when the coverage sees a target on `planetId` — or in open space (`null`), which only a satellite sees. */
export function radarCovers(coverage: RadarCoverage, planetId: string | null): boolean {
  if (coverage.everywhere) return true;
  return planetId != null && coverage.planets.has(planetId);
}

// ── Incoming missiles and interception (rule 9, D14, D24) ───────────────────────────────────────

/** A numeric column of `missile_strikes` (Postgres `numeric` arrives as a string) as a number, or null. */
export function strikeNumber(v: number | string | null | undefined): number | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** An incoming strike the nation's radar sees. */
export interface IncomingStrike {
  strike: MissileStrike;
  impactInterval: number;
  /** Only a Cruise Missile can be shot down; an ICBM always hits (D14). */
  interceptable: boolean;
}

/**
 * The strikes a nation sees coming: another nation's STRIKES still in the air at game time `t`
 * whose target its radar covers, soonest first. A nation's own launches are not "incoming", and an
 * intercept is a missile aimed at a missile, not at the board.
 */
export function incomingStrikes(
  strikes: readonly MissileStrike[],
  nationId: string | null,
  coverage: RadarCoverage,
  t: number,
): IncomingStrike[] {
  const out: IncomingStrike[] = [];
  for (const strike of strikes) {
    if (strike.kind !== 'strike' || strike.status !== 'flying') continue;
    if (nationId != null && strike.nation_id === nationId) continue;
    const impact = strikeNumber(strike.impact_interval);
    if (impact === null || impact <= t) continue;
    if (!radarCovers(coverage, strike.planet_id ?? null)) continue;
    out.push({ strike, impactInterval: impact, interceptable: strike.missile_type === CRUISE_MISSILE_TYPE });
  }
  return out.sort((a, b) => a.impactInterval - b.impactInterval || a.strike.id - b.strike.id);
}

/** One of the nation's missiles that could be fired at an incoming strike. */
export interface InterceptCandidate {
  missile: CombatUnit;
  host: CombatHost;
  /** Straight-line cells from the host to the incoming missile now — the server's `start_cells`. */
  startCells: number;
  /** The interceptor's reach (its `attack_range`). */
  reach: number;
  /** Within reach now. The server still checks it can CATCH the missile before it lands. */
  inReach: boolean;
  /**
   * Its host has an attack left this interval ({@link hostHasAttack}): shooting down spends one
   * (R2-2). A candidate without one is still listed, so the board can say why it cannot fire.
   */
  attackLeft: boolean;
}

/**
 * The missiles a nation could fire at `strike`: its own Cruise Missiles (D24, R2-1 — never an
 * ICBM), attached to a placed host, ordered nearest first. Each says whether the incoming missile
 * is within its reach now — measured from where the host is drawn (`hostXZ`) to where the incoming
 * missile is (`missileXZ`), both at the same moment — and whether its host still has an attack this
 * interval, which shooting down spends (R2-2). Empty when the strike cannot be shot down at all (an
 * ICBM, a missile of the nation's own, one already down).
 *
 * In reach is necessary, not sufficient: the server's `missile_intercept_solve` also refuses a
 * missile too slow to catch it before it lands, in the founder's words ("Too late: the incoming
 * missile lands in N cells; yours needs M cells to reach it.").
 */
export function interceptCandidates(
  strike: MissileStrike,
  missileXZ: PlanePoint,
  units: readonly CombatUnit[],
  facilities: readonly CombatFacility[],
  hostXZ: (host: CombatHost) => PlanePoint | null,
  nationId?: string | null,
): InterceptCandidate[] {
  if (strike.kind !== 'strike' || strike.status !== 'flying') return [];
  if (strike.missile_type !== CRUISE_MISSILE_TYPE) return [];
  if (nationId != null && strike.nation_id === nationId) return [];
  const out: InterceptCandidate[] = [];
  for (const missile of units) {
    if (!INTERCEPTOR_TYPES.includes(missile.unit_type)) continue;
    if (nationId != null && missile.nation_id != null && missile.nation_id !== nationId) continue;
    const host = hostOf(missile, units, facilities);
    if (!host || !hostIsPlaced(host)) continue;
    const from = hostXZ(host);
    if (!from) continue;
    const startCells = rangeCells(from, missileXZ);
    const reach = typeof missile.attack_range === 'number' && Number.isFinite(missile.attack_range)
      ? Math.max(0, missile.attack_range)
      : 0;
    out.push({ missile, host, startCells, reach, inReach: withinReach(startCells, reach), attackLeft: hostHasAttack(host) });
  }
  return out.sort((a, b) => a.startCells - b.startCells || a.missile.global_id - b.missile.global_id);
}

// ── Ordinary attacks at a CELL (R2-6) ───────────────────────────────────────────────────────────

/** A cell of the board: a planet's cell, or (`planetId` null) a cell of open space. */
export interface CombatCell {
  planetId: string | null;
  q: number;
  r: number;
}

/** How far an ordinary attack must reach to a cell, and how it was measured. */
export interface AttackDistance {
  /** In cells: whole hex steps in one frame, straight-line cells (a fraction) across frames. */
  cells: number;
  /** The attacker stands in the cell's own frame: the same planet, or both in open space. */
  sameFrame: boolean;
}

/**
 * How far an ordinary attack reaches from where the attacker is DRAWN (`cell`, `xz` — Q4) to a
 * target cell (`target`, whose world XZ at the same moment is `targetXZ`), as the server's
 * `attack_cell` measures it (founder, 2026-12-16, R2-6 — attacks name a cell, on any planet or in
 * open space):
 *   - same frame (the same planet, or both in open space): hex steps — `hex_distance`;
 *   - across frames (planet ↔ open space, planet ↔ another planet): straight-line cells, like a
 *     missile (D27) — `board_cells_between`.
 * Null while the attacker is over no cell at all (the server answers "between cells").
 */
export function attackDistance(
  from: { cell: CombatCell | null; xz: PlanePoint },
  target: CombatCell,
  targetXZ: PlanePoint,
): AttackDistance | null {
  if (!from.cell) return null;
  if ((from.cell.planetId ?? null) === (target.planetId ?? null)) {
    return { cells: axialDistance(from.cell, target), sameFrame: true };
  }
  return { cells: rangeCells(from.xz, targetXZ), sameFrame: false };
}

/**
 * True when an attack of `reach` cells reaches `distance` — the server's refusal, inverted: in one
 * frame `hex_distance > reach` (whole cells); across frames `cells > reach + 1e-9`, the tolerance
 * that keeps a whole-cell distance computed a hair over (24.000000000000004) in reach.
 */
export function attackInReach(distance: AttackDistance, reach: number): boolean {
  const r = Number.isFinite(reach) ? Math.max(0, Math.floor(reach)) : 0;
  return distance.sameFrame ? distance.cells <= r : withinReach(distance.cells, r);
}

/** The distance as the whole number of cells a player is told: hex steps as they are, straight-line cells rounded up. */
export function attackCellsAway(distance: AttackDistance): number {
  return distance.sameFrame ? distance.cells : wholeCells(distance.cells);
}
