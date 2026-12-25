/**
 * combat.ts — the answers the board gives BEFORE the server is asked. Each must be the server's
 * answer for the same inputs, or a player is offered a launch that is then refused (or denied one
 * that would have worked). The distance numbers are `MILITARY_GEOMETRY.md` §4.3's G6/G10 anchors.
 */
import { describe, it, expect } from 'vitest';
import {
  BOARD_CELL_SPAN,
  CELL_EPSILON,
  CRUISE_MISSILE_TYPE,
  ICBM_TYPE,
  MISSILE_SATELLITE_TYPE,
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
  radarCovers,
  rangeCells,
  strikeNumber,
  wholeCells,
  withinReach,
  type CombatFacility,
  type CombatHost,
  type CombatUnit,
} from './combat';
import { boardFrames } from './boardFrames';
import { RADAR_TYPE } from './militaryState';
import type { MissileStrike } from '../types';

const frames = boardFrames(
  ['p0', 'p1', 'p2', 'p3'].map((planet_id, slot) => ({ planet_id, slot, spin_direction: 'counterclockwise' })),
);

const unit = (over: Partial<CombatUnit> & Pick<CombatUnit, 'global_id' | 'unit_type'>): CombatUnit => ({
  nation_id: 'A', planet_id: null, q: null, r: null, hosting: null, host_unit: null, host_facility: null,
  inactive_facility: null, is_active: true, attacks_remaining: 1, attack_range: 0, ...over,
});
const facility = (over: Partial<CombatFacility> & Pick<CombatFacility, 'global_id' | 'facility_type'>): CombatFacility => ({
  planet_id: 'p0', q: 0, r: 0, attacks_remaining: 1, ...over,
});
const strike = (over: Partial<MissileStrike> = {}): MissileStrike => ({
  id: 1, nation_id: 'B', missile_type: CRUISE_MISSILE_TYPE, kind: 'strike', target_strike_id: null,
  host_kind: 'unit', host_id: 9, host_type: 'Battleship', from_x: 0, from_z: 0,
  launched_interval: '3692', impact_interval: '3695.345168777', meet_interval: null, meet_x: null, meet_z: null,
  planet_id: 'p1', q: -8, r: 0, speed: 6, cost_cells: 20.07, damage: 50, splash_damage: null, splash_radius: null,
  status: 'flying', resolved_interval: null, created_at: '2026-12-15T00:00:00Z', ...over,
});

describe('rangeCells — D27, straight-line cells across frames', () => {
  const at = (p: string | null, q: number, r: number, t = 0) => frames.cellXZ(p, q, r, t);

  it('one cell is 1.125·√3 world units', () => {
    expect(BOARD_CELL_SPAN).toBe(1.125 * Math.sqrt(3));
    expect(rangeCells(at('p0', 0, 0), at('p0', 1, 0))).toBeCloseTo(1, 12);
  });

  // Re-taken from the server at the 1.125 cell (2026-12-24); planet-edge cells moved from ring 11 to 15.
  it('matches the anchors the server produced (G6, G10)', () => {
    expect(rangeCells(at('p0', 0, 0), at('p1', 0, 0))).toBeCloseTo(38.490017946, 8);
    expect(rangeCells(at('p0', 0, 0), at('p3', 0, 0))).toBeCloseTo(54.433105395, 8);
    expect(rangeCells(at('p0', 4, -2), at('p1', -3, 5))).toBeCloseTo(32.616174129, 8);
    expect(rangeCells(at('p0', 4, -2, 2.5), at('p1', -3, 5, 2.5))).toBeCloseTo(42.425365138, 8);
    expect(rangeCells(at(null, 0, 0), at(null, 13, -6))).toBeCloseTo(11.26942767, 8);
    expect(rangeCells(at('p2', 15, 0, 3692.25), at(null, 0, 0))).toBeCloseTo(12.398266553, 8);
    expect(rangeCells(at(null, -13, 4, 15.9), at('p3', -7, 2, 15.9))).toBeCloseTo(41.441589807, 8);
    expect(rangeCells(at('p1', 15, -15, 0.5), at('p3', -15, 0, 0.5))).toBeCloseTo(52.67366961, 8);
  });

  it('is the straight line, not the hex count: 8.89 cells where the hex grid counts 10', () => {
    const cw = boardFrames([{ planet_id: 'p0', slot: 0, spin_direction: 'clockwise' }]);
    expect(rangeCells(cw.cellXZ('p0', 0, 0, 4.2), cw.cellXZ('p0', 10, -3, 4.2))).toBeCloseTo(8.888194417, 8);
  });

  it('is 0 to the same spot', () => {
    expect(rangeCells({ x: 3, z: 4 }, { x: 3, z: 4 })).toBe(0);
  });
});

describe('missilePlan — missile_plan', () => {
  const A = frames.cellXZ('p0', 8, 0, 3692);

  it('prices and times a Cruise Missile to another planet (TV7c)', () => {
    const plan = missilePlan(A, frames.cellXZ('p1', -8, 0, 3692), 3692, 6)!;
    expect(plan.rangeCells).toBeCloseTo(28.673409914, 8);
    expect(plan.costCells).toBeCloseTo(28.673409914, 8);
    expect(plan.impactInterval).toBeCloseTo(3696.778901652, 8);
  });

  it('to a cell of open space', () => {
    const plan = missilePlan(A, frames.cellXZ(null, 0, -19, 3692), 3692, 6)!;
    expect(plan.rangeCells).toBeCloseTo(14.429976662, 8);
    expect(plan.impactInterval).toBeCloseTo(3694.40499611, 8);
  });

  it('is never priced under one cell, and cannot fly at no speed', () => {
    const near = missilePlan({ x: 0, z: 0 }, { x: 0.5, z: 0 }, 10, 6)!;
    expect(near.costCells).toBe(1);
    expect(near.impactInterval).toBeCloseTo(10 + 1 / 6, 12);
    expect(missilePlan(A, A, 0, 0)).toBeNull();
    expect(missilePlan(A, A, 0, Number.NaN)).toBeNull();
  });
});

describe('cellsCloser — "Move N−R cells closer"', () => {
  it('is 0 in reach, including exactly at it', () => {
    expect(cellsCloser(20.07, 24)).toBe(0);
    expect(cellsCloser(24, 24)).toBe(0);
    expect(cellsCloser(0, 0)).toBe(0);
  });

  it('counts whole cells, rounding the distance up as the server does', () => {
    // Plain numbers (TV7c with the target planet clockwise was 24.71 cells at the old 1.5 cell).
    expect(cellsCloser(24.709624897, 24)).toBe(1);
    expect(cellsCloser(28.867513, 24)).toBe(5);
    expect(cellsCloser(40.824829, 36)).toBe(5);
    expect(cellsCloser(24.0000001, 24)).toBe(1);
  });

  it('is never 0 for a piece out of reach, whatever the reach', () => {
    expect(cellsCloser(24.3, 24.2)).toBe(1);
  });

  // REGRESSION (review 2026-12-15, F7): 24 cells computed a hair over (24.000000000000004) was
  // "25 cells away — move 1 closer" for a target in reach. The server ignores 1e-9; so does this.
  it('ignores float noise: a whole number of cells computed a hair over is that number', () => {
    expect(cellsCloser(24.000000000000004, 24)).toBe(0);
    expect(cellsCloser(25.000000000000004, 24)).toBe(1);
    expect(cellsCloser(24 + 2 * CELL_EPSILON, 24)).toBe(1);
  });

  it('a missing reach is 0; an unreachable target is Infinity', () => {
    expect(cellsCloser(3, null)).toBe(3);
    expect(cellsCloser(3, undefined)).toBe(3);
    expect(cellsCloser(Infinity, 5)).toBe(Infinity);
    expect(cellsCloser(Number.NaN, 5)).toBe(Infinity);
  });
});

describe('hosts', () => {
  const ship = unit({ global_id: 10, unit_type: 'Battleship', planet_id: 'p0', q: 1, r: 1 });
  const base = facility({ global_id: 20, facility_type: 'Military Base' });
  const onShip = unit({ global_id: 1, unit_type: CRUISE_MISSILE_TYPE, hosting: 'attachment', host_unit: 10 });
  const onBase = unit({ global_id: 2, unit_type: RADAR_TYPE, hosting: 'attachment', host_facility: 20 });

  it('finds the host a rider is attached to — and only an attachment', () => {
    expect(hostOf(onShip, [ship], [base])).toMatchObject({ kind: 'unit', id: 10, type: 'Battleship' });
    expect(hostOf(onBase, [ship], [base])).toMatchObject({ kind: 'facility', id: 20, type: 'Military Base' });
    expect(hostOf({ ...onShip, hosting: 'cargo' }, [ship], [base])).toBeNull();
    expect(hostOf({ ...onShip, host_unit: 99 }, [ship], [base])).toBeNull();
    expect(hostOf({ ...onShip, host_unit: null }, [ship], [base])).toBeNull();
  });

  it('is placed when it is on the board — not stored, not itself riding, a facility with a cell', () => {
    const h = (row: CombatUnit): CombatHost => ({ kind: 'unit', id: row.global_id, type: row.unit_type, row });
    expect(hostIsPlaced(h(ship))).toBe(true);
    expect(hostIsPlaced(h({ ...ship, planet_id: null, q: 3, r: 3 }))).toBe(true); // open space
    expect(hostIsPlaced(h({ ...ship, inactive_facility: 20 }))).toBe(false); // stored in a base (D13)
    expect(hostIsPlaced(h({ ...ship, q: null, r: null }))).toBe(false); // roster
    expect(hostIsPlaced(h({ ...ship, hosting: 'cargo', host_unit: 3 }))).toBe(false);
    expect(hostIsPlaced({ kind: 'facility', id: 20, type: 'Military Base', row: base })).toBe(true);
    expect(hostIsPlaced({ kind: 'facility', id: 20, type: 'Military Base', row: { ...base, q: null } })).toBe(false);
  });

  it('has an attack left (D17); a facility not yet refilled is left to the server', () => {
    const h = (row: CombatUnit): CombatHost => ({ kind: 'unit', id: row.global_id, type: row.unit_type, row });
    expect(hostHasAttack(h(ship))).toBe(true);
    expect(hostHasAttack(h({ ...ship, attacks_remaining: 0 }))).toBe(false);
    expect(hostHasAttack(h({ ...ship, attacks_remaining: null }))).toBe(false);
    const f = (row: CombatFacility): CombatHost => ({ kind: 'facility', id: row.global_id, type: row.facility_type, row });
    expect(hostHasAttack(f(base))).toBe(true);
    expect(hostHasAttack(f({ ...base, attacks_remaining: 0 }))).toBe(false);
    expect(hostHasAttack(f({ ...base, attacks_remaining: null }))).toBe(true);
  });
});

describe('radarCoverage — rule 7, D13', () => {
  const radarOn = (id: number, host: { unit?: number; facility?: number }) =>
    unit({ global_id: id, unit_type: RADAR_TYPE, hosting: 'attachment', host_unit: host.unit ?? null, host_facility: host.facility ?? null });

  it('no radar, no coverage', () => {
    const c = radarCoverage([], []);
    expect(c.everywhere).toBe(false);
    expect([...c.planets]).toEqual([]);
    expect(radarCovers(c, 'p0')).toBe(false);
    expect(radarCovers(c, null)).toBe(false);
  });

  it('a radar watches the whole planet its host stands on, and nothing else', () => {
    const base = facility({ global_id: 20, facility_type: 'Military Base', planet_id: 'p2' });
    const c = radarCoverage([radarOn(1, { facility: 20 })], [base]);
    expect([...c.planets]).toEqual(['p2']);
    expect(radarCovers(c, 'p2')).toBe(true);
    expect(radarCovers(c, 'p1')).toBe(false);
    expect(radarCovers(c, null)).toBe(false); // open space needs a satellite
  });

  it('a radar on a Missile Satellite watches everywhere, open space included', () => {
    const sat = unit({ global_id: 10, unit_type: MISSILE_SATELLITE_TYPE, planet_id: null, q: 0, r: 0 });
    const c = radarCoverage([sat, radarOn(1, { unit: 10 })], []);
    expect(c.everywhere).toBe(true);
    expect(radarCovers(c, null)).toBe(true);
    expect(radarCovers(c, 'p3')).toBe(true);
  });

  it('a radar on a host that is not placed does nothing (D13)', () => {
    const stored = unit({ global_id: 10, unit_type: 'Convoy', planet_id: 'p0', q: 0, r: 0, inactive_facility: 20 });
    expect(radarCoverage([stored, radarOn(1, { unit: 10 })], []).planets.size).toBe(0);
    const storedSat = unit({ global_id: 11, unit_type: MISSILE_SATELLITE_TYPE, inactive_facility: 20 });
    expect(radarCoverage([storedSat, radarOn(2, { unit: 11 })], []).everywhere).toBe(false);
  });

  it('a radar carried as cargo, or not on anything, does nothing', () => {
    const convoy = unit({ global_id: 10, unit_type: 'Convoy', planet_id: 'p0', q: 0, r: 0 });
    const carried = unit({ global_id: 1, unit_type: RADAR_TYPE, hosting: 'cargo', host_unit: 10 });
    const loose = unit({ global_id: 2, unit_type: RADAR_TYPE, planet_id: 'p0', q: 1, r: 0 });
    expect(radarCoverage([convoy, carried, loose], []).planets.size).toBe(0);
  });

  it('a non-satellite host out in open space watches no planet', () => {
    const convoy = unit({ global_id: 10, unit_type: 'Convoy', planet_id: null, q: 3, r: 3 });
    const c = radarCoverage([convoy, radarOn(1, { unit: 10 })], []);
    expect(c.everywhere).toBe(false);
    expect(c.planets.size).toBe(0);
  });
});

describe('incomingStrikes — what the radar sees coming', () => {
  const watchP1 = { everywhere: false, planets: new Set(['p1']) };

  it('lists other nations’ strikes on covered targets, soonest first', () => {
    const later = strike({ id: 2, impact_interval: '3699' });
    const sooner = strike({ id: 3, impact_interval: 3694 });
    const list = incomingStrikes([later, sooner], 'A', watchP1, 3693);
    expect(list.map((s) => s.strike.id)).toEqual([3, 2]);
    expect(list[0].impactInterval).toBe(3694);
    expect(list[0].interceptable).toBe(true);
  });

  it('leaves out its own launches, intercepts, uncovered targets and anything already down', () => {
    const t = 3693;
    expect(incomingStrikes([strike({ nation_id: 'A' })], 'A', watchP1, t)).toEqual([]);
    expect(incomingStrikes([strike({ kind: 'intercept' })], 'A', watchP1, t)).toEqual([]);
    expect(incomingStrikes([strike({ planet_id: 'p2' })], 'A', watchP1, t)).toEqual([]);
    expect(incomingStrikes([strike({ planet_id: null })], 'A', watchP1, t)).toEqual([]);
    expect(incomingStrikes([strike({ status: 'landed' })], 'A', watchP1, t)).toEqual([]);
    expect(incomingStrikes([strike({ impact_interval: '3692.5' })], 'A', watchP1, t)).toEqual([]);
    expect(incomingStrikes([strike({ impact_interval: null })], 'A', watchP1, t)).toEqual([]);
  });

  it('an ICBM is seen but cannot be shot down (D14)', () => {
    const [icbm] = incomingStrikes([strike({ missile_type: ICBM_TYPE })], 'A', watchP1, 3693);
    expect(icbm.interceptable).toBe(false);
  });

  it('reads numeric columns that arrive as strings', () => {
    expect(strikeNumber('3695.5')).toBe(3695.5);
    expect(strikeNumber(7)).toBe(7);
    expect(strikeNumber(null)).toBeNull();
    expect(strikeNumber('')).toBeNull();
    expect(strikeNumber('soon')).toBeNull();
  });
});

describe('wholeCells / withinReach — board_whole_cells and the server\'s 1e-9', () => {
  it('rounds a distance up to whole cells, ignoring float noise', () => {
    expect(wholeCells(24.000000000000004)).toBe(24);
    expect(wholeCells(24)).toBe(24);
    expect(wholeCells(24.1)).toBe(25);
    expect(wholeCells(0.5)).toBe(1);
    expect(wholeCells(0)).toBe(0);
  });

  it('a distance a hair over the reach is within it; a real fraction over is not', () => {
    expect(withinReach(24.000000000000004, 24)).toBe(true);
    expect(withinReach(24, 24)).toBe(true);
    expect(withinReach(24.01, 24)).toBe(false);
  });
});

describe('interceptCandidates — rule 7, Q1, D24 and D17 (restored by the founder 2026-12-16)', () => {
  const ship = unit({ global_id: 10, unit_type: 'Battleship', planet_id: 'p1', q: -6, r: 3 });
  const launcher = facility({ global_id: 20, facility_type: 'Launcher', planet_id: 'p1', q: 4, r: 4 });
  const cm = (id: number, host: { unit?: number; facility?: number }, over: Partial<CombatUnit> = {}) =>
    unit({
      global_id: id, unit_type: CRUISE_MISSILE_TYPE, hosting: 'attachment', attack_range: 24,
      host_unit: host.unit ?? null, host_facility: host.facility ?? null, ...over,
    });
  const hostXZ = (h: CombatHost) =>
    h.row.planet_id === undefined ? null : frames.cellXZ(h.row.planet_id, h.row.q ?? 0, h.row.r ?? 0, 3693.5);
  // A fixed incoming missile (TV10's spot at 3693.5), and the defender on the target planet.
  const missileAt = { x: 5.624671921, z: -35.902406246 };

  it('offers each attached missile on a placed host, nearest first', () => {
    const list = interceptCandidates(strike(), missileAt, [ship, cm(1, { unit: 10 }), cm(2, { facility: 20 })], [launcher], hostXZ, 'A');
    expect(list.map((c) => c.missile.global_id)).toEqual([1, 2]);
    // The start distance, measured from where the host is drawn (server, 1.125 cell).
    expect(list[0].startCells).toBeCloseTo(19.705369963, 6);
    expect(list[0]).toMatchObject({ reach: 24, inReach: true, attackLeft: true });
    expect(list[0].host).toMatchObject({ kind: 'unit', id: 10 });
  });

  it('says when the incoming missile is beyond reach (43.7 cells)', () => {
    const far = unit({ global_id: 11, unit_type: 'Battleship', planet_id: 'p2', q: 0, r: 0 });
    const [c] = interceptCandidates(strike(), missileAt, [far, cm(1, { unit: 11 })], [], hostXZ, 'A');
    expect(c.startCells).toBeCloseTo(43.690344939, 6);
    expect(c.inReach).toBe(false);
  });

  // REGRESSION (founder, 2026-12-16, R2-1 — reverts review fix F16): "only cruise missiles can shoot
  // down other cruise missiles. ICBM cannot shoot down or be shot down."
  it('only a Cruise Missile intercepts, and only a Cruise Missile can be intercepted', () => {
    const icbmRider = unit({ global_id: 3, unit_type: ICBM_TYPE, hosting: 'attachment', host_unit: 10, attack_range: 36 });
    expect(interceptCandidates(strike(), missileAt, [ship, icbmRider], [], hostXZ, 'A')).toEqual([]);
    expect(interceptCandidates(strike(), missileAt, [ship, icbmRider, cm(1, { unit: 10 })], [], hostXZ, 'A')
      .map((c) => c.missile.global_id)).toEqual([1]);
    expect(interceptCandidates(strike({ missile_type: ICBM_TYPE }), missileAt, [ship, cm(1, { unit: 10 })], [], hostXZ, 'A')).toEqual([]);
    const radar = unit({ global_id: 4, unit_type: RADAR_TYPE, hosting: 'attachment', host_unit: 10 });
    expect(interceptCandidates(strike(), missileAt, [ship, radar], [], hostXZ, 'A')).toEqual([]);
  });

  // REGRESSION (founder, 2026-12-16, R2-2 — reverts review fix F17): "any combat even if
  // 'defensive' still counts as attack". Still listed, so the board can say why it cannot fire.
  it('says when the host has used its attack this interval — shooting down spends one', () => {
    const [ready] = interceptCandidates(strike(), missileAt, [ship, cm(1, { unit: 10 })], [], hostXZ, 'A');
    expect(ready.attackLeft).toBe(true);
    const spent = { ...ship, attacks_remaining: 0 };
    const [c] = interceptCandidates(strike(), missileAt, [spent, cm(1, { unit: 10 })], [], hostXZ, 'A');
    expect(c).toMatchObject({ inReach: true, attackLeft: false });
    // A Launcher not yet refilled (null) is left to the server.
    const [l] = interceptCandidates(strike(), missileAt, [cm(2, { facility: 20 })], [{ ...launcher, attacks_remaining: null }], hostXZ, 'A');
    expect(l.attackLeft).toBe(true);
    const [none] = interceptCandidates(strike(), missileAt, [cm(2, { facility: 20 })], [{ ...launcher, attacks_remaining: 0 }], hostXZ, 'A');
    expect(none.attackLeft).toBe(false);
  });

  it('an incoming missile a hair beyond the reach (float noise) is in reach (F15)', () => {
    const [c] = interceptCandidates(strike(), missileAt, [ship, cm(1, { unit: 10 }, { attack_range: 19.705369963227 - 1e-12 })], [], hostXZ, 'A');
    expect(c.inReach).toBe(true);
  });

  it('nothing for its own missile, an intercept, or one already down', () => {
    const units = [ship, cm(1, { unit: 10 })];
    expect(interceptCandidates(strike({ nation_id: 'A' }), missileAt, units, [], hostXZ, 'A')).toEqual([]);
    expect(interceptCandidates(strike({ kind: 'intercept' }), missileAt, units, [], hostXZ, 'A')).toEqual([]);
    expect(interceptCandidates(strike({ status: 'intercepted' }), missileAt, units, [], hostXZ, 'A')).toEqual([]);
  });

  it('skips a missile whose host is stored, unplaced, or cannot be found on the board', () => {
    const stored = { ...ship, inactive_facility: 99 };
    const units = (host: CombatUnit) => [host, cm(1, { unit: 10 })];
    expect(interceptCandidates(strike(), missileAt, units(stored), [], hostXZ, 'A')).toEqual([]);
    expect(interceptCandidates(strike(), missileAt, units(ship), [], () => null, 'A')).toEqual([]);
    expect(interceptCandidates(strike(), missileAt, [cm(1, { unit: 10 })], [], hostXZ, 'A')).toEqual([]);
    expect(interceptCandidates(strike(), missileAt, [cm(1, { unit: 10 }, { hosting: 'cargo' }), ship], [], hostXZ, 'A')).toEqual([]);
  });

  it('a missile of another nation in the rows given is never offered', () => {
    const theirs = cm(1, { unit: 10 }, { nation_id: 'C' });
    expect(interceptCandidates(strike(), missileAt, [ship, theirs], [], hostXZ, 'A')).toEqual([]);
  });
});

describe('attackDistance / attackInReach — an attack names a CELL, in any frame (R2-6)', () => {
  const T = 11;
  const on = (planetId: string | null, q: number, r: number) => ({
    cell: { planetId, q, r },
    xz: frames.cellXZ(planetId, q, r, T),
  });

  it('in the same frame: hex steps, as the server’s hex_distance', () => {
    const d = attackDistance(on('p1', -2, 0), { planetId: 'p1', q: 2, r: 0 }, frames.cellXZ('p1', 2, 0, T));
    expect(d).toEqual({ cells: 4, sameFrame: true });
    // Both in open space is one frame too.
    expect(attackDistance(on(null, 0, 0), { planetId: null, q: 0, r: 3 }, frames.cellXZ(null, 0, 3, T))).toEqual({ cells: 3, sameFrame: true });
  });

  it('across frames: straight-line cells from where the attacker is drawn, as a missile measures (D27)', () => {
    const from = on('p1', 0, 0);
    const targetXZ = frames.cellXZ('p0', 0, 0, T);
    const d = attackDistance(from, { planetId: 'p0', q: 0, r: 0 }, targetXZ);
    expect(d?.sameFrame).toBe(false);
    expect(d?.cells).toBe(rangeCells(from.xz, targetXZ));
    // Planet ↔ open space is another frame as well, even right next to the planet.
    const space = attackDistance(on(null, 0, 0), { planetId: 'p1', q: 0, r: 0 }, frames.cellXZ('p1', 0, 0, T));
    expect(space?.sameFrame).toBe(false);
  });

  it('is null while the attacker is over no cell (the server says it is between cells)', () => {
    expect(attackDistance({ cell: null, xz: { x: 0, z: 0 } }, { planetId: 'p1', q: 0, r: 0 }, { x: 1, z: 1 })).toBeNull();
  });

  it('reach: whole hex steps in one frame; straight-line cells with the server’s 1e-9 slack across frames', () => {
    expect(attackInReach({ cells: 3, sameFrame: true }, 3)).toBe(true);
    expect(attackInReach({ cells: 4, sameFrame: true }, 3)).toBe(false);
    expect(attackInReach({ cells: 3 + 4e-15, sameFrame: false }, 3)).toBe(true);
    expect(attackInReach({ cells: 3 + CELL_EPSILON * 10, sameFrame: false }, 3)).toBe(false);
    expect(attackInReach({ cells: 0, sameFrame: true }, Number.NaN)).toBe(true);
    expect(attackInReach({ cells: 1, sameFrame: true }, Number.NaN)).toBe(false);
  });

  it('cells away as the player is told: hex steps as they are, straight-line cells rounded up', () => {
    expect(attackCellsAway({ cells: 5, sameFrame: true })).toBe(5);
    expect(attackCellsAway({ cells: 4.2, sameFrame: false })).toBe(5);
    expect(attackCellsAway({ cells: 24 + 4e-15, sameFrame: false })).toBe(24);
  });
});
