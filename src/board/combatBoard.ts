/**
 * combatBoard.ts — what the board offers under the founder's combat rules (2026-12-15):
 *
 *   Rules 8, 9: a missile or ICBM attached to a host is LAUNCHED at a cell. "To be able to launch,
 *               the target must be within attack range. If they aren't in range a message should
 *               show how many cells they need to move to be in attack range."
 *   Rule 11:    "If the target is out of attack range, a message should show how many cells they
 *               need to move to be in attack range. As soon as a target is in range, attack should
 *               be an option." Round 3 (R3-3, replaces D20's "Move with attack"): "instead of 'move
 *               with attack' it should only be 'move' or 'attack'" — a unit either moves (plain
 *               Move) or attacks a cell in range.
 *   Round 2:    an attack names a CELL — "Any piece, whether on the ground or in the sky, should be
 *               able to be targeted. That said, the only time an attack targets the piece rather
 *               than the cell is a radar-informed missile shooting and incoming enemy missile. So
 *               any other moving piece that has moved from a cell that has been targeted will not
 *               be hit." (R2-6, `attack_cell`: any frame; every rival piece drawn there is hit.)
 *   Rule 7, Q1: a nation whose radar covers an incoming cruise missile's target may shoot it down
 *               with one of its own attached CRUISE MISSILES in range (founder, 2026-12-16: "only
 *               cruise missiles can shoot down other cruise missiles. ICBM cannot shoot down or be
 *               shot down."). Shooting down spends one of the host's attacks, like launching: "any
 *               combat even if 'defensive' still counts as attack" (R2-1, R2-2).
 *   Round 2:    "If a host piece is carrying an attachment of 2 missiles, both should be able to be
 *               launched at the same time. They should be able to target the same cell or different
 *               cells." Both together are ONE host attack; a host may likewise fire both its Cruise
 *               Missiles as interceptors at once (R2-3, `launch_missiles` / `intercept_missiles`).
 *   Rule 12:    every nation sees every missile in the air.
 *
 * Every answer here is for SHOWING the right thing before the player commits. The server decides
 * each one again (`launch_missile(s)`, `attack_cell`, `intercept_missile(s)`) and its sentence is what
 * the player reads when the two disagree. The distances come from `src/lib/combat.ts`, whose
 * formulas `boardGeometry.parity.test.ts` holds to the SQL; positions are where each piece is
 * DRAWN at the given game time (founder, Q4: a piece is hit "where it's drawn at that moment"),
 * from `journeyDrawnAt` — the function the server's `journey_drawn_at` is held to.
 *
 * Cells are never named by coordinates (founder: hidden in all cases): a target is "a cell on
 * Acra — Tank (Nation B)", and the board glows it. Picking a piece aims at the cell it is drawn on.
 *
 * Pure: no React, no three.js, no I/O.
 */
import type { Facility, HostingCompat, MissileStrike, Planet, Unit, UnitType } from '../types';
import type { BoardFrames, DrawnCell } from '../lib/boardFrames';
import { type Axial, type PlanePoint } from '../lib/hex';
import {
  MISSILE_TYPES,
  attackCellsAway,
  attackDistance,
  attackInReach,
  cellsCloser,
  hostHasAttack,
  hostIsPlaced,
  hostOf,
  incomingStrikes,
  interceptCandidates,
  missilePlan,
  radarCoverage,
  rangeCells,
  strikeNumber,
  wholeCells,
  withinReach,
  type AttackDistance,
  type CombatFacility,
  type CombatHost,
  type CombatUnit,
} from '../lib/combat';
import { formatIntervals } from '../lib/gameClock';
import { isRiderType, unitState } from '../lib/militaryState';
import { flightProgress, heldRoute, journeyDrawnAt, missileFlight, missileXZAt } from './journey';
import type { BoardPieceRow } from './livePieces';
import { adjacentStructure } from './shipmentRouting';
import { attachedRiders, facilityName, unitName, type BoardSpot } from './militaryBoard';
import { groupSizeOf, groupSuffix, readyDamage, readyDamageText, readyLabel } from '../lib/unitGroups';
import { losApplies, withCapitalArticle } from '../lib/lineOfSight';
import { AIR_COST_NOTE, effectiveLevel, gunLevelCost, levelCellPhrase, unitLevel, type AttackLevel } from '../lib/attackLevels';

// ── What the server is asked ────────────────────────────────────────────────────────────────────

/**
 * One shot of a launch: `launch_missiles`' `p_shots` element (`MILITARY_DESIGN.md` §8.2), with the
 * LEVEL it strikes (R3-7) — filled in from what the player clicked, never chosen separately.
 */
export type LaunchShot = { missile_id: number; planet_id: string | null; q: number; r: number; level: AttackLevel };

/** One shot of a salvo interception: `intercept_missiles`' `p_shots` element (§8.2). */
export type InterceptShot = { interceptor_id: number; strike_id: number };

/**
 * One call to a combat RPC, with exactly the named arguments its fixed signature takes
 * (`MILITARY_DESIGN.md` §5.1 B3 and §8.2 — an ordinary attack is `attack_cell` only). Type aliases so each `args` passes straight to
 * `supabase.rpc`. Every launch — one missile or a pair — goes through `launch_missiles`, whose shots
 * carry their level (R3-7; the server's one-shot `launch_missile` wrapper strikes the ground only);
 * an attack names its level too (`attack_cell(…, p_require_target, p_level)`, R3-6). One interception
 * goes through `intercept_missile`, a pair through `intercept_missiles` (R2-3).
 */
export type CombatCall =
  | { fn: 'launch_missiles'; args: { p_shots: LaunchShot[] } }
  | {
      fn: 'attack_cell';
      args: { p_attacker_id: number; p_planet_id: string | null; p_q: number; p_r: number; p_require_target: boolean; p_level: AttackLevel };
    }
  | { fn: 'intercept_missile'; args: { p_interceptor_id: number; p_strike_id: number } }
  | { fn: 'intercept_missiles'; args: { p_shots: InterceptShot[] } };

/** The two choices started from a piece's card — each is also a board mode. */
export type CombatVerb = 'launch' | 'attack';

const COMBAT_VERBS: readonly string[] = ['launch', 'attack'];

/** True for a board mode that is a combat choice. */
export function isCombatVerb(mode: string): mode is CombatVerb {
  return COMBAT_VERBS.includes(mode);
}

/**
 * Which combat choice is open, and for which of the player's pieces. Everything else is derived.
 * `both`: the launch was opened from "Launch both…", so it starts with the pair at one cell (R2-3).
 */
export type CombatSubject = { verb: 'launch'; missileId: number; both?: boolean } | { verb: 'attack'; attackerId: number };

/** What every builder here reads. */
export interface CombatContext {
  /** The signed-in nation. */
  nationId: string | null;
  /** The viewer's OWN rows: missiles, radars, hosts and attackers live here. */
  units: readonly Unit[];
  facilities: readonly Facility[];
  unitTypes: readonly UnitType[];
  compat: readonly HostingCompat[];
  /** Every placed piece, every nation (`board_pieces`) — routes and timing included (D26). */
  boardRows: readonly BoardPieceRow[];
  /** Planets by id, for their real names (never an id, never a number). */
  planets: readonly Pick<Planet, 'planet_id' | 'name'>[];
  /** The board as a function of game time (`boardFrames`). */
  frames: Pick<BoardFrames, 'hexXZ' | 'planetToWorld' | 'cellXZ' | 'cellUnder' | 'isPlanetCell' | 'isSpaceCell'>;
  /** Game time now (`gameTime()`): the interval counter with its fraction. */
  now: number;
  /**
   * Line of sight (R3-5) between two cells of ONE planet: the server's blocking sentence
   * ("Blocked: a Steel Mill stands in the way."), or null when the line is clear or not known yet.
   * Absent: no line-of-sight preview at all (the server still decides).
   */
  lineOfSight?: (planetId: string, from: Axial, to: Axial) => string | null;
}

/** A yes-or-no answer in words: "In range: …" or "Out of range: … Move 2 cells closer." */
export interface Verdict {
  ok: boolean;
  text: string;
}

// ── Small reads ─────────────────────────────────────────────────────────────────────────────────

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const typeOf = (ctx: CombatContext, unitType: string | null | undefined): UnitType | undefined =>
  ctx.unitTypes.find((t) => t.unit_type === unitType);

/** A finite number, or the fallback. Game data arrives as numbers, but a missing column is null. */
const num = (...values: unknown[]): number => {
  for (const v of values) {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? Number(v) : NaN;
    if (Number.isFinite(n)) return n;
  }
  return 0;
};

const ownUnit = (ctx: Pick<CombatContext, 'units' | 'nationId'>, id: number | null | undefined): Unit | undefined =>
  id == null ? undefined : ctx.units.find((u) => u.global_id === id && u.nation_id === ctx.nationId);

/**
 * The viewer's units as the combat rules read them, each carrying its type's REACH: the server
 * prices ranges from `unit_types` (game data the founder owns), so a row's own copy is only a
 * fallback.
 */
function combatUnits(ctx: CombatContext): CombatUnit[] {
  return ctx.units.map((u) => ({ ...u, attack_range: num(typeOf(ctx, u.unit_type)?.attack_range, u.attack_range) }));
}

const combatFacilities = (ctx: CombatContext): CombatFacility[] =>
  ctx.facilities.filter((f) => f.owner_nation === ctx.nationId);

/** A planet by its real name. */
function planetName(ctx: CombatContext, planetId: string | null): string {
  if (planetId === null) return 'open space';
  return ctx.planets.find((p) => p.planet_id === planetId)?.name ?? 'a planet';
}

/** "a cell on Acra" / "the air above a cell on Acra" / "a cell of open space" (R3-6). */
function cellPhrase(ctx: CombatContext, planetId: string | null, level: AttackLevel = 'ground'): string {
  return levelCellPhrase(planetId === null ? null : planetName(ctx, planetId), effectiveLevel(planetId, level));
}

/** A board row in words: yours by its number, a rival's by its nation; a group with its "×4" (R2-7). */
export function pieceLabel(row: BoardPieceRow, ctx: Pick<CombatContext, 'nationId' | 'units' | 'facilities'>): string {
  const size = groupSuffix(row.kind === 'unit' ? groupSizeOf(row) : 1);
  if (row.nation !== ctx.nationId) return `${row.type_key ?? row.kind}${size} (Nation ${row.nation ?? '?'})`;
  if (row.kind === 'unit') {
    const u = ctx.units.find((x) => x.global_id === row.id);
    if (u) return unitName(u);
  }
  if (row.kind === 'facility') {
    const f = ctx.facilities.find((x) => x.global_id === row.id);
    if (f) return facilityName(f);
  }
  return `${row.type_key ?? row.kind} #${row.type_id ?? row.id}${size}`;
}

/** The same, saying so when it is the viewer's own — a blast does not spare its own side (D28). */
const pieceLabelOwned = (row: BoardPieceRow, ctx: CombatContext): string =>
  row.nation === ctx.nationId ? `${pieceLabel(row, ctx)} (yours)` : pieceLabel(row, ctx);

const sameCell = (a: { planetId: string | null; q: number; r: number }, b: { planetId: string | null; q: number; r: number }) =>
  (a.planetId ?? null) === (b.planetId ?? null) && a.q === b.q && a.r === b.r;

// ── Where pieces are drawn ──────────────────────────────────────────────────────────────────────

/** A board row where it is DRAWN at the context's game time: the cell it is over, and its world XZ. */
export interface DrawnPiece {
  row: BoardPieceRow;
  /** Null only for a craft flying over no cell at all. */
  cell: DrawnCell | null;
  xz: PlanePoint;
  /** The level it is at (R3-6): a flyer in the air is not in the same cell as the ground below it. */
  level: AttackLevel;
}

/** A cell an attack or a launch is aimed at, at a LEVEL (R3-6) — set by what the player clicked. Absent: the ground (open space: the air). */
export interface CombatTarget extends BoardSpot {
  level?: AttackLevel;
}

/**
 * Where a board row is drawn now (Q4): a unit through `journeyDrawnAt` — part-way down its road,
 * in the air between planets, or on the cell it stands on — and a structure on its cell. Null for a
 * row with no cell.
 */
export function drawnPiece(
  row: BoardPieceRow,
  ctx: Pick<CombatContext, 'frames' | 'now'> & Partial<Pick<CombatContext, 'unitTypes'>>,
): DrawnPiece | null {
  if (!Number.isInteger(row.q) || !Number.isInteger(row.r)) return null;
  const committed: DrawnCell = { planetId: row.planet_id ?? null, q: row.q as number, r: row.r as number };
  if (row.kind === 'unit') {
    const d = journeyDrawnAt(row, committed, ctx.now, ctx.frames);
    const level = unitLevel({
      domain: ctx.unitTypes?.find((t) => t.unit_type === row.type_key)?.domain,
      inOpenSpace: !d.cell || d.cell.planetId === null,
      moving: d.moving,
      heldRoute: heldRoute(row),
    });
    return { row, cell: d.cell, xz: { x: d.x, z: d.z }, level };
  }
  return { row, cell: committed, xz: ctx.frames.cellXZ(committed.planetId, committed.q, committed.r, ctx.now), level: 'ground' };
}

/** Every placed piece where it is drawn now. */
export function drawnPieces(
  ctx: Pick<CombatContext, 'boardRows' | 'frames' | 'now'> & Partial<Pick<CombatContext, 'unitTypes'>>,
): DrawnPiece[] {
  const out: DrawnPiece[] = [];
  for (const row of ctx.boardRows) {
    const d = drawnPiece(row, ctx);
    if (d) out.push(d);
  }
  return out;
}

/** The pieces drawn on one LEVEL of a cell now (R3-6), structures first. */
function piecesOn(spot: CombatTarget, drawn: readonly DrawnPiece[]): BoardPieceRow[] {
  const level = effectiveLevel(spot.planetId, spot.level);
  return drawn
    .filter((d) => d.cell && sameCell(d.cell, spot) && d.level === level)
    .map((d) => d.row)
    .sort((a, b) => Number(a.kind === 'unit') - Number(b.kind === 'unit') || a.id - b.id);
}

/** Where a host is drawn now: a unit host where its row is drawn, a facility on its cell. */
function hostXZ(host: CombatHost, ctx: CombatContext, drawn: readonly DrawnPiece[]): PlanePoint | null {
  if (host.kind === 'facility') {
    const f = host.row;
    if (!Number.isInteger(f.q) || !Number.isInteger(f.r)) return null;
    return ctx.frames.cellXZ(f.planet_id ?? null, f.q as number, f.r as number, ctx.now);
  }
  const onBoard = drawn.find((d) => d.row.kind === 'unit' && d.row.id === host.id);
  if (onBoard) return onBoard.xz;
  const u = host.row;
  if (!Number.isInteger(u.q) || !Number.isInteger(u.r)) return null;
  return ctx.frames.cellXZ(u.planet_id ?? null, u.q as number, u.r as number, ctx.now);
}

const hostName = (host: CombatHost, ctx: CombatContext): string => {
  if (host.kind === 'facility') {
    const f = ctx.facilities.find((x) => x.global_id === host.id);
    return f ? facilityName(f) : host.type;
  }
  const u = ctx.units.find((x) => x.global_id === host.id);
  return u ? unitName(u) : host.type;
};

// ── The piece card ──────────────────────────────────────────────────────────────────────────────

/** A combat verb on a piece's card: it opens a choice. */
export interface CombatCardVerb {
  key: string;
  label: string;
  open: CombatSubject;
  /** Shown greyed out and not clickable (founder, 2026-12-17: Attack once its attacks are used). */
  disabled?: boolean;
}

/** The missiles and ICBMs attached to one of the viewer's hosts — what it can launch. */
export function launchableMissiles(host: { kind: string; id: number }, ctx: Pick<CombatContext, 'units'>): Unit[] {
  return attachedRiders(host, ctx.units).filter((u) => MISSILE_TYPES.includes(u.unit_type));
}

/**
 * True for one of the viewer's units that attacks directly (D31): on the board, a type that deals
 * damage, and not a missile, ICBM or radar (those are launched, or watch — rule 3).
 */
export function isAttacker(row: BoardPieceRow, ctx: CombatContext): boolean {
  if (row.kind !== 'unit' || row.nation !== ctx.nationId) return false;
  const unit = ownUnit(ctx, row.id);
  if (!unit || unitState(unit) !== 'placed') return false;
  if (isRiderType(ctx.compat, unit.unit_type)) return false;
  return num(typeOf(ctx, unit.unit_type)?.damage, unit.damage) > 0;
}

/**
 * The combat verbs on one of YOUR pieces' cards:
 *   - a host with missiles or an ICBM attached: "Launch <missile>…" for each (rules 8, 9), and
 *     "Launch both…" when it carries two — both fire at once, for one attack (R2-3);
 *   - a unit that attacks: "Attack…" (rule 11) — Move (plain) is the card's existing "Move / re-route".
 * A rival's piece has none.
 */
export function combatCardVerbs(row: BoardPieceRow, ctx: CombatContext): CombatCardVerb[] {
  if (!ctx.nationId || row.nation !== ctx.nationId) return [];
  if (row.kind !== 'unit' && row.kind !== 'facility') return [];
  const verbs: CombatCardVerb[] = [];
  // Only missiles that can fire from where their host is right now: a host in a base, one that has
  // used its attack, or a missile with no speed offers no Launch (founder, 2026-12-17: "only ...
  // if ... valid"). The panel's own blocker sentence is what decides.
  const missiles = launchableMissiles({ kind: row.kind, id: row.id }, ctx)
    .filter((m) => launchView(m.global_id, null, ctx).blocker === null);
  for (const missile of missiles) {
    verbs.push({
      key: `mil-launch-${missile.global_id}`,
      label: `Launch ${unitName(missile)}…`,
      open: { verb: 'launch', missileId: missile.global_id },
    });
  }
  if (missiles.length >= 2) {
    verbs.push({ key: 'mil-launch-both', label: 'Launch both…', open: { verb: 'launch', missileId: missiles[0].global_id, both: true } });
  }
  if (isAttacker(row, ctx)) {
    // Founder, 2026-12-17: once its attacks for this interval are used, "gray out the button and
    // make it not clickable". An unknown count (null) is left to the server, as `attackView` does.
    const left = ownUnit(ctx, row.id)?.attacks_remaining;
    const spent = typeof left === 'number' && left <= 0;
    verbs.push({ key: 'mil-attack', label: 'Attack…', open: { verb: 'attack', attackerId: row.id }, ...(spent ? { disabled: true } : {}) });
  }
  return verbs;
}

// ── Launch (rules 8, 9; D17, D27, D28) ──────────────────────────────────────────────────────────

/** What the launch panel shows. */
export interface LaunchView {
  title: string;
  /** "From Battleship #1 · reaches 24 cells · 25 damage". */
  subtitle: string;
  /** Why it cannot be launched at all from where it is, or null. */
  blocker: string | null;
  /** The cell chosen, at its level, in words, and what stands on that level of it. */
  target: { spot: CombatTarget; where: string; hits: string } | null;
  /** In range or not, and by how much. */
  verdict: Verdict | null;
  /** The call to make — only when it can go. */
  call: CombatCall | null;
}

/** What the launch panel says once its missile has gone (launched, detached or destroyed). */
export const LAUNCH_GONE = 'That missile is no longer attached where it was — it may have been launched, detached or lost. Close this and start again from its host’s card.';

/**
 * The launch of one of the viewer's attached missiles at `target` (a planet cell or a cell of open
 * space), as the server would judge it NOW: range in straight-line cells from where its host is
 * drawn to where the target cell is at this moment (D27, Q3 — across planets and open space alike),
 * against the missile's reach. Out of range says how many cells closer the host must come (rules 8,
 * 9). Its own cell is refused (E11), and so is a host with no attack left this interval (D17).
 *
 * R3-7: it strikes ONE level of the cell — the one the player clicked (`target.level`): a flyer
 * drawn in the air means the air, the ground tile or a piece on it the ground. Only the pieces on
 * that level are hit, on the target cell and every splash cell. A missile is NOT charged a cell for
 * reaching the air ("Missiles and ICBM's should not get charged for crossing the height layer.").
 */
export function launchView(missileId: number, target: CombatTarget | null, ctx: CombatContext): LaunchView {
  const missile = ownUnit(ctx, missileId);
  const missileType = missile ? typeOf(ctx, missile.unit_type) : undefined;
  const reach = num(missileType?.attack_range, missile?.attack_range);
  const damage = num(missileType?.damage, missile?.damage);
  const speed = num(missileType?.speed, missile?.speed);
  const gone = (title: string): LaunchView => ({ title, subtitle: '', blocker: LAUNCH_GONE, target: null, verdict: null, call: null });

  if (!missile || missile.hosting !== 'attachment' || !MISSILE_TYPES.includes(missile.unit_type)) {
    return gone('Nothing to launch any more');
  }
  const units = combatUnits(ctx);
  const host = hostOf(missile, units, combatFacilities(ctx));
  const title = `Launch ${unitName(missile)}`;
  if (!host) return gone(title);

  const drawn = drawnPieces(ctx);
  const subtitle = `From ${hostName(host, ctx)} · reaches ${plural(reach, 'cell')} · ${damage} damage`;
  let blocker: string | null = null;
  if (!hostIsPlaced(host)) blocker = `${hostName(host, ctx)} must be on the board to launch it — a host in a Military Base cannot fire.`;
  else if (!hostHasAttack(host)) blocker = `${hostName(host, ctx)} has used its attack for this interval. It can launch again next interval.`;
  else if (!(speed > 0)) blocker = 'This missile has no speed to fly at.';
  const from = blocker ? null : hostXZ(host, ctx, drawn);
  if (!blocker && !from) blocker = `${hostName(host, ctx)} is not on the board.`;

  if (!target) return { title, subtitle, blocker, target: null, verdict: null, call: null };

  const validCell =
    target.planetId === null
      ? ctx.frames.isSpaceCell(target.q, target.r)
      : ctx.planets.some((p) => p.planet_id === target.planetId) && ctx.frames.isPlanetCell(target.q, target.r);
  const level = effectiveLevel(target.planetId, target.level);
  const on = piecesOn(target, drawn);
  const where = on.length > 0
    ? `${cellPhrase(ctx, target.planetId, level)} — ${on.map((r) => pieceLabelOwned(r, ctx)).join(', ')}`
    : `${cellPhrase(ctx, target.planetId, level)}, empty right now${besideNote(ctx, target)}`;
  const splash = num(missileType?.splash_damage);
  const radius = num(missileType?.splash_radius);
  const onLevel = levelWords(target);
  const hits =
    `${damage} damage to every piece${onLevel} there when it lands` +
    (splash > 0 && radius > 0
      ? `, and ${splash} to every piece${onLevel} within ${plural(radius, 'cell')} of it — yours included.`
      : '.');
  const chosen = { spot: { ...target, level }, where, hits };

  if (!validCell) {
    return { title, subtitle, blocker, target: chosen, verdict: { ok: false, text: 'That is not a cell a missile can be aimed at — pick a cell of a planet, or of open space.' }, call: null };
  }
  if (!from) return { title, subtitle, blocker, target: chosen, verdict: null, call: null };

  const plan = missilePlan(from, ctx.frames.cellXZ(target.planetId, target.q, target.r, ctx.now), ctx.now, speed);
  if (!plan) return { title, subtitle, blocker, target: chosen, verdict: null, call: null };
  // Whole cells and the reach test as the server has them: a distance of exactly the reach computes
  // a hair over it (24 -> 24.000000000000004), which is still in range (review 2026-12-15, F7).
  const away = wholeCells(plan.rangeCells);
  let verdict: Verdict;
  if (plan.rangeCells === 0) {
    verdict = { ok: false, text: 'Pick a target away from its launcher — a missile cannot strike the cell it is launched from.' };
  } else if (withinReach(plan.rangeCells, reach)) {
    verdict = {
      ok: true,
      text: `In range: the target is ${plural(away, 'cell')} away and this missile reaches ${reach}. It lands in ${formatIntervals(plan.impactInterval - ctx.now)}.`,
    };
  } else {
    verdict = {
      ok: false,
      text: `Out of range: the target is ${away} cells away and this missile reaches ${reach}. Move ${plural(cellsCloser(plan.rangeCells, reach), 'cell')} closer.`,
    };
  }
  const call: CombatCall | null = verdict.ok && !blocker
    ? { fn: 'launch_missiles', args: { p_shots: [{ missile_id: missile.global_id, planet_id: target.planetId, q: target.q, r: target.r, level }] } }
    : null;
  return { title, subtitle, blocker, target: chosen, verdict, call };
}

// ── Launch both (R2-3) ───────────────────────────────────────────────────────────────────────────

/**
 * How many of a host's missiles a launch fires, and where (R2-3): this one only, both at the same
 * cell, or both with the second at a cell of its own.
 */
export type LaunchMode = 'one' | 'same' | 'other';

/**
 * The other missile attached to the same host as `missileId` — what "Launch both" fires with it
 * (R2-3) — or null when the host carries only the one (or the missile is not attached any more).
 */
export function launchPartner(missileId: number, ctx: Pick<CombatContext, 'units' | 'nationId'>): Unit | null {
  const missile = ownUnit(ctx, missileId);
  if (!missile || missile.hosting !== 'attachment') return null;
  const host =
    missile.host_unit != null
      ? { kind: 'unit', id: missile.host_unit }
      : missile.host_facility != null
        ? { kind: 'facility', id: missile.host_facility }
        : null;
  if (!host) return null;
  return launchableMissiles(host, ctx).find((u) => u.global_id !== missileId) ?? null;
}

/** What the launch panel adds for a pair, on top of the first missile's {@link LaunchView}. */
export interface SalvoLaunchView {
  /** "Launch Cruise Missile #2 and Cruise Missile #3". */
  title: string;
  /** The two missiles, in firing order: the one the panel was opened for, then its partner. */
  missiles: [{ missileId: number; label: string }, { missileId: number; label: string }];
  /** Mode 'other': the second missile's own target, in words, and what it does there. */
  secondTarget: { spot: CombatTarget; where: string; hits: string } | null;
  /**
   * The second missile's verdict. In mode 'same' it is shown only when it says something the
   * first's does not (null otherwise) — two missiles of one type from one host agree.
   */
  secondVerdict: Verdict | null;
  /** What a pair does, in one line: one attack, and one interceptor stops one missile. */
  note: string;
  /** `launch_missiles` with both shots — only when BOTH can go (the server is all-or-nothing too). */
  call: CombatCall | null;
}

/** A single launch call as one shot of a salvo. */
function shotOf(call: CombatCall | null): LaunchShot | null {
  if (!call || call.fn !== 'launch_missiles' || call.args.p_shots.length !== 1) return null;
  return call.args.p_shots[0];
}

/**
 * Both of a host's missiles fired at once (R2-3: "They should be able to target the same cell or
 * different cells"), as the server would judge each shot NOW — range, its own cell, the host's
 * attack — exactly as {@link launchView} judges one. The pair is ONE host attack. Launch is offered
 * only when both shots can go: `launch_missiles` refuses the pair if either is refused, naming it.
 *
 * `first` aims the missile the panel was opened for; `second` the partner's own cell in mode
 * 'other' (ignored in mode 'same'). Null when the host no longer carries a second missile.
 */
export function salvoLaunchView(
  missileId: number,
  first: CombatTarget | null,
  mode: Exclude<LaunchMode, 'one'>,
  second: CombatTarget | null,
  ctx: CombatContext,
): SalvoLaunchView | null {
  const missile = ownUnit(ctx, missileId);
  const partner = launchPartner(missileId, ctx);
  if (!missile || !partner) return null;
  const a = launchView(missile.global_id, first, ctx);
  const b = launchView(partner.global_id, mode === 'same' ? first : second, ctx);
  const host = hostOf(missile, combatUnits(ctx), combatFacilities(ctx));
  const hostLabel = host ? hostName(host, ctx) : 'its host';

  // A refusal the second missile has and the first does not (its own speed, say) is its verdict.
  const bVerdict: Verdict | null = b.blocker && b.blocker !== a.blocker ? { ok: false, text: b.blocker } : b.verdict;
  const secondVerdict = mode === 'same' && bVerdict?.text === a.verdict?.text ? null : bVerdict;

  const damageOf = (u: Unit): number => num(typeOf(ctx, u.unit_type)?.damage, u.damage);
  const dA = damageOf(missile);
  const dB = damageOf(partner);
  const where =
    mode === 'same'
      ? ` Both strike the same cell: ${dA === dB ? `${dA} damage each, ${dA + dB} in all,` : `${dA} + ${dB} damage`} to every piece${levelWords(first)} there when they land.`
      : ' Each strikes its own cell.';
  const note = `Both fire together, for one of ${hostLabel}’s attacks.${where} A defender needs one missile to stop each of yours.`;

  const shotA = shotOf(a.call);
  const shotB = shotOf(b.call);
  const call: CombatCall | null = shotA && shotB ? { fn: 'launch_missiles', args: { p_shots: [shotA, shotB] } } : null;
  return {
    title: `Launch ${unitName(missile)} and ${unitName(partner)}`,
    missiles: [
      { missileId: missile.global_id, label: unitName(missile) },
      { missileId: partner.global_id, label: unitName(partner) },
    ],
    secondTarget: mode === 'other' ? b.target : null,
    secondVerdict,
    note,
    call,
  };
}

/** A piece a launch could be aimed at — a quick pick that is also the keyboard's way to choose. */
export interface LaunchSuggestion {
  /** `${kind}:${id}`. */
  key: string;
  /** "Tank (Nation B) on Acra — 12 cells away, in range". */
  label: string;
  /** The cell it is drawn on now, at the level it is at: what Launch aims at when it is picked. */
  spot: CombatTarget;
  inRange: boolean;
}

/** How many pieces the launch panel lists; the board can aim at any cell at all. */
export const LAUNCH_LIST_LIMIT = 8;

/**
 * Rival pieces the viewer's missile could be aimed at, nearest its host first (straight-line cells,
 * D27 — any planet or open space), at most {@link LAUNCH_LIST_LIMIT}. Empty when the missile or its
 * host is not where it can fire from.
 */
export function launchSuggestions(missileId: number, ctx: CombatContext): LaunchSuggestion[] {
  const missile = ownUnit(ctx, missileId);
  if (!missile || missile.hosting !== 'attachment') return [];
  const host = hostOf(missile, combatUnits(ctx), combatFacilities(ctx));
  if (!host || !hostIsPlaced(host)) return [];
  const drawn = drawnPieces(ctx);
  const from = hostXZ(host, ctx, drawn);
  if (!from) return [];
  const reach = num(typeOf(ctx, missile.unit_type)?.attack_range, missile.attack_range);
  const rivals: { d: DrawnPiece; cell: DrawnCell; range: number }[] = [];
  for (const d of drawn) {
    if (d.row.nation === ctx.nationId || d.cell === null) continue;
    const range = rangeCells(from, ctx.frames.cellXZ(d.cell.planetId, d.cell.q, d.cell.r, ctx.now));
    if (range > 0) rivals.push({ d, cell: d.cell, range });
  }
  return rivals
    .sort((a, b) => a.range - b.range || a.d.row.kind.localeCompare(b.d.row.kind) || a.d.row.id - b.d.row.id)
    .slice(0, LAUNCH_LIST_LIMIT)
    .map(({ d, cell, range }) => {
      const away = wholeCells(range);
      const where = levelWhere(ctx, cell.planetId, d.level);
      const inRange = withinReach(range, reach);
      return {
        key: `${d.row.kind}:${d.row.id}`,
        label: `${pieceLabel(d.row, ctx)} ${where} — ${plural(away, 'cell')} away${inRange ? ', in range' : ''}`,
        spot: { planetId: cell.planetId, q: cell.q, r: cell.r, level: d.level },
        inRange,
      };
    });
}

/**
 * " in the air" / " on the ground" — which level a strike hits, said with its damage (R3-7: never
 * both). Nothing for open space, which is all air.
 */
function levelWords(target: CombatTarget | null): string {
  if (!target || target.planetId === null) return '';
  return effectiveLevel(target.planetId, target.level) === 'air' ? ' in the air' : ' on the ground';
}

/** "in open space" / "on Acra" / "in the air over Acra" — where a piece is, at its level (R3-6). */
function levelWhere(ctx: CombatContext, planetId: string | null, level: AttackLevel): string {
  if (planetId === null) return 'in open space';
  return level === 'air' ? `in the air over ${planetName(ctx, planetId)}` : `on ${planetName(ctx, planetId)}`;
}

/** ", next to Tier I Factory (Nation B)" for an empty planet cell, so the player knows which one. */
function besideNote(ctx: CombatContext, spot: BoardSpot): string {
  if (spot.planetId === null) return '';
  const near = adjacentStructure(ctx.boardRows, spot.planetId, spot);
  return near ? `, next to ${pieceLabel(near, ctx)}` : '';
}

// ── Attack a CELL (rule 11; D31, D32; R2-6; R3-3) ───────────────────────────────────────────

/** One cell LEVEL the attack panel offers: a cell's ground, or the air above it, where rival pieces are drawn now. */
export interface AttackCandidate {
  /** {@link spotKey} of the cell and level. Never shown: players are not told coordinates. */
  key: string;
  /** "Tank (Nation B) on Acra — 2 cells away, in range" / "Bomber (Nation C) in the air over Acra — …". */
  label: string;
  /** The cell at its level — what to highlight, and what Attack aims at once it is picked. */
  spot: CombatTarget;
  inRange: boolean;
}

/** The cell an attack is aimed at, at its level, in words. */
export interface AttackTargetView {
  spot: CombatTarget;
  /** "a cell on Acra — Tank (Nation B), Tier I Factory (yours)" / "a cell on Acra, empty right now". */
  where: string;
  /** "Hits Tank (Nation B) for 15 damage." — empty when nothing is there to hit. */
  hits: string;
}

/** What the attack panel shows. */
export interface AttackView {
  title: string;
  /** "Reach 3 cells · 15 damage · 1 attack left this interval". */
  subtitle: string;
  /** Why it cannot attack at all, or null. */
  blocker: string | null;
  /** Cells where rival pieces stand now, nearest first, in any frame — the list to pick from. */
  candidates: AttackCandidate[];
  /** The cell chosen, if any. */
  target: AttackTargetView | null;
  verdict: Verdict | null;
  /**
   * {@link NOTHING_THERE} when the chosen cell is empty now: the attack is still allowed (R2-6) —
   * it is spent and the cell flashes — so the player is warned before pressing Attack.
   */
  warning: string | null;
  /** The call to make — only when the cell is in range and an attack is left (Q2: it lands at once). */
  call: CombatCall | null;
  /** The attacker's reach, in cells. */
  reach: number;
}

/** How many cells the attack panel lists (nearest first); the board can aim at any other. */
export const ATTACK_LIST_LIMIT = 8;

/** What the attack panel says once its attacker has gone (stored, destroyed, given away). */
export const ATTACK_GONE = 'That unit is no longer on the board as yours — it may have been stored, attached or lost. Close this and start again from its card.';

/** The warning before an attack on an empty cell (R2-6): allowed, but it only flashes the cell. */
export const NOTHING_THERE = 'Nothing is standing there now.';
/** The same for the air above a planet cell (R3-6). */
export const NOTHING_FLYING = 'Nothing is flying there now.';

/** A cell holding only the attacker's own pieces is refused (R2-6) — the server's sentence. */
export const ONLY_OWN = 'Only your own pieces stand there.';
/** The same for the air above a planet cell (R3-6) — the server's sentence. */
export const ONLY_OWN_AIR = 'Only your own pieces are in the air there.';

/** A board cell at its level as a key: for a radio's value and for matching, never for showing. */
export const spotKey = (spot: CombatTarget): string =>
  `${spot.planetId ?? 'space'}:${spot.q}:${spot.r}:${effectiveLevel(spot.planetId, spot.level)}`;

/** An attack aimed at something that is not a cell of the board (R2-6). */
export const NOT_A_CELL = 'That is not a cell that can be attacked — pick a cell of a planet, or of open space.';

/** True for a cell of the board: a cell of a planet on the board, or of open space. */
function isBoardCell(ctx: CombatContext, spot: BoardSpot): boolean {
  return spot.planetId === null
    ? ctx.frames.isSpaceCell(spot.q, spot.r)
    : ctx.planets.some((p) => p.planet_id === spot.planetId) && ctx.frames.isPlanetCell(spot.q, spot.r);
}

const listOf = (labels: readonly string[]): string =>
  labels.length <= 1 ? labels.join('') : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;

/** A cell an attack is aimed at, at its level, as it stands now — the same whoever attacks it. */
export interface AttackCellView {
  spot: CombatTarget;
  /** The level aimed at (R3-6): open space is always the air. */
  level: AttackLevel;
  /** "a cell on Acra — Tank (Nation B), Tier I Factory (yours)" / "a cell on Acra, empty right now". */
  where: string;
  /** The pieces an attack would hit: every piece drawn on that level there that is not the viewer's (R2-6, R3-6). */
  rivals: BoardPieceRow[];
  /** The viewer's own pieces drawn there, which an attack spares. */
  mine: BoardPieceRow[];
  /** Why no attack may be aimed here ({@link NOT_A_CELL}, {@link ONLY_OWN}), or null. */
  refusal: string | null;
  /** {@link NOTHING_THERE} when the cell is empty now (allowed, but only the cell flashes), or null. */
  warning: string | null;
}

/** What stands on `target`'s level now, and whether an attack may be aimed at it at all (R2-6, R3-6). */
export function attackCellView(target: CombatTarget, ctx: CombatContext, drawn: readonly DrawnPiece[] = drawnPieces(ctx)): AttackCellView {
  const level = effectiveLevel(target.planetId, target.level);
  const air = level === 'air' && target.planetId !== null; // open space keeps its round-2 words, as the server does
  const on = piecesOn(target, drawn);
  const rivals = on.filter((r) => r.nation !== ctx.nationId);
  const mine = on.filter((r) => r.nation === ctx.nationId);
  const where = on.length > 0
    ? `${cellPhrase(ctx, target.planetId, level)} — ${on.map((r) => pieceLabelOwned(r, ctx)).join(', ')}`
    : `${cellPhrase(ctx, target.planetId, level)}, empty right now${besideNote(ctx, target)}`;
  const refusal = !isBoardCell(ctx, target)
    ? NOT_A_CELL
    : rivals.length === 0 && mine.length > 0 ? (air ? ONLY_OWN_AIR : ONLY_OWN) : null;
  const warning = refusal === null && on.length === 0 ? (air ? NOTHING_FLYING : NOTHING_THERE) : null;
  return { spot: { ...target, level }, level, where, rivals, mine, refusal, warning };
}

/**
 * "Hits Tank (Nation B) and Bomber (Nation C) for 15 damage each. Your own piece there is not hit."
 * — empty when nothing there would be hit. `damage` null leaves the amount out (a corps, whose units
 * each deal their own).
 */
export function attackHitsText(cell: Pick<AttackCellView, 'rivals' | 'mine'>, damage: number | null, ctx: CombatContext): string {
  if (cell.rivals.length === 0) return '';
  const amount = damage === null ? '' : ` for ${damage} damage${cell.rivals.length > 1 ? ' each' : ''}`;
  const spared = cell.mine.length === 0 ? '' : ` Your own ${cell.mine.length === 1 ? 'piece there is' : 'pieces there are'} not hit.`;
  return `Hits ${listOf(cell.rivals.map((r) => pieceLabel(r, ctx)))}${amount}.${spared}`;
}

/**
 * An ordinary attack by one of the viewer's units at the CELL `target`, at the LEVEL the player
 * clicked, as the server's `attack_cell` would judge it NOW (founder, 2026-12-16, R2-6: an attack
 * names a cell, on any planet or in open space; a piece that has moved out is not hit. R3-6: a cell
 * has two levels, the ground and the air above it, and an attack hits only the rival pieces on the
 * level aimed at). Range from where the attacker is drawn (D32, Q4): hex steps in its own frame,
 * straight-line cells across frames ({@link attackDistance}), plus one cell from the ground into the
 * air. Out of range says how many cells closer it must come; the player then moves the unit with
 * plain Move, or picks another cell (R3-3: a unit either moves or attacks). An empty level may be
 * attacked — the warning says so first; a level holding only the viewer's own pieces is refused.
 * Line of sight (R3-5) only for ground → ground shots by non-flyers on one planet. Not once the
 * unit has used its attacks this interval.
 */
export function attackView(attackerId: number, target: CombatTarget | null, ctx: CombatContext): AttackView {
  const unit = ownUnit(ctx, attackerId);
  const row = ctx.boardRows.find((b) => b.kind === 'unit' && b.id === attackerId);
  const type = unit ? typeOf(ctx, unit.unit_type) : undefined;
  const reach = Math.max(0, Math.floor(num(type?.attack_range, unit?.attack_range)));
  const empty = (title: string, blocker: string): AttackView => ({
    title, subtitle: '', blocker, candidates: [], target: null, verdict: null, warning: null, call: null, reach,
  });
  if (!unit || !row || !isAttacker(row, ctx)) return empty(unit ? `Attack with ${unitName(unit)}` : 'Nothing to attack with any more', ATTACK_GONE);

  // A group attacks ONCE with every member still READY this interval — R3-2 (founder, 2026-12-16:
  // "Count ready members"): 4 Troops all ready hit for 40, 2 of 4 ready for 20, with one member's
  // reach. Its attacks_remaining counts member-attacks, so a group says "2 of 4 ready", a single
  // unit its attacks left as before.
  const size = groupSizeOf(unit);
  const left = typeof unit.attacks_remaining === 'number' ? unit.attacks_remaining : null;
  const damage = readyDamage(size, left, num(type?.damage, unit.damage));
  const title = `Attack with ${unitName(unit)}`;
  const ready = readyLabel(size, left);
  const subtitle =
    `Reach ${plural(reach, 'cell')} · ${readyDamageText(size, left, num(type?.damage, unit.damage))} damage` +
    (left === null ? '' : ready ? ` · ${ready} this interval` : ` · ${plural(Math.max(0, left), 'attack')} left this interval`);
  const spent = left !== null && left <= 0;

  const drawn = drawnPieces(ctx);
  const me = drawn.find((d) => d.row.kind === 'unit' && d.row.id === attackerId) ?? null;
  const distanceTo = (spot: BoardSpot): AttackDistance | null =>
    me ? attackDistance(me, spot, ctx.frames.cellXZ(spot.planetId, spot.q, spot.r, ctx.now)) : null;
  const awayText = (d: AttackDistance): string => {
    const away = attackCellsAway(d);
    return away === 0 ? 'on its own cell' : `${plural(away, 'cell')} away`;
  };

  // R3-6: one more cell of reach from the ground into the air.
  const myLevel: AttackLevel = me?.level ?? 'ground';
  const reachTo = (distance: AttackDistance, level: AttackLevel): AttackDistance => ({
    ...distance,
    cells: distance.cells + gunLevelCost(myLevel, level),
  });

  // The cell LEVELS where rival pieces are now, in any frame: a cell's ground, or the air above it (R3-6).
  const byCell = new Map<string, { spot: CombatTarget; rows: BoardPieceRow[] }>();
  for (const d of drawn) {
    if (d.row.nation === ctx.nationId || !d.cell) continue;
    const spot: CombatTarget = { planetId: d.cell.planetId ?? null, q: d.cell.q, r: d.cell.r, level: d.level };
    const entry = byCell.get(spotKey(spot)) ?? { spot, rows: [] };
    entry.rows.push(d.row);
    byCell.set(spotKey(spot), entry);
  }
  const candidates: AttackCandidate[] = [...byCell.values()]
    .map((c) => ({ ...c, distance: distanceTo(c.spot) }))
    .filter((c): c is typeof c & { distance: AttackDistance } => c.distance !== null)
    .sort((a, b) => a.distance.cells - b.distance.cells || spotKey(a.spot).localeCompare(spotKey(b.spot)))
    .slice(0, ATTACK_LIST_LIMIT)
    .map(({ spot, rows, distance }) => {
      const inRange = attackInReach(reachTo(distance, effectiveLevel(spot.planetId, spot.level)), reach);
      const where = levelWhere(ctx, spot.planetId, effectiveLevel(spot.planetId, spot.level));
      const who = rows
        .sort((a, b) => Number(a.kind === 'unit') - Number(b.kind === 'unit') || a.id - b.id)
        .map((r) => pieceLabel(r, ctx))
        .join(', ');
      return { key: spotKey(spot), label: `${who} ${where} — ${awayText(distance)}${inRange ? ', in range' : ''}`, spot, inRange };
    });

  const base = {
    title, subtitle, candidates, reach,
    blocker: me?.cell ? null : 'It is between cells right now — try again in a moment.',
  };
  const none = { target: null, verdict: null, warning: null, call: null };
  if (!target) return { ...base, ...none };

  // What stands on the cell now: the pieces it would hit, and the viewer's own, which it spares.
  const cell = attackCellView(target, ctx, drawn);
  const chosen: AttackTargetView = { spot: cell.spot, where: cell.where, hits: attackHitsText(cell, damage, ctx) };
  const refused = (text: string): AttackView => ({ ...base, ...none, target: chosen, verdict: { ok: false, text } });

  if (cell.refusal) return refused(cell.refusal);
  const warning = cell.warning;

  const distance = distanceTo(target);
  if (!distance) return { ...refused('It is between cells right now — try again in a moment.'), warning };
  const extra = gunLevelCost(myLevel, cell.level);
  if (!attackInReach(reachTo(distance, cell.level), reach)) {
    const verdict = {
      ok: false,
      text:
        `Out of range: ${plural(attackCellsAway(distance), 'cell')} away, reach ${reach}${extra ? AIR_COST_NOTE : ''}. ` +
        `Move ${plural(cellsCloser(distance.cells + extra, reach), 'cell')} closer.`,
    };
    return { ...base, target: chosen, verdict, warning, call: null };
  }
  // R3-5 line of sight (founder, 2026-12-16): a building or high ground between a GROUND attacker
  // and a cell's GROUND on the same planet blocks the shot — refused, exactly as `attack_cell`
  // refuses it, and nothing is spent. Never a shot into or from the air (R3-6), never a flyer's.
  const blocked =
    me?.cell && target.planetId !== null && cell.level === 'ground' && myLevel === 'ground' && ctx.lineOfSight &&
    losApplies(type?.domain, me.cell.planetId ?? null, target.planetId)
      ? ctx.lineOfSight(target.planetId, me.cell, target)
      : null;
  if (blocked) return { ...base, target: chosen, verdict: { ok: false, text: blocked }, warning: null, call: null };
  const reachText = `${awayText(distance)}${extra ? ' + 1 for the air' : ''}`;
  const verdict = spent
    ? { ok: false, text: `In range (${reachText}), but it has used its attacks for this interval. It can attack again next interval.` }
    : { ok: true, text: `In range: ${reachText}, reach ${reach}.` };
  const call: CombatCall | null = spent
    ? null
    : {
        fn: 'attack_cell',
        args: { p_attacker_id: attackerId, p_planet_id: target.planetId, p_q: target.q, p_r: target.r, p_require_target: false, p_level: cell.level },
      };
  return { ...base, target: chosen, verdict, warning, call };
}

// ── Incoming missiles and Shoot down (rule 7; Q1; D13, D14, D17, D18, D24, D29; R2-1..R2-3) ──────

/** One of the viewer's Cruise Missiles that could be fired at an incoming one. */
export interface InterceptorView {
  missileId: number;
  /** "Cruise Missile #2 on Launcher #1". */
  label: string;
  /** "Cruise Missile #2" — the missile alone. */
  missileLabel: string;
  /** `${kind}:${id}` of its host: two missiles on one host can fire together (R2-3). */
  hostKey: string;
  /** "Launcher #1". */
  hostLabel: string;
  /**
   * "12 cells from it" / "Out of reach: 30 cells from it; it reaches 24." / "Launcher #1 has used
   * its attack for this interval…".
   */
  detail: string;
  /**
   * Within reach now, and its host has an attack left (R2-2). The server still checks it can catch
   * the missile before it lands (Q1).
   */
  canFire: boolean;
  call: CombatCall;
}

/** One incoming missile the viewer's radar sees. */
export interface IncomingView {
  strikeId: number;
  /** Its place in the list, soonest to land first (1, 2, …) — how a pair names its targets. */
  number: number;
  /** "Cruise Missile from Nation B". */
  heading: string;
  /** "Aimed at a cell on Acra — Tier I Factory #2 (yours)". */
  target: string;
  /** Game time left until it lands, in intervals. */
  intervalsLeft: number;
  /** "4:12" — the countdown, at the host's interval length. */
  landsIn: string;
  /** How many cells it still has to fly — the founder's terms for the race (Q1). */
  cellsToGo: number;
  /** Only a Cruise Missile can be shot down; an ICBM always hits (D14). */
  interceptable: boolean;
  /** "1 of your missiles is on its way to it." */
  note: string | null;
  interceptors: InterceptorView[];
  /** Why nothing can be fired at it, or null. */
  none: string | null;
}

/**
 * Why none of the viewer's missiles may fire at an incoming missile one of theirs is already on its
 * way to: one of yours stops one of theirs (founder, 2026-12-16: "a 1 to 1 trade for missiles").
 * `intercept_missiles` refuses the shot in the same words.
 */
export const ALREADY_CHASED = 'One of your missiles is already on its way to that missile.';

/** "4:12", "0:07", "62:30" — minutes and seconds, never wrapping at the hour. */
export function clockText(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/**
 * The incoming missiles the viewer's radar sees (rule 7: a radar on a placed host watches its
 * planet; one on a Missile Satellite watches everywhere — D13), soonest first, each with the
 * viewer's Cruise Missiles that could shoot it down (D24, R2-1 — never an ICBM), attached to a
 * placed host, measured from where each host is drawn to where the incoming missile is NOW (Q1).
 * One whose host has used its attack this interval is listed but cannot fire: shooting down is an
 * attack (R2-2). Nor can any fire at an incoming missile one of the viewer's interceptors is already
 * on its way to — "a 1 to 1 trade for missiles" (founder, 2026-12-16; `intercept_missiles` refuses it
 * since 20261216103000). Whether one can CATCH it before it lands is the server's to solve
 * (`missile_intercept_solve`) — the board never re-solves it (MILITARY_GEOMETRY R4); its refusal
 * ("Too late: …") is shown as worded.
 */
export function incomingView(
  strikes: readonly MissileStrike[],
  ctx: CombatContext,
  intervalMs: number,
): IncomingView[] {
  const units = combatUnits(ctx);
  const facilities = combatFacilities(ctx);
  const coverage = radarCoverage(units, facilities);
  const incoming = incomingStrikes(strikes, ctx.nationId, coverage, ctx.now);
  if (incoming.length === 0) return [];
  const drawn = drawnPieces(ctx);

  return incoming.map(({ strike, impactInterval, interceptable }, index) => {
    // R3-7: a strike is aimed at one LEVEL of its cell, and only what is on that level is said.
    const spot: CombatTarget | null =
      Number.isInteger(strike.q) && Number.isInteger(strike.r)
        ? { planetId: strike.planet_id ?? null, q: strike.q as number, r: strike.r as number, level: strike.level ?? 'ground' }
        : null;
    const on = spot ? piecesOn(spot, drawn) : [];
    const targetText = spot
      ? `Aimed at ${cellPhrase(ctx, spot.planetId, spot.level)}${on.length > 0 ? ` — ${on.map((r) => pieceLabelOwned(r, ctx)).join(', ')}` : ', empty right now'}`
      : 'Aimed at an unknown cell';
    const intervalsLeft = Math.max(0, impactInterval - ctx.now);
    const speed = strikeNumber(strike.speed) ?? 0;
    const mine = strikes.filter(
      (s) => s.kind === 'intercept' && s.status === 'flying' && s.target_strike_id === strike.id && s.nation_id === ctx.nationId,
    ).length;
    const note = mine > 0 ? `${plural(mine, 'missile')} of yours ${mine === 1 ? 'is' : 'are'} on ${mine === 1 ? 'its' : 'their'} way to it.` : null;

    const at = missileXZAt(strike, ctx.now, ctx.frames);
    const candidates = interceptable && at
      ? interceptCandidates(strike, at, units, facilities, (host) => hostXZ(host, ctx, drawn), ctx.nationId)
      : [];
    const interceptors: InterceptorView[] = candidates.map((c) => {
      const away = wholeCells(c.startCells);
      const missile = ctx.units.find((u) => u.global_id === c.missile.global_id);
      const missileLabel = missile ? unitName(missile) : c.missile.unit_type;
      const hostLabel = hostName(c.host, ctx);
      const detail = mine > 0
        ? ALREADY_CHASED
        : !c.inReach
          ? `Out of reach: ${away} cells from it; it reaches ${c.reach}.`
          : !c.attackLeft
            ? `${hostLabel} has used its attack for this interval — shooting down counts as an attack. It can fire again next interval.`
            : `${plural(away, 'cell')} from it`;
      return {
        missileId: c.missile.global_id,
        label: `${missileLabel} on ${hostLabel}`,
        missileLabel,
        hostKey: `${c.host.kind}:${c.host.id}`,
        hostLabel,
        detail,
        canFire: mine === 0 && c.inReach && c.attackLeft,
        call: { fn: 'intercept_missile', args: { p_interceptor_id: c.missile.global_id, p_strike_id: strike.id } },
      };
    });
    let none: string | null = null;
    // Named by its type: an ICBM and a Nuclear Warhead alike always hit (D14; 2026-12-25).
    if (!interceptable) none = `${withCapitalArticle(strike.missile_type)} cannot be shot down — it always hits.`;
    else if (interceptors.length === 0) {
      none = 'You have no Cruise Missile attached to a host on the board to shoot it down with.';
    }
    return {
      strikeId: strike.id,
      number: index + 1,
      heading: `${strike.missile_type} from Nation ${strike.nation_id}`,
      target: targetText,
      intervalsLeft,
      landsIn: clockText(intervalsLeft * intervalMs),
      cellsToGo: Math.max(0, Math.floor(intervalsLeft * speed)),
      interceptable,
      note,
      interceptors,
      none,
    };
  });
}

// ── Shoot down with both (R2-3) ─────────────────────────────────────────────────────────────────

/** One of a host's two Cruise Missiles in a pair, with the incoming missiles it can fire at now. */
export interface InterceptPairMissile {
  missileId: number;
  /** "Cruise Missile #2". */
  label: string;
  /** The incoming missiles it can fire at now, soonest to land first: "1. Cruise Missile from Nation B". */
  targets: { strikeId: number; label: string }[];
}

/** A host that can fire both its Cruise Missiles at once, as interceptors, for one attack (R2-3). */
export interface InterceptPairView {
  /** `${kind}:${id}` of the host. */
  hostKey: string;
  /** "Battleship #1". */
  hostLabel: string;
  /** Its two Cruise Missiles, in id order. */
  missiles: [InterceptPairMissile, InterceptPairMissile];
  /** What each is aimed at until the player picks: two different incoming missiles. */
  defaults: [number, number];
}

/**
 * Why a pair aimed at ONE incoming missile cannot be fired: one of yours stops one of theirs (founder,
 * 2026-12-16: "a 1 to 1 trade for missiles"; `intercept_missiles` refuses it since 20261216103000 —
 * the first to meet it would stop it, and the other could only be spent).
 */
export const PAIR_SAME_TARGET = 'Pick two different incoming missiles: one of yours stops one of theirs.';

/**
 * The hosts that can fire both their Cruise Missiles at once, at two DIFFERENT incoming missiles, for
 * one attack (R2-3; one of yours for one of theirs — founder, 2026-12-16): a host with two missiles
 * that can each fire at some incoming missile now — in reach, an attack left, and the missile not
 * already chased by one of yours ({@link InterceptorView.canFire}) — and between them can aim at two
 * different ones. Read from the views {@link incomingView} built, so a pair never offers a shot the
 * single-shot list would not.
 */
export function interceptPairs(incoming: readonly IncomingView[]): InterceptPairView[] {
  const hosts = new Map<string, { hostLabel: string; missiles: Map<number, InterceptPairMissile> }>();
  for (const view of incoming) {
    for (const it of view.interceptors) {
      if (!it.canFire) continue;
      const host = hosts.get(it.hostKey) ?? { hostLabel: it.hostLabel, missiles: new Map<number, InterceptPairMissile>() };
      const missile = host.missiles.get(it.missileId) ?? { missileId: it.missileId, label: it.missileLabel, targets: [] };
      missile.targets.push({ strikeId: view.strikeId, label: `${view.number}. ${view.heading}` });
      host.missiles.set(it.missileId, missile);
      hosts.set(it.hostKey, host);
    }
  }
  const out: InterceptPairView[] = [];
  for (const [hostKey, host] of hosts) {
    const ready = [...host.missiles.values()].sort((x, y) => x.missileId - y.missileId);
    if (ready.length < 2) continue;
    const pair: [InterceptPairMissile, InterceptPairMissile] = [ready[0], ready[1]];
    const defaults = pairDefaults(pair);
    // Both able to aim only at one and the same incoming missile: no pair (fire one, from the list).
    if (!defaults) continue;
    out.push({ hostKey, hostLabel: host.hostLabel, missiles: pair, defaults });
  }
  return out.sort((a, b) => a.hostLabel.localeCompare(b.hostLabel) || a.hostKey.localeCompare(b.hostKey));
}

/** Two different incoming missiles, the soonest the pair can reach — or null when it cannot reach two. */
function pairDefaults([a, b]: [InterceptPairMissile, InterceptPairMissile]): [number, number] | null {
  for (const ta of a.targets) {
    for (const tb of b.targets) {
      if (ta.strikeId !== tb.strikeId) return [ta.strikeId, tb.strikeId];
    }
  }
  return null;
}

/** The Incoming missiles panel's `busyKey` while a pair from `hostKey` is in flight. */
export const pairBusyKey = (hostKey: string): string => `pair:${hostKey}`;

/** Both of a host's Cruise Missiles fired at once (R2-3): `intercept_missiles`, one host attack. */
export function interceptPairCall(shots: readonly { missileId: number; strikeId: number }[]): CombatCall {
  return {
    fn: 'intercept_missiles',
    args: { p_shots: shots.map((s) => ({ interceptor_id: s.missileId, strike_id: s.strikeId })) },
  };
}

// ── Missiles in the air (rule 12, D22) ──────────────────────────────────────────────────────────

/**
 * The missiles to draw at game time `now`: every row still flying whose trip is not over — a strike
 * until it lands, an intercept until it meets its strike — and not a strike already met by an
 * intercept (the cron marks it in a few seconds; it should not fly on past the meeting until then).
 * Every nation's, own included: in flight they are visible to everyone (rule 12).
 */
export function missilesToDraw(strikes: readonly MissileStrike[], now: number): MissileStrike[] {
  const metAt = new Map<number, number>();
  for (const s of strikes) {
    if (s.kind !== 'intercept' || s.status !== 'flying' || s.target_strike_id == null) continue;
    const meet = strikeNumber(s.meet_interval);
    if (meet === null) continue;
    metAt.set(s.target_strike_id, Math.min(meet, metAt.get(s.target_strike_id) ?? Infinity));
  }
  return strikes.filter((s) => {
    if (s.status !== 'flying') return false;
    const flight = missileFlight(s, () => [0, 0, 0]);
    if (!flight || flightProgress(flight.journey, now) >= 1) return false;
    if (s.kind === 'strike' && (metAt.get(s.id) ?? Infinity) <= now) return false;
    return true;
  });
}

// ── Glow ────────────────────────────────────────────────────────────────────────────────────────

/**
 * The cells to glow on each planet while a combat choice is open: the GROUND candidates. A flyer
 * in the air is not in the cell below it (R3-6), so an air candidate does not glow the ground; it
 * is listed in the panel and clicked where it is drawn. The chosen target is marked apart, by
 * `TargetHighlight` (at sky height for the air). Open space has no tile to glow on.
 */
export function combatGlow(spots: readonly CombatTarget[]): Map<string, { cells: Axial[]; selected: null }> {
  const glow = new Map<string, { cells: Axial[]; selected: null }>();
  for (const s of spots) {
    if (s.planetId == null || effectiveLevel(s.planetId, s.level) !== 'ground') continue;
    const entry = glow.get(s.planetId) ?? { cells: [], selected: null };
    if (!entry.cells.some((c) => c.q === s.q && c.r === s.r)) entry.cells.push({ q: s.q, r: s.r });
    glow.set(s.planetId, entry);
  }
  return glow;
}

/** Where the chosen target is marked: its cell and the level aimed at (open space: the air). */
export function targetMark(spot: CombatTarget | null | undefined): (BoardSpot & { level: AttackLevel }) | null {
  return spot ? { planetId: spot.planetId, q: spot.q, r: spot.r, level: effectiveLevel(spot.planetId, spot.level) } : null;
}
