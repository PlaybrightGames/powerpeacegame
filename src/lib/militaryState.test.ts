import { describe, it, expect } from 'vitest';
import {
  attachRefusal,
  canAttachLocally,
  cellsToMove,
  closestFreeCells,
  compatRule,
  detachCells,
  frameDistance,
  isMilitaryClass,
  isParked,
  isRiderType,
  isStored,
  occupiedCellsOn,
  ridersOn,
  riderTypes,
  sameLinkFrom,
  serverClosestFreeRing,
  unitState,
  UNIT_STATE_LABEL,
  type AttachContext,
  type AttachHost,
  type AttachRider,
  type UnitState,
} from './militaryState';
import { hexesInRange, type Axial } from './hex';
import { hexRadiusCells } from './planetPresets';

/** The planet's outermost ring (15 at the 1.125 cell; the server's board_planet_ring()). */
const EDGE = hexRadiusCells();
import type { HostingCompat } from '../types';

// The live hosting_compat table (prod, 2026-12-15), so the gates are tested against the real rules.
const COMPAT: HostingCompat[] = [
  { rider_type: 'Defense Radar', host_type: 'Military Base', relationship: 'attachment', max_count: 1, exclusive_group: null },
  { rider_type: 'Defense Radar', host_type: 'Missile Satellite', relationship: 'attachment', max_count: 1, exclusive_group: null },
  { rider_type: 'Defense Radar', host_type: 'Convoy', relationship: 'attachment', max_count: 1, exclusive_group: null },
  { rider_type: 'Cruise Missile', host_type: 'Launcher', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
  { rider_type: 'ICBM', host_type: 'Launcher', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
  { rider_type: 'Cruise Missile', host_type: 'Battleship', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
  { rider_type: 'ICBM', host_type: 'Battleship', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
  { rider_type: 'Cruise Missile', host_type: 'Missile Satellite', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
  { rider_type: 'ICBM', host_type: 'Missile Satellite', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
  { rider_type: 'Cruise Missile', host_type: 'Bomber', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
  { rider_type: 'ICBM', host_type: 'Bomber', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
  { rider_type: 'Cruise Missile', host_type: 'Command Ship', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
  { rider_type: 'Cruise Missile', host_type: 'Convoy', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
];

// ── Fixtures ────────────────────────────────────────────────────────────────────────────────────

let nextId = 100;
const unit = (unit_type: string, over: Partial<AttachRider> = {}): AttachRider => ({
  global_id: nextId++,
  unit_type,
  nation_id: 'A',
  planet_id: null,
  q: null,
  r: null,
  inactive_facility: null,
  hosting: null,
  is_active: true,
  arrives_interval: null,
  ...over,
});
const placed = (unit_type: string, q: number, r: number, over: Partial<AttachRider> = {}) =>
  unit(unit_type, { planet_id: 'p1', q, r, ...over });
const stored = (unit_type: string, base: number, active = true, over: Partial<AttachRider> = {}) =>
  unit(unit_type, { inactive_facility: base, is_active: active, ...over });

const facility = (global_id: number, facility_type: string, q: number | null = 0, r: number | null = 0, owner_nation = 'A') =>
  ({ kind: 'facility', facility: { global_id, facility_type, owner_nation, planet_id: q === null ? null : 'p1', q, r } }) as AttachHost;
const hostUnit = (u: AttachRider): AttachHost => ({ kind: 'unit', unit: u });

const ctx = (over: Partial<AttachContext> = {}): AttachContext => ({ nationId: 'A', compat: COMPAT, units: [], ...over });

// ── unitState ───────────────────────────────────────────────────────────────────────────────────

describe('unitState — exactly one state per unit (MILITARY_DESIGN §1)', () => {
  const cases: [string, Parameters<typeof unitState>[0], UnitState][] = [
    ['placed on a planet', { q: 3, inactive_facility: null, hosting: null, is_active: true }, 'placed'],
    ['placed in open space (planet null, cell set)', { q: 0, hosting: null }, 'placed'],
    ['built, never placed', { q: null, inactive_facility: null, hosting: null, is_active: true }, 'roster'],
    ['stored dormant', { q: null, inactive_facility: 2, is_active: false }, 'stored_dormant'],
    ['stored activated', { q: null, inactive_facility: 2, is_active: true }, 'stored_active'],
    ['a rider', { hosting: 'attachment', is_active: true }, 'attached'],
    ['a rider on a dormant host', { hosting: 'attachment', is_active: false }, 'attached'],
    ['cargo', { hosting: 'cargo' }, 'carried'],
  ];
  it.each(cases)('%s', (_name, fields, expected) => {
    expect(unitState(fields)).toBe(expected);
  });

  it('puts a unit that is BOTH stored and positioned in the base (live row #15, rule 12)', () => {
    expect(unitState({ q: -1, inactive_facility: 2, is_active: false })).toBe('stored_dormant');
  });

  it('reads is_active null (before the A1 backfill) as activated', () => {
    expect(unitState({ inactive_facility: 2, is_active: null })).toBe('stored_active');
  });

  it('treats a missing or fractional cell as not placed', () => {
    expect(unitState({})).toBe('roster');
    expect(unitState({ q: 1.5 })).toBe('roster');
  });

  it('labels every state, and knows which are in a base', () => {
    for (const s of Object.keys(UNIT_STATE_LABEL) as UnitState[]) expect(UNIT_STATE_LABEL[s]).toBeTruthy();
    expect(isStored('stored_dormant')).toBe(true);
    expect(isStored('stored_active')).toBe(true);
    expect(isStored('placed')).toBe(false);
    expect(isStored('attached')).toBe(false);
  });
});

describe('isParked', () => {
  it('is parked when no arrival is due — the server\'s `arrives_interval is null`', () => {
    expect(isParked({ arrives_interval: null })).toBe(true);
    expect(isParked({})).toBe(true);
    expect(isParked({ arrives_interval: 12 })).toBe(false);
    // numeric arrives from PostgREST as a string
    expect(isParked({ arrives_interval: '12.5' })).toBe(false);
  });

  it('counts a PAUSED unit as parked: pause_journey keeps the route but clears the intervals', () => {
    const paused = { route: [{ p: 'p1', q: 1, r: 0 }], departed_interval: null, arrives_interval: null };
    expect(isParked(paused)).toBe(true);
  });

  // REGRESSION (review of Phase A): a unit that STOPPED SHORT keeps its route and both intervals,
  // arrives_interval already passed, and stands where advance_journeys stopped it. The server now
  // treats it as standing (20261215205000); the client must too, given the game time.
  it('counts a unit whose arrival time has passed as parked — it arrived, or stopped short', () => {
    const stoppedShort = { route: [{ p: 'p1', q: 0, r: 0 }, { p: 'p1', q: 1, r: 0 }], departed_interval: 1, arrives_interval: 5 };
    expect(isParked(stoppedShort, 10)).toBe(true);
    expect(isParked({ arrives_interval: '5' }, 10)).toBe(true);
    expect(isParked({ arrives_interval: 10 }, 10)).toBe(true);
  });

  it('still counts a unit whose arrival time is ahead as on its way', () => {
    expect(isParked({ arrives_interval: 12 }, 10)).toBe(false);
    expect(isParked({ arrives_interval: '10.5' }, 10)).toBe(false);
  });

  it('without the game time, counts only a unit with no arrival time (the cautious answer)', () => {
    expect(isParked({ arrives_interval: 5 })).toBe(false);
    expect(isParked({ arrives_interval: 5 }, null)).toBe(false);
    expect(isParked({ arrives_interval: 'soon' }, 10)).toBe(false);
  });
});

describe('isMilitaryClass (default D8)', () => {
  it('is every class except Trade and Labor', () => {
    expect(isMilitaryClass({ class: 'Army' })).toBe(true);
    expect(isMilitaryClass({ class: 'Projectile' })).toBe(true);
    expect(isMilitaryClass({ class: 'Space Force' })).toBe(true);
    expect(isMilitaryClass({ class: 'Trade' })).toBe(false);
    expect(isMilitaryClass({ class: 'Labor' })).toBe(false);
  });

  it('is not military when the class is missing — as the server reads NULL', () => {
    expect(isMilitaryClass({ class: null })).toBe(false);
    expect(isMilitaryClass({ class: '' })).toBe(false);
    expect(isMilitaryClass(undefined)).toBe(false);
  });
});

// ── Distance and range ──────────────────────────────────────────────────────────────────────────

describe('frameDistance', () => {
  it('is the hex distance within one planet', () => {
    expect(frameDistance({ planet_id: 'p1', q: 0, r: 0 }, { planet_id: 'p1', q: 2, r: -1 })).toBe(2);
    expect(frameDistance({ planet_id: 'p1', q: 1, r: 1 }, { planet_id: 'p1', q: 1, r: 1 })).toBe(0);
  });

  it('works in open space, where both planets are null', () => {
    expect(frameDistance({ planet_id: null, q: 0, r: 0 }, { planet_id: null, q: 1, r: 0 })).toBe(1);
  });

  it('is Infinity across frames, or when either piece has no cell', () => {
    expect(frameDistance({ planet_id: 'p1', q: 0, r: 0 }, { planet_id: 'p2', q: 0, r: 0 })).toBe(Infinity);
    expect(frameDistance({ planet_id: 'p1', q: 0, r: 0 }, { planet_id: null, q: 0, r: 0 })).toBe(Infinity);
    expect(frameDistance({ planet_id: 'p1', q: null, r: null }, { planet_id: 'p1', q: 0, r: 0 })).toBe(Infinity);
  });
});

describe('cellsToMove (rules 8, 9, 11)', () => {
  it('is 0 when the target is already within range', () => {
    expect(cellsToMove(3, 3)).toBe(0);
    expect(cellsToMove(1, 24)).toBe(0);
    expect(cellsToMove(0, 0)).toBe(0);
  });

  it('is how many cells short the piece is', () => {
    expect(cellsToMove(10, 3)).toBe(7);
    expect(cellsToMove(37, 36)).toBe(1);
  });

  it('treats a missing or negative range as 0', () => {
    expect(cellsToMove(4, null)).toBe(4);
    expect(cellsToMove(4, undefined)).toBe(4);
    expect(cellsToMove(4, -2)).toBe(4);
  });

  it('is Infinity for a target that cannot be reached by moving', () => {
    expect(cellsToMove(Infinity, 3)).toBe(Infinity);
    expect(cellsToMove(Number.NaN, 3)).toBe(Infinity);
  });
});

// ── hosting_compat ──────────────────────────────────────────────────────────────────────────────

describe('rider types from hosting_compat', () => {
  it('a rider type is a rider_type of an attachment row', () => {
    expect([...riderTypes(COMPAT)].sort()).toEqual(['Cruise Missile', 'Defense Radar', 'ICBM']);
    expect(isRiderType(COMPAT, 'ICBM')).toBe(true);
    expect(isRiderType(COMPAT, 'Defense Radar')).toBe(true);
    expect(isRiderType(COMPAT, 'Tank')).toBe(false);
    expect(isRiderType(COMPAT, null)).toBe(false);
  });

  it('a cargo row does not make a type a rider', () => {
    const cargoOnly: HostingCompat[] = [
      { rider_type: 'Tank', host_type: 'Transport', relationship: 'cargo', max_count: 4, exclusive_group: null },
    ];
    expect(isRiderType(cargoOnly, 'Tank')).toBe(false);
    expect(riderTypes(cargoOnly).size).toBe(0);
  });

  it('finds the pairing rule, or null', () => {
    expect(compatRule(COMPAT, 'Battleship', 'Cruise Missile')?.max_count).toBe(2);
    expect(compatRule(COMPAT, 'Convoy', 'ICBM')).toBeNull();
    expect(compatRule(COMPAT, null, 'ICBM')).toBeNull();
  });
});

describe('ridersOn', () => {
  const units = [
    { global_id: 1, unit_type: 'Cruise Missile', hosting: 'attachment' as const, host_unit: 9, host_facility: null },
    { global_id: 2, unit_type: 'Cruise Missile', hosting: 'attachment' as const, host_unit: 9, host_facility: null },
    { global_id: 3, unit_type: 'Defense Radar', hosting: 'attachment' as const, host_unit: 9, host_facility: null },
    { global_id: 4, unit_type: 'ICBM', hosting: 'cargo' as const, host_unit: 9, host_facility: null },
    { global_id: 5, unit_type: 'Defense Radar', hosting: 'attachment' as const, host_unit: null, host_facility: 9 },
  ];

  it('groups a host’s attachments by type, ordered by type — cargo is not an attachment', () => {
    expect(ridersOn(units, { kind: 'unit', id: 9 })).toEqual([
      { type: 'Cruise Missile', count: 2 },
      { type: 'Defense Radar', count: 1 },
    ]);
  });

  it('tells a unit host from a facility host with the same id', () => {
    expect(ridersOn(units, { kind: 'facility', id: 9 })).toEqual([{ type: 'Defense Radar', count: 1 }]);
  });

  it('can leave the rider being checked out of the count', () => {
    expect(ridersOn(units, { kind: 'unit', id: 9 }, 1)).toEqual([
      { type: 'Cruise Missile', count: 1 },
      { type: 'Defense Radar', count: 1 },
    ]);
  });
});

describe('attachRefusal — mirrors the check_unit_hosting trigger', () => {
  it('allows a pairing with room to spare', () => {
    expect(attachRefusal(COMPAT, 'Battleship', 'Cruise Missile', [])).toBeNull();
    expect(attachRefusal(COMPAT, 'Battleship', 'Cruise Missile', [{ type: 'Cruise Missile', count: 1 }])).toBeNull();
  });

  it('refuses a pairing hosting_compat does not list', () => {
    expect(attachRefusal(COMPAT, 'Convoy', 'ICBM', [])).toBe('A ICBM cannot be attached to a Convoy.');
    expect(attachRefusal(COMPAT, 'Tank', 'Defense Radar', [])).toMatch(/cannot be attached to a Tank/);
  });

  it('refuses one more than max_count', () => {
    expect(attachRefusal(COMPAT, 'Battleship', 'Cruise Missile', [{ type: 'Cruise Missile', count: 2 }])).toBe(
      'A Battleship can carry at most 2 Cruise Missile.',
    );
    expect(attachRefusal(COMPAT, 'Military Base', 'Defense Radar', [{ type: 'Defense Radar', count: 1 }])).toMatch(/at most 1/);
  });

  it('refuses mixing two kinds of missile — Cruise Missiles OR an ICBM, never both', () => {
    expect(attachRefusal(COMPAT, 'Battleship', 'ICBM', [{ type: 'Cruise Missile', count: 1 }])).toMatch(/one kind at a time/);
    expect(attachRefusal(COMPAT, 'Launcher', 'Cruise Missile', [{ type: 'ICBM', count: 1 }])).toMatch(/one kind at a time/);
  });

  it('lets a radar ride beside a missile — no shared group', () => {
    expect(attachRefusal(COMPAT, 'Missile Satellite', 'Defense Radar', [{ type: 'ICBM', count: 1 }])).toBeNull();
    expect(attachRefusal(COMPAT, 'Missile Satellite', 'ICBM', [{ type: 'Defense Radar', count: 1 }])).toBeNull();
  });
});

// ── canAttachLocally ────────────────────────────────────────────────────────────────────────────

describe('canAttachLocally — path (a): both activated in the same base', () => {
  it('allows it', () => {
    const r = canAttachLocally(stored('Cruise Missile', 2), hostUnit(stored('Battleship', 2)), ctx());
    expect(r).toEqual({ ok: true, path: 'a' });
  });

  it('refuses when either is dormant, saying which to activate', () => {
    expect(canAttachLocally(stored('Cruise Missile', 2, false), hostUnit(stored('Battleship', 2)), ctx())).toEqual({
      ok: false,
      reason: 'Activate it first.',
    });
    expect(canAttachLocally(stored('Cruise Missile', 2), hostUnit(stored('Battleship', 2, false)), ctx())).toEqual({
      ok: false,
      reason: 'Activate the host first.',
    });
  });

  it('refuses two different bases', () => {
    const r = canAttachLocally(stored('Cruise Missile', 2), hostUnit(stored('Battleship', 3)), ctx());
    expect(r).toEqual({ ok: false, reason: 'Both must be activated in the same base, or placed in touching cells.' });
  });
});

describe('canAttachLocally — path (b): placed in touching cells', () => {
  it('allows touching cells and the same cell (default D4)', () => {
    expect(canAttachLocally(placed('ICBM', 0, 0), hostUnit(placed('Bomber', 1, 0)), ctx())).toEqual({ ok: true, path: 'b' });
    expect(canAttachLocally(placed('Cruise Missile', 2, 2), hostUnit(placed('Battleship', 2, 2)), ctx())).toEqual({ ok: true, path: 'b' });
  });

  it('allows a placed rider onto a placed facility next to it', () => {
    expect(canAttachLocally(placed('Cruise Missile', 1, 0), facility(50, 'Launcher', 0, 0), ctx())).toEqual({ ok: true, path: 'b' });
  });

  it('allows it in open space, where both planets are null', () => {
    const rider = unit('Cruise Missile', { planet_id: null, q: 5, r: 5 });
    const host = unit('Missile Satellite', { planet_id: null, q: 5, r: 6 });
    expect(canAttachLocally(rider, hostUnit(host), ctx())).toEqual({ ok: true, path: 'b' });
  });

  it('says how far apart they are when they do not touch', () => {
    const r = canAttachLocally(placed('Cruise Missile', 0, 0), hostUnit(placed('Battleship', 3, 0)), ctx());
    expect(r).toEqual({ ok: false, reason: 'Move them into touching cells first — they are 3 cells apart.' });
  });

  it('refuses different planets', () => {
    const r = canAttachLocally(placed('Cruise Missile', 0, 0), hostUnit(placed('Battleship', 0, 1, { planet_id: 'p2' })), ctx());
    expect(r).toEqual({ ok: false, reason: 'They must be on the same planet (or both in open space) to attach.' });
  });

  it('refuses a placed rider next to a host that is in a base', () => {
    const r = canAttachLocally(placed('Cruise Missile', 0, 0), hostUnit(stored('Battleship', 2)), ctx());
    expect(r).toEqual({ ok: false, reason: 'The host must be on the board, in a cell touching it.' });
  });

  it('waits for either piece to stop moving', () => {
    const moving = { arrives_interval: 12 } as Partial<AttachRider>;
    expect(canAttachLocally(placed('Cruise Missile', 0, 0, moving), hostUnit(placed('Battleship', 1, 0)), ctx())).toEqual({
      ok: false,
      reason: 'Wait until it stops moving.',
    });
    expect(canAttachLocally(placed('Cruise Missile', 0, 0), hostUnit(placed('Battleship', 1, 0, moving)), ctx())).toEqual({
      ok: false,
      reason: 'Wait until the host stops moving.',
    });
  });

  it('allows a host or rider that STOPPED SHORT, given the game time — attach_rider accepts it', () => {
    const stoppedShort = { arrives_interval: 5 } as Partial<AttachRider>;
    expect(canAttachLocally(placed('Cruise Missile', 0, 0, stoppedShort), hostUnit(placed('Battleship', 1, 0, stoppedShort)), ctx({ nowInterval: 10 }))).toEqual({
      ok: true,
      path: 'b',
    });
    // Without the game time it cannot tell, and waits.
    expect(canAttachLocally(placed('Cruise Missile', 0, 0), hostUnit(placed('Battleship', 1, 0, stoppedShort)), ctx()).ok).toBe(false);
  });

  it('allows a PAUSED host — it keeps its route but stands on its cell, as attach_rider accepts', () => {
    const paused = { arrives_interval: null } as Partial<AttachRider>;
    expect(canAttachLocally(placed('Cruise Missile', 0, 0), hostUnit(placed('Battleship', 1, 0, paused)), ctx())).toEqual({
      ok: true,
      path: 'b',
    });
  });
});

describe('canAttachLocally — path (d): a missile in a base onto a LINKED Launcher', () => {
  const linked = sameLinkFrom([{ members: [{ kind: 'facility', pieceId: 2 }, { kind: 'facility', pieceId: 50 }] }]);

  it('allows a Cruise Missile and an ICBM (default D3)', () => {
    expect(canAttachLocally(stored('Cruise Missile', 2), facility(50, 'Launcher', 9, 9), ctx({ sameLink: linked }))).toEqual({ ok: true, path: 'd' });
    expect(canAttachLocally(stored('ICBM', 2), facility(50, 'Launcher', 9, 9), ctx({ sameLink: linked }))).toEqual({ ok: true, path: 'd' });
  });

  it('refuses a Launcher that is not linked to the base — or when no links are known', () => {
    const notLinked = sameLinkFrom([{ members: [{ kind: 'facility', pieceId: 3 }, { kind: 'facility', pieceId: 50 }] }]);
    const reason = 'That Launcher is not linked to the base it is stored in.';
    expect(canAttachLocally(stored('Cruise Missile', 2), facility(50, 'Launcher', 9, 9), ctx({ sameLink: notLinked }))).toEqual({ ok: false, reason });
    expect(canAttachLocally(stored('Cruise Missile', 2), facility(50, 'Launcher', 9, 9), ctx())).toEqual({ ok: false, reason });
  });

  it('refuses a dormant missile', () => {
    expect(canAttachLocally(stored('ICBM', 2, false), facility(50, 'Launcher', 9, 9), ctx({ sameLink: linked }))).toEqual({
      ok: false,
      reason: 'Activate it first.',
    });
  });

  it('refuses a Launcher that is not on the board', () => {
    const r = canAttachLocally(stored('ICBM', 2), facility(50, 'Launcher', null, null), ctx({ sameLink: linked }));
    expect(r).toEqual({ ok: false, reason: 'That Launcher is not on the board.' });
  });
});

describe('canAttachLocally — path (e): a radar onto the base it is stored in', () => {
  it('allows it', () => {
    expect(canAttachLocally(stored('Defense Radar', 2), facility(2, 'Military Base'), ctx())).toEqual({ ok: true, path: 'e' });
  });

  it('refuses another base, and a dormant radar', () => {
    expect(canAttachLocally(stored('Defense Radar', 2), facility(3, 'Military Base', 7, 7), ctx()).ok).toBe(false);
    expect(canAttachLocally(stored('Defense Radar', 2, false), facility(2, 'Military Base'), ctx())).toEqual({
      ok: false,
      reason: 'Activate it first.',
    });
  });

  it('refuses a second radar on a base that already has one', () => {
    const existing = { global_id: 1, unit_type: 'Defense Radar', hosting: 'attachment' as const, host_unit: null, host_facility: 2 };
    const r = canAttachLocally(stored('Defense Radar', 2), facility(2, 'Military Base'), ctx({ units: [existing] }));
    expect(r).toEqual({ ok: false, reason: 'A Military Base can carry at most 1 Defense Radar.' });
  });
});

describe('canAttachLocally — what is never allowed', () => {
  it('refuses a piece that is not a rider type', () => {
    expect(canAttachLocally(placed('Tank', 0, 0), hostUnit(placed('Battleship', 1, 0)), ctx())).toEqual({
      ok: false,
      reason: 'A Tank does not attach to other pieces.',
    });
  });

  it('refuses another nation’s piece on either end, and a viewer with no nation', () => {
    const reason = 'You can only attach your own pieces to each other.';
    expect(canAttachLocally(placed('ICBM', 0, 0, { nation_id: 'B' }), hostUnit(placed('Battleship', 1, 0)), ctx())).toEqual({ ok: false, reason });
    expect(canAttachLocally(placed('ICBM', 0, 0), hostUnit(placed('Battleship', 1, 0, { nation_id: 'B' })), ctx())).toEqual({ ok: false, reason });
    expect(canAttachLocally(placed('ICBM', 0, 0), facility(50, 'Launcher', 1, 0, 'B'), ctx())).toEqual({ ok: false, reason });
    expect(canAttachLocally(placed('ICBM', 0, 0), hostUnit(placed('Battleship', 1, 0)), ctx({ nationId: null }))).toEqual({ ok: false, reason });
  });

  it('refuses a rider that is already attached or aboard a carrier', () => {
    expect(canAttachLocally(unit('ICBM', { hosting: 'attachment' }), hostUnit(placed('Battleship', 1, 0)), ctx()).ok).toBe(false);
    expect(canAttachLocally(unit('ICBM', { hosting: 'cargo' }), hostUnit(placed('Battleship', 1, 0)), ctx())).toEqual({
      ok: false,
      reason: 'It is aboard a carrier — attach it from the carrier when it arrives.',
    });
  });

  it('refuses a host that is itself hosted', () => {
    const r = canAttachLocally(placed('ICBM', 0, 0), hostUnit(unit('Battleship', { hosting: 'cargo' })), ctx());
    expect(r).toEqual({ ok: false, reason: 'That host is itself attached to something or aboard a carrier.' });
  });

  it('refuses a pairing the host does not accept, before anything about distance', () => {
    const r = canAttachLocally(placed('ICBM', 0, 0), hostUnit(placed('Convoy', 5, 5)), ctx());
    expect(r).toEqual({ ok: false, reason: 'A ICBM cannot be attached to a Convoy.' });
  });

  it('refuses mixing missile kinds on one host', () => {
    const host = placed('Battleship', 1, 0);
    const aboard = { global_id: 1, unit_type: 'Cruise Missile', hosting: 'attachment' as const, host_unit: host.global_id, host_facility: null };
    const r = canAttachLocally(placed('ICBM', 0, 0), hostUnit(host), ctx({ units: [aboard] }));
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.reason).toMatch(/one kind at a time/);
  });

  it('refuses a roster rider, saying how to get it there', () => {
    expect(canAttachLocally(unit('ICBM'), hostUnit(placed('Battleship', 1, 0)), ctx())).toEqual({
      ok: false,
      reason: 'Place it next to the host, or store and activate both in the same base, first.',
    });
  });

  it('refuses a piece attaching to itself', () => {
    const self = placed('Cruise Missile', 0, 0);
    expect(canAttachLocally(self, hostUnit(self), ctx())).toEqual({ ok: false, reason: 'A piece cannot attach to itself.' });
  });
});

describe('sameLinkFrom — the client mirror of same_link', () => {
  const links = [
    { members: [{ kind: 'facility', pieceId: 1 }, { kind: 'facility', pieceId: 2 }, { kind: 'settlement', pieceId: 3 }] },
    { members: [{ kind: 'facility', pieceId: 4 }] },
  ];
  const same = sameLinkFrom(links);

  it('is true for two facilities in one link, either way round', () => {
    expect(same(1, 2)).toBe(true);
    expect(same(2, 1)).toBe(true);
  });

  it('is false across links, for a settlement member, and for a piece and itself', () => {
    expect(same(1, 4)).toBe(false);
    expect(same(1, 3)).toBe(false);
    expect(same(1, 1)).toBe(false);
  });
});

// ── Cell pickers ────────────────────────────────────────────────────────────────────────────────

describe('occupiedCellsOn', () => {
  it('blocks structures and parked units on that planet only', () => {
    const rows = [
      { kind: 'facility', planet_id: 'p1', q: 0, r: 0 },
      { kind: 'settlement', planet_id: 'p1', q: 1, r: 0 },
      { kind: 'unit', planet_id: 'p1', q: 2, r: 0, arrives_interval: null },
      { kind: 'unit', planet_id: 'p1', q: 3, r: 0 },
      { kind: 'unit', planet_id: 'p2', q: 4, r: 0 },
      { kind: 'unit', planet_id: null, q: 5, r: 0 },
      { kind: 'facility', planet_id: 'p1', q: null, r: null },
    ];
    expect(occupiedCellsOn(rows, 'p1', 10)).toEqual([
      { q: 0, r: 0 },
      { q: 1, r: 0 },
      { q: 2, r: 0 },
      { q: 3, r: 0 },
    ]);
  });

  it('does not block the cell a unit is leaving — it is on its way', () => {
    const rows = [{ kind: 'unit', planet_id: 'p1', q: 2, r: 0, arrives_interval: 12 }];
    expect(occupiedCellsOn(rows, 'p1', 10)).toEqual([]);
  });

  it('blocks the cell of a PAUSED unit, as the server does — it keeps its route but stands there', () => {
    const rows = [{ kind: 'unit', planet_id: 'p1', q: 2, r: 0, route: [{ p: 'p1', q: 3, r: 0 }], arrives_interval: null }];
    expect(occupiedCellsOn(rows, 'p1', 10)).toEqual([{ q: 2, r: 0 }]);
  });

  // REGRESSION (review of Phase A): the cell of a unit that stopped short was offered, and the
  // server would have put a missile on the cell where the unit stands.
  it('blocks the cell of a unit that STOPPED SHORT — its arrival time has passed, it stands there', () => {
    const rows = [{ kind: 'unit', planet_id: 'p1', q: 2, r: 0, route: [{ p: 'p1', q: 1, r: 0 }], arrives_interval: 5 }];
    expect(occupiedCellsOn(rows, 'p1', 10)).toEqual([{ q: 2, r: 0 }]);
  });

  it('without the game time, counts every unit as standing — a cell is hidden, never wrongly offered', () => {
    const rows = [{ kind: 'unit', planet_id: 'p1', q: 2, r: 0, arrives_interval: 12 }];
    expect(occupiedCellsOn(rows, 'p1', null)).toEqual([{ q: 2, r: 0 }]);
  });
});

describe('closestFreeCells (rule 5, default D5)', () => {
  const grid = hexesInRange(4);
  const host: Axial = { q: 0, r: 0 };
  const ring1 = hexesInRange(1).filter((c) => c.q !== 0 || c.r !== 0);
  const sort = (cells: Axial[]) => [...cells].sort((a, b) => a.q - b.q || a.r - b.r);

  it('offers every touching cell when all are free — never the host’s own cell', () => {
    expect(closestFreeCells(host, [host], [], grid)).toEqual(sort(ring1));
  });

  it('leaves out occupied and water cells', () => {
    const result = closestFreeCells(host, [{ q: 1, r: 0 }], [{ q: 0, r: 1 }], grid);
    expect(result).toHaveLength(4);
    expect(result).not.toContainEqual({ q: 1, r: 0 });
    expect(result).not.toContainEqual({ q: 0, r: 1 });
  });

  it('goes to the next ring out only when every touching cell is blocked', () => {
    const result = closestFreeCells(host, ring1.slice(0, 3), ring1.slice(3), grid);
    expect(result).toHaveLength(12);
    for (const c of result) expect(Math.max(Math.abs(c.q), Math.abs(c.r), Math.abs(c.q + c.r))).toBe(2);
  });

  it('offers only cells that exist on the planet', () => {
    const tiny = [host, { q: 1, r: 0 }, { q: 0, r: 2 }];
    expect(closestFreeCells(host, [], [], tiny)).toEqual([{ q: 1, r: 0 }]);
  });

  it('respects a reach limit — an unload must stay within 1 of the carrier', () => {
    expect(closestFreeCells(host, ring1, [], grid, 1)).toEqual([]);
    expect(closestFreeCells(host, [], [], grid, 1)).toHaveLength(6);
  });

  it('is empty when nothing on the planet is free', () => {
    expect(closestFreeCells(host, grid, [], grid)).toEqual([]);
  });

  it('works around a host off the grid centre, and ignores duplicate grid cells', () => {
    const at: Axial = { q: 2, r: -1 };
    const result = closestFreeCells(at, [], [], [...grid, ...grid]);
    expect(result).toHaveLength(6);
  });
});

// REGRESSION (review of Phase A): the detach picker worked out "closest" with terrain and edges the
// server cannot see, so on a ship at sea it offered only a farther ring — and detach_rider refused
// every cell of it ("A closer cell is free"). The ring is now the server's.
describe('serverClosestFreeRing — piece_closest_free_ring (rule 5, default D5)', () => {
  const host: Axial = { q: 0, r: 0 };
  const ring1 = hexesInRange(1).filter((c) => c.q !== 0 || c.r !== 0);
  const ring2 = hexesInRange(2).filter((c) => Math.max(Math.abs(c.q), Math.abs(c.r), Math.abs(c.q + c.r)) === 2);

  it('is 1 while any touching cell is free — the host’s own cell does not count', () => {
    expect(serverClosestFreeRing(host, [])).toBe(1);
    expect(serverClosestFreeRing(host, [host, ...ring1.slice(1)])).toBe(1);
  });

  it('moves out a ring only when every cell of the closer one is blocked, and counts each cell once', () => {
    expect(serverClosestFreeRing(host, [...ring1, ...ring1])).toBe(2);
    expect(serverClosestFreeRing(host, [...ring1, ...ring2])).toBe(3);
  });

  it('works around a host away from the centre', () => {
    const at: Axial = { q: 5, r: -2 };
    const around = ring1.map((c) => ({ q: c.q + at.q, r: c.r + at.r }));
    expect(serverClosestFreeRing(at, around)).toBe(2);
  });

  // REGRESSION (review 2026-12-15, F13): cells past the planet's edge counted as free, so a host on
  // the edge whose touching cells ON the planet were all blocked was told ring 1 — and detach_rider
  // put the rider off the board.
  it('counts only cells of the planet: at the edge, the cells past it are not free', () => {
    const edge: Axial = { q: EDGE, r: 0 }; // (EDGE+1,0), (EDGE+1,-1), (EDGE,1) are past the edge
    expect(serverClosestFreeRing(edge, [{ q: EDGE, r: -1 }, { q: EDGE - 1, r: 0 }, { q: EDGE - 1, r: 1 }])).toBe(2);
    expect(serverClosestFreeRing(edge, [{ q: EDGE, r: -1 }, { q: EDGE - 1, r: 0 }])).toBe(1);
  });

  it('is null when no cell of the planet is free', () => {
    const planet = hexesInRange(2);
    expect(serverClosestFreeRing(host, planet, 2)).toBeNull();
    expect(serverClosestFreeRing(host, planet.filter((c) => !(c.q === -2 && c.r === 1)), 2)).toBe(2); // one cell free, 2 away
  });
});

describe('detachCells — the server’s ring, the cells of it the player can use', () => {
  const host: Axial = { q: 0, r: 0 };
  const grid = hexesInRange(4);
  const ring1 = hexesInRange(1).filter((c) => c.q !== 0 || c.r !== 0);
  const dist = (c: Axial) => Math.max(Math.abs(c.q), Math.abs(c.r), Math.abs(c.q + c.r));

  it('offers the free land of the closest ring', () => {
    const out = detachCells(host, [{ q: 1, r: 0 }], [{ q: 1, r: 0 }], [{ q: 0, r: 1 }], grid);
    expect(out.ring).toBe(1);
    expect(out.cells).toHaveLength(4);
    expect(out.cells).not.toContainEqual({ q: 1, r: 0 });
    expect(out.cells).not.toContainEqual({ q: 0, r: 1 });
  });

  it('follows the server to the next ring when it can see every touching cell is blocked', () => {
    // Three taken, three PAINTED water: the server sees all six, so ring 2 is the closest.
    const out = detachCells(host, ring1, ring1.slice(0, 3), ring1.slice(3), grid);
    expect(out.ring).toBe(2);
    expect(out.cells).toHaveLength(12);
    expect(out.cells.every((c) => dist(c) === 2)).toBe(true);
  });

  it('a ship at sea on an UNPAINTED planet: the server’s ring is all water, so nothing — never ring 2', () => {
    // The server sees only the ship's own cell. Every touching cell is water it cannot see.
    const out = detachCells(host, [host], [host], ring1, grid);
    expect(out.ring).toBe(1);
    expect(out.cells).toEqual([]);
  });

  it('a host at the edge: only cells of the planet count, so the ring moves out past blocked ones (F13)', () => {
    const edgeHost: Axial = { q: EDGE, r: 0 };
    const disc = hexesInRange(EDGE);
    const touching = [{ q: EDGE, r: -1 }, { q: EDGE - 1, r: 0 }, { q: EDGE - 1, r: 1 }];
    const out = detachCells(edgeHost, touching, touching, [], disc);
    expect(out.ring).toBe(2);
    expect(out.cells.length).toBeGreaterThan(0);
    expect(out.cells.every((c) => Math.max(Math.abs(c.q), Math.abs(c.r), Math.abs(c.q + c.r)) <= EDGE)).toBe(true);
  });

  it('no free cell on the planet at all: no ring and nothing to offer', () => {
    const tiny = hexesInRange(1);
    expect(detachCells(host, tiny, tiny, [], tiny, 1)).toEqual({ ring: null, cells: [] });
  });

  it('is ordered by q then r, and ignores duplicate grid cells', () => {
    const out = detachCells(host, [], [], [], [...grid, ...grid]);
    expect(out.cells).toEqual([...ring1].sort((a, b) => a.q - b.q || a.r - b.r));
  });
});
