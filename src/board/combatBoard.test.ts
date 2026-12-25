/**
 * combatBoard.ts — the answers the board gives before the server is asked: which combat verbs a
 * card offers, whether a launch or an attack is in range (and by how many cells it is not), what
 * the Incoming missiles panel lists, and which missiles to draw.
 *
 * Every distance is the server's: straight-line cells for missiles (D27), hex cells in one frame
 * for ordinary attacks (D23), measured where each piece is DRAWN at that moment (Q4).
 */
import { describe, it, expect } from 'vitest';
import {
  ATTACK_GONE,
  ATTACK_LIST_LIMIT,
  LAUNCH_GONE,
  NOTHING_FLYING,
  NOTHING_THERE,
  NOT_A_CELL,
  ONLY_OWN,
  ONLY_OWN_AIR,
  attackCellView,
  attackHitsText,
  attackView,
  clockText,
  combatCardVerbs,
  combatGlow,
  targetMark,
  drawnPiece,
  incomingView,
  interceptPairCall,
  interceptPairs,
  isAttacker,
  isCombatVerb,
  LAUNCH_LIST_LIMIT,
  launchPartner,
  launchSuggestions,
  launchView,
  launchableMissiles,
  missilesToDraw,
  PAIR_SAME_TARGET,
  ALREADY_CHASED,
  pieceLabel,
  salvoLaunchView,
  spotKey,
  type CombatContext,
  type IncomingView,
} from './combatBoard';
import { rangeCells, wholeCells } from '../lib/combat';
import { boardFrames } from '../lib/boardFrames';
import type { BoardPieceRow } from './livePieces';
import type { Facility, HostingCompat, MissileStrike, Unit, UnitType } from '../types';

// ── Fixtures ─────────────────────────────────────────────────────────────────
// Rows carry dozens of economy columns none of this reads, so the factories build only the ones
// the combat rules touch and cast (the convention of militaryBoard.test.ts).

const ME = 'A';
const P = 'p1';
const NOW = 11;

const frames = boardFrames(
  ['p0', 'p1', 'p2', 'p3'].map((planet_id, slot) => ({ planet_id, slot, spin_direction: 'counterclockwise' })),
);
const PLANETS = [
  { planet_id: 'p0', name: 'Acra' },
  { planet_id: 'p1', name: 'Magister' },
  { planet_id: 'p2', name: 'Quoron' },
  { planet_id: 'p3', name: 'Zy' },
];

const unit = (id: number, unit_type: string, extra: Partial<Unit> = {}): Unit =>
  ({
    global_id: id, type_id: id, unit_type, nation_id: ME, custom_name: null,
    planet_id: null, q: null, r: null, layer: null,
    hosting: null, host_unit: null, host_facility: null, inactive_facility: null, is_active: true,
    route: null, departed_interval: null, arrives_interval: null, attacks_remaining: 1,
    ...extra,
  }) as unknown as Unit;

const at = (id: number, unit_type: string, q: number, r: number, extra: Partial<Unit> = {}): Unit =>
  unit(id, unit_type, { planet_id: P, q, r, ...extra });

const riding = (id: number, unit_type: string, host: { unit?: number; facility?: number }): Unit =>
  unit(id, unit_type, { hosting: 'attachment', host_unit: host.unit ?? null, host_facility: host.facility ?? null });

const facility = (id: number, facility_type: string, q: number, r: number, extra: Partial<Facility> = {}): Facility =>
  ({
    global_id: id, type_id: id, facility_type, owner_nation: ME, custom_name: null, is_active: true,
    planet_id: P, q, r, layer: null, ...extra,
  }) as unknown as Facility;

const type = (unit_type: string, extra: Partial<UnitType>): UnitType =>
  ({ unit_type, class: 'Army', is_shipment_enabled: false, cargo_capacity: null, splash_damage: 0, splash_radius: 0, ...extra }) as unknown as UnitType;

const UNIT_TYPES: UnitType[] = [
  type('Battleship', { class: 'Navy', damage: 10, speed: 3, attack_range: 2 }),
  type('Tank', { damage: 15, speed: 1, attack_range: 3 }),
  type('Cruise Missile', { class: 'Projectile', damage: 25, speed: 6, attack_range: 24 }),
  type('ICBM', { class: 'Projectile', damage: 100, speed: 10, attack_range: 36, splash_damage: 25, splash_radius: 1 }),
  type('Defense Radar', { class: 'Projectile', damage: 0, speed: 0, attack_range: 0 }),
  type('Truck', { class: 'Trade', damage: 0, speed: 6, attack_range: 0, is_shipment_enabled: true }),
  type('Missile Satellite', { class: 'Space Force', damage: 0, speed: 1, attack_range: 0 }),
];

const COMPAT: HostingCompat[] = [
  ['Cruise Missile', 'Battleship'],
  ['ICBM', 'Battleship'],
  ['Cruise Missile', 'Launcher'],
  ['ICBM', 'Launcher'],
  ['Defense Radar', 'Military Base'],
  ['Defense Radar', 'Missile Satellite'],
  ['Cruise Missile', 'Missile Satellite'],
].map(([rider_type, host_type]) => ({ rider_type, host_type, relationship: 'attachment' as const, max_count: 2, exclusive_group: null }));

/** The board as the view shows it: placed pieces, own and rival, with their journeys. */
function rowsOf(units: Unit[], facilities: Facility[], rivals: BoardPieceRow[] = []): BoardPieceRow[] {
  const placed = (u: Unit) => u.hosting == null && u.inactive_facility == null && Number.isInteger(u.q);
  return [
    ...facilities.map((f) => ({ kind: 'facility', id: f.global_id, nation: f.owner_nation, type_key: f.facility_type, planet_id: f.planet_id, q: f.q, r: f.r, layer: null, type_id: f.type_id })),
    ...units.filter(placed).map((u) => ({
      kind: 'unit', id: u.global_id, nation: u.nation_id, type_key: u.unit_type, planet_id: u.planet_id, q: u.q, r: u.r, layer: null, type_id: u.type_id,
      route: u.route ?? null, departed_interval: u.departed_interval ?? null, arrives_interval: u.arrives_interval ?? null,
    })),
    ...rivals,
  ];
}

const rival = (kind: string, id: number, type_key: string, planet_id: string | null, q: number, r: number, extra: Partial<BoardPieceRow> = {}): BoardPieceRow =>
  ({ kind, id, nation: 'B', type_key, planet_id, q, r, layer: null, type_id: id, ...extra });

// The scene: my Battleship (with a Cruise Missile) and Tank on Magister, a Launcher with an ICBM,
// a Military Base with a radar; Nation B's Tank and factory on Magister and a Tank on Acra.
const BATTLESHIP = at(1, 'Battleship', 0, 0, { attacks_remaining: 4 });
const CRUISE = riding(2, 'Cruise Missile', { unit: 1 });
const ICBM = riding(3, 'ICBM', { facility: 10 });
const TANK = at(4, 'Tank', -2, 0);
const RADAR = riding(5, 'Defense Radar', { facility: 11 });
const TRUCK = at(6, 'Truck', 1, 1);
/** A second Cruise Missile on the Battleship: a pair (R2-3). */
const CRUISE_2 = riding(7, 'Cruise Missile', { unit: 1 });
const LAUNCHER = facility(10, 'Launcher', 3, 0, { attacks_remaining: null });
const BASE = facility(11, 'Military Base', 0, 3);
const RIVAL_TANK = rival('unit', 20, 'Tank', P, 2, 0);
const RIVAL_FACTORY = rival('facility', 30, 'Tier I Factory', P, -4, 1);
const RIVAL_ON_ACRA = rival('unit', 21, 'Tank', 'p0', 0, 0);

function ctx(over: { units?: Unit[]; facilities?: Facility[]; rivals?: BoardPieceRow[]; now?: number } = {}): CombatContext {
  const units = over.units ?? [BATTLESHIP, CRUISE, ICBM, TANK, RADAR, TRUCK];
  const facilities = over.facilities ?? [LAUNCHER, BASE];
  return {
    nationId: ME,
    units,
    facilities,
    unitTypes: UNIT_TYPES,
    compat: COMPAT,
    boardRows: rowsOf(units, facilities, over.rivals ?? [RIVAL_TANK, RIVAL_FACTORY, RIVAL_ON_ACRA]),
    planets: PLANETS,
    frames,
    now: over.now ?? NOW,
  };
}

const rowFor = (c: CombatContext, kind: string, id: number): BoardPieceRow =>
  c.boardRows.find((b) => b.kind === kind && b.id === id) as BoardPieceRow;

// ── The card ─────────────────────────────────────────────────────────────────

describe('combatCardVerbs', () => {
  it('offers Launch for each missile or ICBM a host of yours carries, and not for a radar', () => {
    const c = ctx();
    expect(combatCardVerbs(rowFor(c, 'facility', 10), c)).toEqual([
      { key: 'mil-launch-3', label: 'Launch ICBM #3…', open: { verb: 'launch', missileId: 3 } },
    ]);
    expect(combatCardVerbs(rowFor(c, 'facility', 11), c)).toEqual([]);
    expect(launchableMissiles({ kind: 'facility', id: 11 }, c)).toEqual([]);
  });

  it('offers Launch and Attack on an armed unit that carries a missile', () => {
    const c = ctx();
    expect(combatCardVerbs(rowFor(c, 'unit', 1), c).map((v) => v.label)).toEqual(['Launch Cruise Missile #2…', 'Attack…']);
  });

  it('offers Attack only on a unit that deals damage and is not a missile, ICBM or radar', () => {
    const c = ctx();
    expect(combatCardVerbs(rowFor(c, 'unit', 4), c)).toEqual([
      { key: 'mil-attack', label: 'Attack…', open: { verb: 'attack', attackerId: 4 } },
    ]);
    expect(combatCardVerbs(rowFor(c, 'unit', 6), c)).toEqual([]); // a Truck does no damage
    const missileOnItsOwn = at(7, 'Cruise Missile', 5, 5);
    const c2 = ctx({ units: [missileOnItsOwn] });
    expect(isAttacker(rowFor(c2, 'unit', 7), c2)).toBe(false);
  });

  it('offers nothing on a rival’s piece', () => {
    const c = ctx();
    expect(combatCardVerbs(RIVAL_TANK, c)).toEqual([]);
  });

  // Founder, 2026-12-16: "If a host piece is carrying an attachment of 2 missiles, both should be
  // able to be launched at the same time" (R2-3).
  it('offers Launch both on a host carrying two missiles, opening on the first of them', () => {
    const c = ctx({ units: [BATTLESHIP, CRUISE, CRUISE_2] });
    const verbs = combatCardVerbs(rowFor(c, 'unit', 1), c);
    expect(verbs.map((v) => v.label)).toEqual(['Launch Cruise Missile #2…', 'Launch Cruise Missile #7…', 'Launch both…', 'Attack…']);
    expect(verbs[2]).toEqual({ key: 'mil-launch-both', label: 'Launch both…', open: { verb: 'launch', missileId: 2, both: true } });
  });

  // Founder, 2026-12-17: buttons only when the action is valid. A host that has used its attack
  // this interval cannot launch, so its card offers no Launch.
  it('regression: offers no Launch from a host with no attack left, and greys out its Attack', () => {
    const c = ctx({ units: [{ ...BATTLESHIP, attacks_remaining: 0 } as typeof BATTLESHIP, CRUISE] });
    expect(combatCardVerbs(rowFor(c, 'unit', 1), c)).toEqual([
      { key: 'mil-attack', label: 'Attack…', open: { verb: 'attack', attackerId: 1 }, disabled: true },
    ]);
  });

  it('knows its two modes', () => {
    expect(isCombatVerb('launch')).toBe(true);
    expect(isCombatVerb('attack')).toBe(true);
    expect(isCombatVerb('attach')).toBe(false);
  });
});

// ── Launch ───────────────────────────────────────────────────────────────────

describe('launchView — rules 8, 9 (D17, D27, E11)', () => {
  it('says what it is and where it fires from, before a target is picked', () => {
    const v = launchView(2, null, ctx());
    expect(v.title).toBe('Launch Cruise Missile #2');
    expect(v.subtitle).toBe('From Battleship #1 · reaches 24 cells · 25 damage');
    expect(v.blocker).toBeNull();
    expect(v.call).toBeNull();
  });

  it('is in range by straight-line cells, and names the call the server takes', () => {
    const v = launchView(2, { planetId: P, q: 5, r: 0 }, ctx());
    expect(v.verdict?.ok).toBe(true);
    expect(v.verdict?.text).toMatch(/^In range: the target is 5 cells away and this missile reaches 24\. It lands in /);
    // R3-7: every launch goes through launch_missiles, its shot carrying the level clicked (the ground here).
    expect(v.call).toEqual({ fn: 'launch_missiles', args: { p_shots: [{ missile_id: 2, planet_id: P, q: 5, r: 0, level: 'ground' }] } });
  });

  it('says how many cells closer the host must come when the target is out of range (another planet)', () => {
    // Magister's centre to Zy's centre: 75 units = 38.49 cells at the 1.125 cell, rounded up to 39;
    // the missile reaches 24.
    const v = launchView(2, { planetId: 'p3', q: 0, r: 0 }, ctx());
    expect(v.verdict).toEqual({
      ok: false,
      text: 'Out of range: the target is 39 cells away and this missile reaches 24. Move 15 cells closer.',
    });
    expect(v.call).toBeNull();
  });

  // REGRESSION (review 2026-12-15, F7): 4 cells from the Battleship computes 4.000000000000001, and
  // a missile reaching 4 was told "5 cells away — move 1 closer". The server ignores 1e-9 of noise.
  it('a target exactly at the reach is in range, despite float noise', () => {
    const c = ctx();
    const short = { ...c, unitTypes: c.unitTypes.map((t) => (t.unit_type === 'Cruise Missile' ? { ...t, attack_range: 4 } : t)) };
    const v = launchView(2, { planetId: P, q: -4, r: 0 }, short);
    expect(v.verdict?.ok).toBe(true);
    expect(v.verdict?.text).toMatch(/^In range: the target is 4 cells away and this missile reaches 4\./);
  });

  it('can aim at a cell of open space', () => {
    // (13, −6): open space 21.3 cells from Magister's centre (the board's centre is 27.2, past 24).
    const v = launchView(2, { planetId: null, q: 13, r: -6 }, ctx());
    expect(v.target?.where).toBe('a cell of open space, empty right now');
    expect(v.verdict?.ok).toBe(true);
    // Open space is all air (R3-6).
    expect(v.call?.args).toEqual({ p_shots: [{ missile_id: 2, planet_id: null, q: 13, r: -6, level: 'air' }] });
  });

  it('refuses the cell it is launched from', () => {
    const v = launchView(2, { planetId: P, q: 0, r: 0 }, ctx());
    expect(v.verdict?.ok).toBe(false);
    expect(v.verdict?.text).toMatch(/cannot strike the cell it is launched from/);
    expect(v.call).toBeNull();
  });

  it('refuses a cell that is neither a planet’s nor open space', () => {
    const v = launchView(2, { planetId: P, q: 40, r: 0 }, ctx());
    expect(v.verdict?.text).toMatch(/not a cell a missile can be aimed at/);
    expect(v.call).toBeNull();
  });

  it('names what stands on the target, yours included, and the ICBM’s blast', () => {
    const c = ctx();
    const v = launchView(3, { planetId: P, q: 2, r: 0 }, c);
    expect(v.title).toBe('Launch ICBM #3');
    expect(v.subtitle).toBe('From Launcher #10 · reaches 36 cells · 100 damage');
    expect(v.target?.where).toBe('a cell on Magister — Tank (Nation B)');
    expect(v.target?.hits).toBe(
      '100 damage to every piece on the ground there when it lands, and 25 to every piece on the ground within 1 cell of it — yours included.',
    );
    expect(v.verdict?.ok).toBe(true);
    const own = launchView(3, { planetId: P, q: 0, r: 0 }, c);
    expect(own.target?.where).toBe('a cell on Magister — Battleship #1 (yours)');
  });

  it('says an empty cell is empty, and what it is next to', () => {
    const v = launchView(2, { planetId: P, q: -4, r: 2 }, ctx());
    expect(v.target?.where).toBe('a cell on Magister, empty right now, next to Tier I Factory (Nation B)');
  });

  it('cannot fire once its host has used its attack this interval (D17)', () => {
    const tired = { ...BATTLESHIP, attacks_remaining: 0 };
    const v = launchView(2, { planetId: P, q: 5, r: 0 }, ctx({ units: [tired, CRUISE] }));
    expect(v.blocker).toBe('Battleship #1 has used its attack for this interval. It can launch again next interval.');
    expect(v.call).toBeNull();
  });

  it('cannot fire from a host stored in a Military Base (D13)', () => {
    const stored = unit(1, 'Battleship', { inactive_facility: 11, is_active: true, attacks_remaining: 4 });
    const v = launchView(2, null, ctx({ units: [stored, CRUISE] }));
    expect(v.blocker).toMatch(/must be on the board to launch it/);
  });

  it('says so when the missile has gone', () => {
    expect(launchView(99, null, ctx()).blocker).toBe(LAUNCH_GONE);
    const loose = at(2, 'Cruise Missile', 4, 4);
    expect(launchView(2, null, ctx({ units: [BATTLESHIP, loose] })).blocker).toBe(LAUNCH_GONE);
  });

  it('measures from where a MOVING host is drawn, not where it set off (Q4)', () => {
    // Half-way from (0,0) to (2,0): drawn on step 1 — the same answer as a host parked there.
    const moving = at(1, 'Battleship', 0, 0, {
      attacks_remaining: 4,
      route: [{ p: P, q: 0, r: 0, c: 0 }, { p: P, q: 1, r: 0, c: 1 }, { p: P, q: 2, r: 0, c: 2 }],
      departed_interval: 10, arrives_interval: 12,
    });
    const target = { planetId: P, q: 8, r: 0 };
    const fromStep1 = launchView(2, target, ctx({ units: [at(1, 'Battleship', 1, 0, { attacks_remaining: 4 }), CRUISE] }));
    const fromStart = launchView(2, target, ctx({ units: [at(1, 'Battleship', 0, 0, { attacks_remaining: 4 }), CRUISE] }));
    const v = launchView(2, target, ctx({ units: [moving, CRUISE] }));
    expect(v.verdict?.text).toBe(fromStep1.verdict?.text);
    expect(v.verdict?.text).not.toBe(fromStart.verdict?.text);
  });
});

describe('launch both — R2-3 (founder, 2026-12-16)', () => {
  const pair = () => ctx({ units: [BATTLESHIP, CRUISE, CRUISE_2, TANK, RADAR] });

  it('finds the other missile on the same host, and none when it carries one', () => {
    expect(launchPartner(2, pair())?.global_id).toBe(7);
    expect(launchPartner(7, pair())?.global_id).toBe(2);
    expect(launchPartner(2, ctx())).toBeNull();
    expect(launchPartner(3, ctx())).toBeNull(); // the Launcher's lone ICBM
    expect(launchPartner(99, pair())).toBeNull();
    expect(salvoLaunchView(2, null, 'same', null, ctx())).toBeNull();
  });

  it('fires both at the same cell for one attack, as one launch_missiles call', () => {
    const v = salvoLaunchView(2, { planetId: P, q: 5, r: 0 }, 'same', null, pair());
    expect(v?.title).toBe('Launch Cruise Missile #2 and Cruise Missile #7');
    expect(v?.missiles).toEqual([{ missileId: 2, label: 'Cruise Missile #2' }, { missileId: 7, label: 'Cruise Missile #7' }]);
    expect(v?.secondTarget).toBeNull();
    // Two missiles of one type from one host agree: the first's verdict says it for both.
    expect(v?.secondVerdict).toBeNull();
    expect(v?.note).toBe(
      'Both fire together, for one of Battleship #1’s attacks. Both strike the same cell: 25 damage each, 50 in all, to every piece on the ground there when they land. A defender needs one missile to stop each of yours.',
    );
    expect(v?.call).toEqual({
      fn: 'launch_missiles',
      args: { p_shots: [{ missile_id: 2, planet_id: P, q: 5, r: 0, level: 'ground' }, { missile_id: 7, planet_id: P, q: 5, r: 0, level: 'ground' }] },
    });
  });

  it('fires each at its own cell — another planet or open space — once both are picked and in range', () => {
    const c = pair();
    expect(salvoLaunchView(2, { planetId: P, q: 5, r: 0 }, 'other', null, c)?.call).toBeNull();
    const v = salvoLaunchView(2, { planetId: P, q: 5, r: 0 }, 'other', { planetId: null, q: 13, r: -6 }, c);
    expect(v?.secondTarget?.where).toBe('a cell of open space, empty right now');
    expect(v?.secondVerdict?.ok).toBe(true);
    expect(v?.note).toMatch(/Each strikes its own cell\./);
    expect(v?.call).toEqual({
      fn: 'launch_missiles',
      args: { p_shots: [{ missile_id: 2, planet_id: P, q: 5, r: 0, level: 'ground' }, { missile_id: 7, planet_id: null, q: 13, r: -6, level: 'air' }] },
    });
  });

  it('holds the pair when either shot would be refused, saying which (all or nothing)', () => {
    // Zy is 39 cells away: the second shot is out of range, so neither goes.
    const v = salvoLaunchView(2, { planetId: P, q: 5, r: 0 }, 'other', { planetId: 'p3', q: 0, r: 0 }, pair());
    expect(v?.secondVerdict).toEqual({ ok: false, text: 'Out of range: the target is 39 cells away and this missile reaches 24. Move 15 cells closer.' });
    expect(v?.call).toBeNull();
    const own = salvoLaunchView(2, { planetId: P, q: 0, r: 0 }, 'same', null, pair());
    expect(own?.call).toBeNull();
  });

  it('cannot fire once the host has used its attack this interval (D17)', () => {
    const tired = { ...BATTLESHIP, attacks_remaining: 0 };
    const v = salvoLaunchView(2, { planetId: P, q: 5, r: 0 }, 'same', null, ctx({ units: [tired, CRUISE, CRUISE_2] }));
    expect(v?.call).toBeNull();
    expect(launchView(2, { planetId: P, q: 5, r: 0 }, ctx({ units: [tired, CRUISE, CRUISE_2] })).blocker).toMatch(/has used its attack/);
  });
});

describe('launchSuggestions — the keyboard’s way to aim', () => {
  it('lists rival pieces on any planet, nearest the host first, marking those in range', () => {
    const list = launchSuggestions(2, ctx());
    expect(list.map((s) => s.key)).toEqual(['unit:20', 'facility:30', 'unit:21']);
    // The count is the server's `ceil(board_cells_between)`; 2 cells along a row computes as
    // 2.0000000000000004 on both sides, so it is not pinned here (reported to the E0/B3 owners).
    expect(list[0]).toMatchObject({ key: 'unit:20', spot: { planetId: P, q: 2, r: 0 }, inRange: true });
    expect(list[0].label).toMatch(/^Tank \(Nation B\) on Magister — \d+ cells away, in range$/);
    // Acra's centre is 75 units from Magister's: 39 cells, past a Cruise Missile's 24.
    expect(list[2].label).toBe('Tank (Nation B) on Acra — 39 cells away');
    expect(list[2].inRange).toBe(false);
  });

  it('lists at most a few, and nothing for a missile that cannot fire from where it is', () => {
    const many = Array.from({ length: 12 }, (_, i) => rival('unit', 100 + i, 'Troops', P, -2 + (i % 4), 5 + Math.floor(i / 4)));
    expect(launchSuggestions(2, ctx({ rivals: many }))).toHaveLength(LAUNCH_LIST_LIMIT);
    expect(launchSuggestions(99, ctx())).toEqual([]);
    const stored = unit(1, 'Battleship', { inactive_facility: 11 });
    expect(launchSuggestions(2, ctx({ units: [stored, CRUISE] }))).toEqual([]);
  });
});

// ── Attack ───────────────────────────────────────────────────────────────────

describe('attackView — an attack names a CELL (rule 11; D31, D32; R2-6; R3-3)', () => {
  const ACRA_AWAY = wholeCells(rangeCells(frames.cellXZ(P, -2, 0, NOW), frames.cellXZ('p0', 0, 0, NOW)));

  it('lists the cells where rival pieces stand, in ANY frame, nearest first, marking those in range', () => {
    const v = attackView(4, null, ctx());
    expect(v.title).toBe('Attack with Tank #4');
    expect(v.subtitle).toBe('Reach 3 cells · 15 damage · 1 attack left this interval');
    expect(ACRA_AWAY).toBe(37);
    expect(v.candidates.map((c) => c.label)).toEqual([
      'Tier I Factory (Nation B) on Magister — 2 cells away, in range',
      'Tank (Nation B) on Magister — 4 cells away',
      // Another planet is a target too now (R2-6), measured in straight-line cells.
      'Tank (Nation B) on Acra — 37 cells away',
    ]);
    expect(v.candidates[0].spot).toEqual({ planetId: P, q: -4, r: 1, level: 'ground' });
    expect(v.candidates[0].key).toBe(spotKey({ planetId: P, q: -4, r: 1 }));
    // A key never reaches the player's eyes; a label never carries coordinates.
    expect(v.candidates.every((c) => !/-?\d+, ?-?\d+/.test(c.label))).toBe(true);
  });

  it('lists a cell once, naming every rival piece on it, and a craft in open space by where it is', () => {
    const v = attackView(4, null, ctx({
      rivals: [
        rival('unit', 20, 'Tank', P, 2, 0),
        rival('facility', 31, 'Copper Mine', P, 2, 0, { nation: 'C' }),
        rival('unit', 40, 'Space Fighter', null, 3, -16),
      ],
    }));
    expect(v.candidates[0].label).toBe('Copper Mine (Nation C), Tank (Nation B) on Magister — 4 cells away');
    expect(v.candidates.some((c) => c.spot.planetId === null && c.label.startsWith('Space Fighter (Nation B) in open space'))).toBe(true);
  });

  it('lists no more than the nearest few', () => {
    const many = Array.from({ length: 12 }, (_, i) => rival('unit', 100 + i, 'Troops', P, -2 + (i % 4), 5 + Math.floor(i / 4)));
    expect(attackView(4, null, ctx({ rivals: many })).candidates).toHaveLength(ATTACK_LIST_LIMIT);
  });

  it('attacks a cell in range at once (Q2), with the server’s attack_cell call', () => {
    const v = attackView(4, { planetId: P, q: -4, r: 1 }, ctx());
    expect(v.verdict).toEqual({ ok: true, text: 'In range: 2 cells away, reach 3.' });
    expect(v.call).toEqual({ fn: 'attack_cell', args: { p_attacker_id: 4, p_planet_id: P, p_q: -4, p_r: 1, p_require_target: false, p_level: 'ground' } });
    expect(v.target).toEqual({
      spot: { planetId: P, q: -4, r: 1, level: 'ground' },
      where: 'a cell on Magister — Tier I Factory (Nation B)',
      hits: 'Hits Tier I Factory (Nation B) for 15 damage.',
    });
    expect(v.warning).toBeNull();
  });

  it('says how many cells closer it must come, and offers no attack and no move (R3-3: move OR attack)', () => {
    const v = attackView(4, { planetId: P, q: 2, r: 0 }, ctx());
    expect(v.verdict).toEqual({ ok: false, text: 'Out of range: 4 cells away, reach 3. Move 1 cell closer.' });
    expect(v.call).toBeNull();
    // "Move with attack" is gone: the view carries nothing that would plan a trip toward the cell.
    expect(v).not.toHaveProperty('canApproach');
    expect(v).not.toHaveProperty('approachTo');
  });

  it('measures another planet in straight-line cells, as the server does', () => {
    const v = attackView(4, { planetId: 'p0', q: 0, r: 0 }, ctx());
    expect(v.verdict).toEqual({ ok: false, text: `Out of range: ${ACRA_AWAY} cells away, reach 3. Move ${ACRA_AWAY - 3} cells closer.` });
    expect(v.call).toBeNull();
  });

  it('reaches across frames when the straight line is short enough: open space onto a planet cell', () => {
    // A Space Fighter parked in open space 1.33 straight-line cells from Magister's edge (at NOW).
    const fighter = unit(9, 'Space Fighter', { planet_id: null, q: 4, r: -21 });
    const types = [...UNIT_TYPES, type('Space Fighter', { class: 'Space Force', damage: 20, speed: 4, attack_range: 2, can_leave_planet: true })];
    const edge = { planetId: P, q: -14, r: -1 };
    const c = { ...ctx({ units: [fighter], rivals: [rival('unit', 20, 'Tank', P, -14, -1)] }), unitTypes: types };
    const v = attackView(9, edge, c);
    expect(v.verdict).toEqual({ ok: true, text: 'In range: 2 cells away, reach 2.' });
    expect(v.call).toEqual({ fn: 'attack_cell', args: { p_attacker_id: 9, p_planet_id: P, p_q: -14, p_r: -1, p_require_target: false, p_level: 'ground' } });
    // With a reach of 1 the same 1.33 cells is out: the numbers are the server's whole cells.
    const short = { ...c, unitTypes: types.map((t) => (t.unit_type === 'Space Fighter' ? { ...t, attack_range: 1 } : t)) };
    expect(attackView(9, edge, short).verdict).toEqual({ ok: false, text: 'Out of range: 2 cells away, reach 1. Move 1 cell closer.' });
  });

  it('aims at the CELL: a piece that has moved on is not there to hit (Q4)', () => {
    // Nation B's Tank set off from (2,0) toward (4,0); half-way through its trip it is drawn on (3,0).
    const driving = rival('unit', 20, 'Tank', P, 2, 0, {
      route: [{ p: P, q: 2, r: 0, c: 0 }, { p: P, q: 3, r: 0, c: 1 }, { p: P, q: 4, r: 0, c: 2 }],
      departed_interval: 10, arrives_interval: 12,
    });
    const c = ctx({ rivals: [driving] });
    expect(attackView(4, null, c).candidates.map((x) => x.spot)).toEqual([{ planetId: P, q: 3, r: 0, level: 'ground' }]);
    const drawnOn = attackView(4, { planetId: P, q: 3, r: 0 }, c);
    expect(drawnOn.verdict?.text).toBe('Out of range: 5 cells away, reach 3. Move 2 cells closer.');
    // It is passing your Launcher there: the Launcher is named, and spared.
    expect(drawnOn.target?.where).toBe('a cell on Magister — Launcher #10 (yours), Tank (Nation B)');
    expect(drawnOn.target?.hits).toBe('Hits Tank (Nation B) for 15 damage. Your own piece there is not hit.');
    // The cell it set out from is empty now.
    const left = attackView(4, { planetId: P, q: 2, r: 0 }, c);
    expect(left.warning).toBe(NOTHING_THERE);
    expect(left.target?.hits).toBe('');
  });

  it('warns before an attack on an empty cell, and still allows it (R2-6)', () => {
    const v = attackView(4, { planetId: P, q: -2, r: 2 }, ctx());
    expect(v.warning).toBe(NOTHING_THERE);
    expect(v.target?.where).toBe('a cell on Magister, empty right now');
    expect(v.verdict).toEqual({ ok: true, text: 'In range: 2 cells away, reach 3.' });
    expect(v.call).toEqual({ fn: 'attack_cell', args: { p_attacker_id: 4, p_planet_id: P, p_q: -2, p_r: 2, p_require_target: false, p_level: 'ground' } });
  });

  it('refuses a cell holding only your own pieces (D31, R2-6)', () => {
    const v = attackView(4, { planetId: P, q: 0, r: 0 }, ctx());
    expect(v.verdict).toEqual({ ok: false, text: ONLY_OWN });
    expect(v.target?.where).toBe('a cell on Magister — Battleship #1 (yours)');
    expect(v.call).toBeNull();
  });

  it('spares your own pieces on a cell it shares with a rival', () => {
    const v = attackView(4, { planetId: P, q: 0, r: 0 }, ctx({ rivals: [rival('unit', 20, 'Tank', P, 0, 0), rival('unit', 22, 'Troops', P, 0, 0)] }));
    expect(v.target?.hits).toBe('Hits Tank (Nation B) and Troops (Nation B) for 15 damage each. Your own piece there is not hit.');
    expect(v.call?.fn).toBe('attack_cell');
  });

  it('holds the attack once it has used its attacks this interval', () => {
    const tired = { ...TANK, attacks_remaining: 0 };
    const near = attackView(4, { planetId: P, q: -4, r: 1 }, ctx({ units: [tired] }));
    expect(near.verdict?.ok).toBe(false);
    expect(near.verdict?.text).toMatch(/used its attacks for this interval/);
    expect(near.call).toBeNull();
    expect(near.subtitle).toMatch(/0 attacks left this interval/);
  });

  it('says so when the cell is not on the board or the attacker has gone', () => {
    expect(attackView(4, { planetId: P, q: 99, r: 0 }, ctx()).verdict?.text).toMatch(/not a cell that can be attacked/);
    expect(attackView(4, { planetId: 'nowhere', q: 0, r: 0 }, ctx()).call).toBeNull();
    expect(attackView(99, null, ctx()).blocker).toBe(ATTACK_GONE);
    expect(attackView(6, null, ctx()).blocker).toBe(ATTACK_GONE); // a Truck is no attacker
  });

  it('describes the cell the same whoever attacks it — what a corps is shown (attackCellView)', () => {
    const c = ctx({ rivals: [rival('unit', 20, 'Tank', P, 0, 0), rival('unit', 22, 'Troops', P, 0, 0)] });
    const shared = attackCellView({ planetId: P, q: 0, r: 0 }, c);
    expect(shared.where).toBe('a cell on Magister — Battleship #1 (yours), Tank (Nation B), Troops (Nation B)');
    expect(shared.rivals.map((r) => r.id)).toEqual([20, 22]);
    expect(shared.mine.map((r) => r.id)).toEqual([1]);
    expect(shared.refusal).toBeNull();
    expect(shared.warning).toBeNull();
    // A corps: every unit deals its own damage, so the amount is left out.
    expect(attackHitsText(shared, null, c)).toBe('Hits Tank (Nation B) and Troops (Nation B). Your own piece there is not hit.');
    expect(attackHitsText(shared, 15, c)).toBe(attackView(4, { planetId: P, q: 0, r: 0 }, c).target?.hits);

    expect(attackCellView({ planetId: P, q: 0, r: 0 }, ctx()).refusal).toBe(ONLY_OWN);
    expect(attackCellView({ planetId: P, q: 99, r: 0 }, ctx()).refusal).toBe(NOT_A_CELL);
    const empty = attackCellView({ planetId: P, q: -2, r: 2 }, ctx());
    expect([empty.refusal, empty.warning, attackHitsText(empty, 15, ctx())]).toEqual([null, NOTHING_THERE, '']);
  });

  it('keys a cell LEVEL for matching, never for showing (R3-6: the ground and the air above it differ)', () => {
    expect(spotKey({ planetId: null, q: 1, r: -2 })).toBe('space:1:-2:air');
    expect(spotKey({ planetId: P, q: 1, r: 2 })).toBe(`${P}:1:2:ground`);
    expect(spotKey({ planetId: P, q: 1, r: 2, level: 'air' })).not.toBe(spotKey({ planetId: P, q: 1, r: 2 }));
  });
});

// Founder, 2026-12-16 (R2-7): "All members' damage, one attack" — 4 Troops attack once for 40, with
// one member's reach. Round 3 (R3-2, "Count ready members"): only the members still ready this
// interval fire (attacks_remaining counts member-attacks). A group is named with its size wherever a
// piece is named.
describe('attackView — a group of Troops', () => {
  const troopsType = type('Troops', { damage: 10, speed: 2, attack_range: 2, max_health: 15 });
  const groupCtx = (rivals: BoardPieceRow[] = [RIVAL_TANK], ready = 4) => ({
    ...ctx({ units: [at(8, 'Troops', 1, 0, { group_size: 4, attacks_remaining: ready })], facilities: [], rivals }),
    unitTypes: [...UNIT_TYPES, troopsType],
  });

  it('deals every ready member’s damage in one attack, and says so', () => {
    const v = attackView(8, { planetId: P, q: 2, r: 0 }, groupCtx());
    expect(v.title).toBe('Attack with Troops #8 ×4');
    expect(v.subtitle).toBe('Reach 2 cells · 40 (4 × 10) damage · 4 of 4 ready this interval');
    expect(v.target?.hits).toBe('Hits Tank (Nation B) for 40 damage.');
  });

  it('R3-2: with only some members ready, the attack deals only theirs', () => {
    const v = attackView(8, { planetId: P, q: 2, r: 0 }, groupCtx([RIVAL_TANK], 2));
    expect(v.subtitle).toBe('Reach 2 cells · 20 (2 of 4 ready × 10) damage · 2 of 4 ready this interval');
    expect(v.target?.hits).toBe('Hits Tank (Nation B) for 20 damage.');
    expect(attackView(8, { planetId: P, q: 2, r: 0 }, groupCtx([RIVAL_TANK], 0)).subtitle).toMatch(/0 of 4 ready this interval/);
  });

  it('names a rival’s group with its size', () => {
    const c = groupCtx([rival('unit', 60, 'Troops', P, 2, 0, { group_size: 3 })]);
    expect(pieceLabel(rowFor(c, 'unit', 60), c)).toBe('Troops ×3 (Nation B)');
    expect(attackView(8, null, c).candidates[0].label).toBe('Troops ×3 (Nation B) on Magister — 1 cell away, in range');
  });
});

// ── Incoming missiles ────────────────────────────────────────────────────────

const strike = (over: Partial<MissileStrike> = {}): MissileStrike => ({
  id: 50, nation_id: 'B', missile_type: 'Cruise Missile', kind: 'strike', target_strike_id: null,
  host_kind: 'unit', host_id: 77, host_type: 'Battleship',
  // Launched from Acra's eastern edge at the start of interval 10, aimed at my Battleship's cell
  // (Magister's centre): 50 units, 25.66 cells at the 1.125 cell. From Acra's centre it would be
  // 28.9 cells away a quarter of the way along — past a Cruise Missile's 24, so nothing to shoot with.
  from_x: -12.5, from_z: -37.5, launched_interval: '10', impact_interval: '14',
  meet_interval: null, meet_x: null, meet_z: null,
  planet_id: P, q: 0, r: 0, speed: 6, cost_cells: 25.66, damage: 25, splash_damage: 0, splash_radius: 0,
  status: 'flying', resolved_interval: null, created_at: '2026-12-15T00:00:00Z', ...over,
});

describe('incomingView — rule 7, Q1', () => {
  it('lists an incoming missile the radar sees, with its countdown and the race in cells', () => {
    const [v] = incomingView([strike()], ctx(), 60_000);
    expect(v.heading).toBe('Cruise Missile from Nation B');
    expect(v.target).toBe('Aimed at a cell on Magister — Battleship #1 (yours)');
    expect(v.intervalsLeft).toBe(3);
    expect(v.landsIn).toBe('3:00');
    expect(v.cellsToGo).toBe(18);
    expect(v.interceptable).toBe(true);
    expect(v.none).toBeNull();
  });

  // REGRESSION (founder, 2026-12-16, R2-1 — reverts F16): "only cruise missiles can shoot down
  // other cruise missiles. ICBM cannot shoot down or be shot down." The Launcher's ICBM is not offered.
  it('offers each Cruise Missile on a placed host — never an ICBM — measured to the missile NOW', () => {
    // A quarter of the way from Acra's edge to Magister: 37.5 units = 19.25 cells from my Battleship.
    const [v] = incomingView([strike()], ctx(), 60_000);
    expect(v.number).toBe(1);
    expect(v.interceptors).toEqual([
      {
        missileId: 2,
        label: 'Cruise Missile #2 on Battleship #1',
        missileLabel: 'Cruise Missile #2',
        hostKey: 'unit:1',
        hostLabel: 'Battleship #1',
        detail: '20 cells from it',
        canFire: true,
        call: { fn: 'intercept_missile', args: { p_interceptor_id: 2, p_strike_id: 50 } },
      },
    ]);
  });

  // REGRESSION (founder, 2026-12-16, R2-2 — reverts F17): "any combat even if 'defensive' still
  // counts as attack". Listed, so the player sees why, but it cannot fire.
  it('holds a missile whose host has used its attack this interval, saying why', () => {
    const spentShip = { ...BATTLESHIP, attacks_remaining: 0 };
    const [v] = incomingView([strike()], ctx({ units: [spentShip, CRUISE, RADAR], facilities: [BASE] }), 60_000);
    expect(v.interceptors.map((i) => [i.missileId, i.canFire])).toEqual([[2, false]]);
    expect(v.interceptors[0].detail).toBe(
      'Battleship #1 has used its attack for this interval — shooting down counts as an attack. It can fire again next interval.',
    );
  });

  it('a Launcher not yet refilled (no count yet) is left to the server', () => {
    const cmOnLauncher = riding(8, 'Cruise Missile', { facility: 10 });
    // Half-way there (interval 12): well within a Cruise Missile's 24 cells of the Launcher.
    const [v] = incomingView([strike()], ctx({ units: [cmOnLauncher, RADAR], now: 12 }), 60_000);
    expect(v.interceptors.map((i) => [i.missileId, i.canFire, i.hostKey])).toEqual([[8, true, 'facility:10']]);
  });

  it('says how far a missile out of reach is, and does not offer it', () => {
    const farLauncher = facility(12, 'Launcher', 0, 0, { planet_id: 'p3', attacks_remaining: 1 });
    const farMissile = riding(8, 'Cruise Missile', { facility: 12 });
    const [v] = incomingView([strike()], ctx({ units: [RADAR, farMissile], facilities: [BASE, farLauncher] }), 60_000);
    expect(v.interceptors).toHaveLength(1);
    expect(v.interceptors[0].canFire).toBe(false);
    // Zy's centre to the missile (half-way between the planets' x): 83.85 units = 43.03 cells.
    expect(v.interceptors[0].detail).toBe('Out of reach: 44 cells from it; it reaches 24.');
  });

  it('shows nothing without a radar watching the target’s planet', () => {
    expect(incomingView([strike()], ctx({ units: [BATTLESHIP, CRUISE] }), 60_000)).toEqual([]);
    expect(incomingView([strike({ planet_id: 'p0' })], ctx(), 60_000)).toEqual([]);
  });

  it('a radar on a Missile Satellite watches open space too', () => {
    const sat = at(9, 'Missile Satellite', 3, 3, { planet_id: null });
    const satRadar = riding(13, 'Defense Radar', { unit: 9 });
    const views = incomingView([strike({ planet_id: null, q: 1, r: 1 })], ctx({ units: [sat, satRadar] }), 60_000);
    expect(views).toHaveLength(1);
    expect(views[0].target).toBe('Aimed at a cell of open space, empty right now');
  });

  it('an ICBM cannot be shot down (D14)', () => {
    const [v] = incomingView([strike({ missile_type: 'ICBM' })], ctx(), 60_000);
    expect(v.interceptable).toBe(false);
    expect(v.interceptors).toEqual([]);
    expect(v.none).toBe('An ICBM cannot be shot down — it always hits.');
  });

  it('is not your own launch, and says when one of yours is already on its way to it', () => {
    expect(incomingView([strike({ nation_id: ME })], ctx(), 60_000)).toEqual([]);
    const mine = strike({ id: 51, nation_id: ME, kind: 'intercept', target_strike_id: 50, meet_interval: '13', meet_x: 0, meet_z: -37.5 });
    const [v] = incomingView([strike(), mine], ctx(), 60_000);
    expect(v.note).toBe('1 missile of yours is on its way to it.');
  });

  it('REGRESSION (review, 2026-12-16): no second shot at a missile one of yours is already chasing — one of yours for one of theirs', () => {
    const mine = strike({ id: 51, nation_id: ME, kind: 'intercept', target_strike_id: 50, meet_interval: '13', meet_x: 0, meet_z: -37.5 });
    const [v] = incomingView([strike(), mine], ctx(), 60_000);
    expect(v.interceptors.length).toBeGreaterThan(0);
    expect(v.interceptors.every((i) => !i.canFire && i.detail === ALREADY_CHASED)).toBe(true);
    expect(ALREADY_CHASED).toBe('One of your missiles is already on its way to that missile.');
    // Another nation's interceptor at it is not yours: you may still fire.
    const theirs = { ...mine, nation_id: 'C' };
    const [w] = incomingView([strike(), theirs], ctx(), 60_000);
    expect(w.note).toBeNull();
    expect(w.interceptors.some((i) => i.canFire)).toBe(true);
  });

  it('says why nothing can be fired when no Cruise Missile is ready — an ICBM does not count', () => {
    const none = 'You have no Cruise Missile attached to a host on the board to shoot it down with.';
    const [v] = incomingView([strike()], ctx({ units: [RADAR], facilities: [BASE] }), 60_000);
    expect(v.none).toBe(none);
    const [onlyIcbm] = incomingView([strike()], ctx({ units: [ICBM, RADAR] }), 60_000);
    expect(onlyIcbm.interceptors).toEqual([]);
    expect(onlyIcbm.none).toBe(none);
  });

  it('numbers the incoming missiles soonest first', () => {
    const later = strike({ id: 51, impact_interval: '15' });
    const views = incomingView([later, strike()], ctx(), 60_000);
    expect(views.map((v) => [v.strikeId, v.number])).toEqual([[50, 1], [51, 2]]);
  });
});

// ── Shoot down with both (R2-3) ──────────────────────────────────────────────

describe('interceptPairs — both of a host’s Cruise Missiles at once, one attack', () => {
  const pairCtx = (ship: Unit = BATTLESHIP) => ctx({ units: [ship, CRUISE, CRUISE_2, RADAR] });

  it('offers a host with two ready Cruise Missiles, aimed at two different incoming missiles', () => {
    const views = incomingView([strike(), strike({ id: 51, impact_interval: '15' })], pairCtx(), 60_000);
    const [pair] = interceptPairs(views);
    expect(pair).toEqual({
      hostKey: 'unit:1',
      hostLabel: 'Battleship #1',
      missiles: [
        { missileId: 2, label: 'Cruise Missile #2', targets: [{ strikeId: 50, label: '1. Cruise Missile from Nation B' }, { strikeId: 51, label: '2. Cruise Missile from Nation B' }] },
        { missileId: 7, label: 'Cruise Missile #7', targets: [{ strikeId: 50, label: '1. Cruise Missile from Nation B' }, { strikeId: 51, label: '2. Cruise Missile from Nation B' }] },
      ],
      defaults: [50, 51],
    });
    expect(interceptPairCall([{ missileId: 2, strikeId: 50 }, { missileId: 7, strikeId: 51 }])).toEqual({
      fn: 'intercept_missiles',
      args: { p_shots: [{ interceptor_id: 2, strike_id: 50 }, { interceptor_id: 7, strike_id: 51 }] },
    });
  });

  it('REGRESSION (review, 2026-12-16): with one incoming missile there is no pair — both at one is a 2-for-1, not "a 1 to 1 trade"', () => {
    expect(interceptPairs(incomingView([strike()], pairCtx(), 60_000))).toEqual([]);
    expect(PAIR_SAME_TARGET).toBe('Pick two different incoming missiles: one of yours stops one of theirs.');
  });

  it('a missile one of yours already chases is no target for a pair either', () => {
    const chased = strike({ id: 52, nation_id: ME, kind: 'intercept', target_strike_id: 50, meet_interval: '13', meet_x: 0, meet_z: -37.5 });
    // Two incoming, one already chased: only one left to aim at — no pair.
    expect(interceptPairs(incomingView([strike(), strike({ id: 51, impact_interval: '15' }), chased], pairCtx(), 60_000))).toEqual([]);
  });

  it('prefers two different targets even when the first missile reaches only one', () => {
    const view = (strikeId: number, number: number, reach: number[]): IncomingView => ({
      strikeId, number, heading: 'Cruise Missile from Nation B', target: '', intervalsLeft: 1, landsIn: '1:00', cellsToGo: 6,
      interceptable: true, note: null, none: null,
      interceptors: reach.map((missileId) => ({
        missileId, label: `Cruise Missile #${missileId} on Battleship #1`, missileLabel: `Cruise Missile #${missileId}`,
        hostKey: 'unit:1', hostLabel: 'Battleship #1', detail: '', canFire: true,
        call: { fn: 'intercept_missile', args: { p_interceptor_id: missileId, p_strike_id: strikeId } },
      })),
    });
    // Missile 2 reaches both; missile 7 only the first: 2 takes the second so both are stopped.
    const [pair] = interceptPairs([view(50, 1, [2, 7]), view(51, 2, [2])]);
    expect(pair.defaults).toEqual([51, 50]);
  });

  it('offers no pair when the host has used its attack, carries one missile, or only one can fire', () => {
    const tired = { ...BATTLESHIP, attacks_remaining: 0 };
    expect(interceptPairs(incomingView([strike()], pairCtx(tired), 60_000))).toEqual([]);
    expect(interceptPairs(incomingView([strike()], ctx({ units: [BATTLESHIP, CRUISE, RADAR] }), 60_000))).toEqual([]);
    expect(interceptPairs(incomingView([strike({ missile_type: 'ICBM' })], pairCtx(), 60_000))).toEqual([]);
  });
});

describe('missilesToDraw — rule 12', () => {
  it('draws every nation’s missile in the air, until it lands or is met', () => {
    const flying = strike();
    const landed = strike({ id: 52, status: 'landed' });
    const due = strike({ id: 53, impact_interval: '11' });
    const met = strike({ id: 54 });
    const meeting = strike({ id: 55, kind: 'intercept', target_strike_id: 54, meet_interval: '10.5', meet_x: 0, meet_z: 0 });
    const chasing = strike({ id: 56, kind: 'intercept', target_strike_id: 50, meet_interval: '12', meet_x: 0, meet_z: 0 });
    expect(missilesToDraw([flying, landed, due, met, meeting, chasing], NOW).map((s) => s.id)).toEqual([50, 56]);
  });
});

// ── Small pieces ─────────────────────────────────────────────────────────────

describe('small pieces', () => {
  it('clockText counts minutes past the hour', () => {
    expect(clockText(0)).toBe('0:00');
    expect(clockText(7_000)).toBe('0:07');
    expect(clockText(3_750_000)).toBe('62:30');
  });

  it('pieceLabel names yours by number and a rival’s by nation', () => {
    const c = ctx();
    expect(pieceLabel(rowFor(c, 'unit', 4), c)).toBe('Tank #4');
    expect(pieceLabel(rowFor(c, 'facility', 10), c)).toBe('Launcher #10');
    expect(pieceLabel(RIVAL_TANK, c)).toBe('Tank (Nation B)');
  });

  it('drawnPiece puts a structure on its cell', () => {
    const c = ctx();
    expect(drawnPiece(RIVAL_FACTORY, c)?.cell).toEqual({ planetId: P, q: -4, r: 1 });
  });

  it('combatGlow glows the ground candidates only; the air and open space have no tile to glow (R3-6)', () => {
    const glow = combatGlow([
      { planetId: P, q: 1, r: 0 },
      { planetId: P, q: 2, r: 0, level: 'air' },
      { planetId: null, q: 0, r: 0 },
    ]);
    expect(glow.get(P)).toEqual({ cells: [{ q: 1, r: 0 }], selected: null });
    expect(glow.size).toBe(1);
  });

  it('targetMark is the chosen cell at the level aimed at; open space is the air', () => {
    expect(targetMark(null)).toBeNull();
    expect(targetMark({ planetId: P, q: 2, r: 0 })).toEqual({ planetId: P, q: 2, r: 0, level: 'ground' });
    expect(targetMark({ planetId: P, q: 2, r: 0, level: 'air' })).toEqual({ planetId: P, q: 2, r: 0, level: 'air' });
    expect(targetMark({ planetId: null, q: 1, r: 1, level: 'ground' })).toEqual({ planetId: null, q: 1, r: 1, level: 'air' });
  });
});

// R3-5 (founder, 2026-12-16): "If a building or mountain is in the way, a ground gun attack can't go
// through it and should be blocked with a reason why." Flyers: "One air level for now" — line of
// sight does not apply to shots by or at flyers. The board hands the view a `lineOfSight` lookup
// (its own maps and buildings, or the server's answer on the Military screen).
describe('attackView — line of sight (R3-5)', () => {
  const TARGET = { planetId: P, q: 1, r: 0 };
  const BLOCK = 'Blocked: a Steel Mill stands in the way.';
  const withLos = (c: CombatContext, answer: string | null, calls: unknown[][] = []): CombatContext => ({
    ...c,
    unitTypes: [...c.unitTypes, type('Bomber', { class: 'Bomber', damage: 10, speed: 6, attack_range: 6, domain: 'air' })],
    lineOfSight: (...args) => {
      calls.push(args);
      return answer;
    },
  });

  it('a blocked ground shot with nothing flying there is refused with the reason, and offers no attack', () => {
    const calls: unknown[][] = [];
    const v = attackView(4, TARGET, withLos(ctx({ rivals: [rival('unit', 20, 'Tank', P, 1, 0)] }), BLOCK, calls));
    expect(v.verdict).toEqual({ ok: false, text: BLOCK });
    expect(v.call).toBeNull();
    expect(calls).toEqual([[P, expect.objectContaining({ q: -2, r: 0 }), TARGET]]);
  });

  it('a blocked ground shot is refused even with a LANDED flyer there — it is on the ground (R3-6)', () => {
    const v = attackView(
      4,
      TARGET,
      withLos(ctx({ rivals: [rival('unit', 20, 'Tank', P, 1, 0), rival('unit', 22, 'Bomber', P, 1, 0)] }), BLOCK),
    );
    expect(v.verdict).toEqual({ ok: false, text: BLOCK });
    expect(v.call).toBeNull();
  });

  it('a shot at the AIR above the cell is never checked for line of sight (R3-6)', () => {
    const calls: unknown[][] = [];
    const hovering = rival('unit', 22, 'Bomber', P, 1, 0, { route: [{ p: P, q: 1, r: 0, a: true }, { p: P, q: 2, r: 0 }] } as Partial<BoardPieceRow>);
    const c = withLos(ctx({ rivals: [rival('unit', 20, 'Tank', P, 1, 0), hovering] }), BLOCK, calls);
    // The Tank's reach is 3 and the cell is 3 away: the air costs it one more, so it must come closer.
    const v = attackView(4, { ...TARGET, level: 'air' }, { ...c, unitTypes: c.unitTypes.map((t) => (t.unit_type === 'Tank' ? { ...t, attack_range: 4 } : t)) });
    expect(calls).toEqual([]);
    expect(v.verdict).toEqual({ ok: true, text: 'In range: 3 cells away + 1 for the air, reach 4.' });
    expect(v.target?.hits).toBe('Hits Bomber (Nation B) for 15 damage.');
    expect(v.call?.args).toMatchObject({ p_level: 'air', p_require_target: false });
  });

  it('a blocked line refuses an EMPTY cell too (nothing to hit), instead of the empty-cell warning', () => {
    const v = attackView(4, TARGET, withLos(ctx({ rivals: [] }), BLOCK));
    expect(v.verdict).toEqual({ ok: false, text: BLOCK });
    expect(v.warning).toBeNull();
  });

  it('a clear line changes nothing', () => {
    const v = attackView(4, TARGET, withLos(ctx({ rivals: [rival('unit', 20, 'Tank', P, 1, 0)] }), null));
    expect(v.verdict).toEqual({ ok: true, text: 'In range: 3 cells away, reach 3.' });
  });

  it('is never asked for a flyer’s shot, across frames, or out of range', () => {
    const calls: unknown[][] = [];
    const flying = withLos(ctx({ rivals: [rival('unit', 20, 'Tank', P, 1, 0)] }), BLOCK, calls);
    const asFlyer = { ...flying, unitTypes: flying.unitTypes.map((t) => (t.unit_type === 'Tank' ? { ...t, domain: 'air' } : t)) };
    expect(attackView(4, TARGET, asFlyer).call).not.toBeNull();
    attackView(4, { planetId: 'p0', q: 0, r: 0 }, flying);
    attackView(4, { planetId: P, q: 2, r: 0 }, flying);
    expect(calls).toEqual([]);
  });
});

// R3-6 / R3-7 (founder, 2026-12-16): two levels, the ground and the air. "it really shouldnt be on
// the player to pick ground or air, that should be able to be determined by their click" — the
// views take the level with the target; these hold what each level hits and costs.
describe('levels — the ground and the air above a cell (R3-6, R3-7)', () => {
  const BOMBER = type('Bomber', { class: 'Bomber', damage: 10, speed: 6, attack_range: 6, domain: 'air' });
  /** Nation B's Bomber held mid-air over (1,0), and its Tank on the ground of the same cell. */
  const HOVERING = rival('unit', 22, 'Bomber', P, 1, 0, { route: [{ p: P, q: 1, r: 0, a: true }, { p: P, q: 2, r: 0 }] } as Partial<BoardPieceRow>);
  const LANDED = rival('unit', 23, 'Bomber', P, 1, 0);
  const GROUND_TANK = rival('unit', 20, 'Tank', P, 1, 0);
  const sky = (rivals: BoardPieceRow[]): CombatContext => {
    const c = ctx({ rivals });
    return { ...c, unitTypes: [...c.unitTypes, BOMBER] };
  };

  it('a flyer held in the air is drawn at the air level; a landed one and a ground unit at the ground', () => {
    const c = sky([HOVERING, LANDED, GROUND_TANK]);
    expect(drawnPiece(HOVERING, c)?.level).toBe('air');
    expect(drawnPiece(LANDED, c)?.level).toBe('ground');
    expect(drawnPiece(GROUND_TANK, c)?.level).toBe('ground');
    expect(drawnPiece(RIVAL_FACTORY, c)?.level).toBe('ground');
  });

  it('lists the ground and the air of one cell as two targets, said in words without coordinates', () => {
    const v = attackView(4, null, sky([HOVERING, GROUND_TANK]));
    const labels = v.candidates.map((x) => x.label);
    expect(labels).toContain('Bomber (Nation B) in the air over Magister — 3 cells away');
    expect(labels).toContain('Tank (Nation B) on Magister — 3 cells away, in range');
    expect(new Set(v.candidates.map((x) => x.key)).size).toBe(v.candidates.length);
  });

  it('an attack at the ground hits only the ground; at the air only the air (never both)', () => {
    const c = sky([HOVERING, LANDED, GROUND_TANK]);
    const ground = attackView(4, { planetId: P, q: 1, r: 0 }, c);
    // The LANDED Bomber is on the ground; the hovering one is not.
    expect(ground.target?.where).toBe('a cell on Magister — Tank (Nation B), Bomber (Nation B)');
    expect(ground.target?.hits).toBe('Hits Tank (Nation B) and Bomber (Nation B) for 15 damage each.');
    const wide = { ...c, unitTypes: c.unitTypes.map((t) => (t.unit_type === 'Tank' ? { ...t, attack_range: 4 } : t)) };
    const air = attackView(4, { planetId: P, q: 1, r: 0, level: 'air' }, wide);
    expect(air.target?.where).toBe('the air above a cell on Magister — Bomber (Nation B)');
    expect(air.target?.hits).toBe('Hits Bomber (Nation B) for 15 damage.');
    expect(air.call?.args).toMatchObject({ p_level: 'air' });
  });

  it('from the ground into the air costs one more cell of reach, and the refusal says so', () => {
    const v = attackView(4, { planetId: P, q: 1, r: 0, level: 'air' }, sky([HOVERING]));
    expect(v.verdict).toEqual({
      ok: false,
      text: 'Out of range: 3 cells away, reach 3; aiming at the air costs 1 more. Move 1 cell closer.',
    });
    expect(v.call).toBeNull();
  });

  it('from the air nothing more is charged, to the ground or the air', () => {
    const c = sky([HOVERING, GROUND_TANK]);
    // My Tank, made a hovering flyer for this: reach 3, three cells from (1,0).
    const me = c.boardRows.map((b) =>
      b.kind === 'unit' && b.id === 4 ? { ...b, route: [{ p: P, q: -2, r: 0, a: true }, { p: P, q: -1, r: 0 }] } : b,
    );
    const flyer: CombatContext = {
      ...c,
      boardRows: me as BoardPieceRow[],
      unitTypes: c.unitTypes.map((t) => (t.unit_type === 'Tank' ? { ...t, domain: 'air' } : t)),
    };
    expect(attackView(4, { planetId: P, q: 1, r: 0, level: 'air' }, flyer).verdict).toEqual({ ok: true, text: 'In range: 3 cells away, reach 3.' });
    expect(attackView(4, { planetId: P, q: 1, r: 0 }, flyer).verdict).toEqual({ ok: true, text: 'In range: 3 cells away, reach 3.' });
  });

  it('an empty air, or air holding only your own, is worded for the air', () => {
    expect(attackView(4, { planetId: P, q: 1, r: 0, level: 'air' }, sky([GROUND_TANK])).warning).toBe(NOTHING_FLYING);
    const mine = sky([]);
    const own = { ...HOVERING, nation: ME };
    expect(attackView(4, { planetId: P, q: 1, r: 0, level: 'air' }, { ...mine, boardRows: [...mine.boardRows, own] }).verdict).toEqual({
      ok: false,
      text: ONLY_OWN_AIR,
    });
  });

  it('a missile strikes the level clicked and is never charged for the air (R3-7)', () => {
    const c = sky([HOVERING, GROUND_TANK]);
    const ground = launchView(2, { planetId: P, q: 1, r: 0 }, c);
    const air = launchView(2, { planetId: P, q: 1, r: 0, level: 'air' }, c);
    expect(air.verdict?.text.replace(/ It lands in .*/, '')).toBe(ground.verdict?.text.replace(/ It lands in .*/, ''));
    expect(air.call).toEqual({ fn: 'launch_missiles', args: { p_shots: [{ missile_id: 2, planet_id: P, q: 1, r: 0, level: 'air' }] } });
    expect(air.target?.where).toBe('the air above a cell on Magister — Bomber (Nation B)');
    expect(air.target?.hits).toBe('25 damage to every piece in the air there when it lands.');
    expect(ground.target?.where).toBe('a cell on Magister — Tank (Nation B)');
  });

  it('launchSuggestions aim at the level each piece is at', () => {
    const list = launchSuggestions(2, sky([HOVERING]));
    const bomber = list.find((s) => s.key === 'unit:22');
    expect(bomber?.spot).toEqual({ planetId: P, q: 1, r: 0, level: 'air' });
    expect(bomber?.label).toMatch(/^Bomber \(Nation B\) in the air over Magister — /);
  });

  it('an incoming strike at the air says so, and names only what is flying there', () => {
    // My Battleship stands on (0,0): an air strike there names nothing, it is on the ground.
    const [v] = incomingView([strike({ level: 'air' })], ctx(), 60_000);
    expect(v.target).toBe('Aimed at the air above a cell on Magister, empty right now');
  });
});
