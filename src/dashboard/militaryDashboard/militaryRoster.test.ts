// Unit tests for the Military / Store screens' shaping of the founder's military rules
// (2026-12-15, MILITARY_DESIGN.md §4 C1). The rules themselves are tested in
// src/lib/militaryState.test.ts; these pin what the screens list and offer.
import { describe, it, expect, vi } from 'vitest';
import type { Facility, HostingCompat, Unit, UnitType } from '../../types';
import {
  actionStatus,
  attachCandidates,
  attachedRiders,
  canGoToBase,
  freeWorkers,
  deliveryBaseOptions,
  groupStoredByBase,
  needsLinks,
  ownBases,
  riderNote,
  riderSummary,
  storageBaseOptions,
  storeBaseChoices,
  storeEach,
  storeMenuLabel,
  nearbyBaseNames,
  unitStatLine,
  storedInBase,
  withoutMarker,
} from './militaryRoster';

function unit(over: Partial<Unit> = {}): Unit {
  return {
    global_id: 1,
    unit_type: 'Tank',
    type_id: 1,
    max_health: 20,
    health: 20,
    nation_id: 'A',
    is_active: true,
    damage: 0,
    speed: 0,
    num_attacks: 0,
    attack_range: 0,
    inactive_settlement: null,
    inactive_facility: null,
    attacks_remaining: 0,
    // `Unit.worked_facility` is typed `number`, but the column is nullable and an unassigned unit
    // really arrives with null — the case freeWorkers depends on.
    worked_facility: null as unknown as number,
    custom_name: null,
    hosting: null,
    host_unit: null,
    host_facility: null,
    planet_id: null,
    q: null,
    r: null,
    layer: null,
    route: null,
    ...over,
  };
}

function facility(over: Partial<Facility> = {}): Facility {
  return {
    global_id: 10,
    type_id: 1,
    facility_type: 'Military Base',
    is_active: true,
    owner_nation: 'A',
    custom_name: null,
    planet_id: 'p1',
    q: 0,
    r: 0,
    layer: 0,
    ...over,
  } as Facility;
}

const compat: HostingCompat[] = [
  { rider_type: 'Cruise Missile', host_type: 'Battleship', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
  { rider_type: 'ICBM', host_type: 'Battleship', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
  { rider_type: 'Cruise Missile', host_type: 'Launcher', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
  { rider_type: 'Defense Radar', host_type: 'Military Base', relationship: 'attachment', max_count: 1, exclusive_group: null },
  { rider_type: 'Defense Radar', host_type: 'Convoy', relationship: 'attachment', max_count: 1, exclusive_group: null },
];

describe('withoutMarker / actionStatus', () => {
  it('drops a bare ALL-CAPS marker and keeps the sentence', () => {
    expect(withoutMarker('SUCCESS: Tank #2 is in Fort Ada.')).toBe('Tank #2 is in Fort Ada.');
    expect(withoutMarker('CRITICAL ERROR: no')).toBe('no');
  });

  it('keeps a colon that is part of the sentence', () => {
    expect(withoutMarker('Note: the base is full')).toBe('Note: the base is full');
    expect(withoutMarker('plain text')).toBe('plain text');
  });

  it('shows a raised exception as the server wrote it', () => {
    expect(actionStatus(null, { message: 'Move next to the base first — it is 3 cells away.' }, 'done')).toEqual({
      tone: 'error',
      message: 'Move next to the base first — it is 3 cells away.',
    });
  });

  it('reads the severity from the payload, and falls back only when the server said nothing', () => {
    expect(actionStatus('SUCCESS: Activated.', null, 'fallback')).toEqual({ tone: 'success', message: 'Activated.' });
    expect(actionStatus('NOTICE: Already active.', null, 'fallback')).toEqual({ tone: 'notice', message: 'Already active.' });
    expect(actionStatus('CRITICAL ERROR: broke', null, 'fallback')).toEqual({ tone: 'error', message: 'broke' });
    expect(actionStatus(null, null, 'It worked.')).toEqual({ tone: 'success', message: 'It worked.' });
  });

  it('never shows an empty error', () => {
    expect(actionStatus(null, { message: '' }, 'x').message.length).toBeGreaterThan(0);
  });
});

describe('Military Base options', () => {
  const facilities = [
    facility({ global_id: 12, type_id: 3, custom_name: 'Fort Ada' }),
    facility({ global_id: 10, type_id: 1 }),
    facility({ global_id: 11, type_id: 2, is_active: false }),
    facility({ global_id: 14, type_id: 4, q: null, r: null, planet_id: null }),
    facility({ global_id: 20, type_id: 1, facility_type: 'Copper Mine' }),
  ];

  it('lists only Military Bases, in type_id order', () => {
    expect(ownBases(facilities).map((f) => f.global_id)).toEqual([10, 11, 12, 14]);
  });

  it('marks bases store_unit refuses: switched off, or not on the board', () => {
    expect(storageBaseOptions(facilities)).toEqual([
      { id: 10, label: 'Military Base #1' },
      { id: 11, label: 'Military Base #2', unavailable: 'inactive' },
      { id: 12, label: 'Fort Ada (Military Base #3)' },
      { id: 14, label: 'Military Base #4', unavailable: 'not on the board' },
    ]);
  });

  it('offers every own base for a new unit, marking one that is not on the board (it stores nothing)', () => {
    expect(deliveryBaseOptions(facilities)).toEqual([
      { id: 10, label: 'Military Base #1' },
      { id: 11, label: 'Military Base #2' },   // switched off is fine for a delivery
      { id: 12, label: 'Fort Ada (Military Base #3)' },
      { id: 14, label: 'Military Base #4', unavailable: 'not on the board' },
    ]);
  });
});

describe('groupStoredByBase', () => {
  const facilities = [facility({ global_id: 10, type_id: 1 }), facility({ global_id: 11, type_id: 2 })];

  it('puts each stored unit under its base', () => {
    const units = [
      unit({ global_id: 3, inactive_facility: 10, is_active: false }),
      unit({ global_id: 2, inactive_facility: 10 }),
      unit({ global_id: 4, planet_id: 'p1', q: 1, r: 1 }),
    ];
    const groups = groupStoredByBase(units, facilities);
    expect(groups.map((g) => g.baseId)).toEqual([10, 11]);
    expect(groups[0].stored.map((u) => u.global_id)).toEqual([2, 3]);
    expect(groups[1].stored).toEqual([]);
  });

  it('lists a base with nothing in it, so the player sees every base', () => {
    expect(groupStoredByBase([], facilities)).toHaveLength(2);
  });

  it('keeps a unit stored in a base the nation no longer has, instead of hiding it', () => {
    const groups = groupStoredByBase([unit({ global_id: 5, inactive_facility: 99 })], facilities);
    const lost = groups.find((g) => g.baseId === 99)!;
    expect(lost.base).toBeNull();
    expect(lost.stored.map((u) => u.global_id)).toEqual([5]);
  });

  it('counts a unit stored AND positioned (live row #15) as in the base', () => {
    const groups = groupStoredByBase([unit({ global_id: 15, inactive_facility: 10, is_active: false, planet_id: 'p1', q: 2, r: 2 })], facilities);
    expect(groups[0].stored.map((u) => u.global_id)).toEqual([15]);
  });

  it('lists a radar attached to the base itself on that base, not as stored', () => {
    const radar = unit({ global_id: 7, unit_type: 'Defense Radar', hosting: 'attachment', host_facility: 10 });
    const groups = groupStoredByBase([radar], facilities);
    expect(groups[0].baseRiders).toEqual([radar]);
    expect(groups[0].stored).toEqual([]);
  });
});

describe('attachedRiders / riderSummary', () => {
  const units = [
    unit({ global_id: 5, unit_type: 'Cruise Missile', hosting: 'attachment', host_unit: 1 }),
    unit({ global_id: 4, unit_type: 'Cruise Missile', hosting: 'attachment', host_unit: 1 }),
    unit({ global_id: 6, unit_type: 'Defense Radar', hosting: 'attachment', host_unit: 1 }),
    unit({ global_id: 7, unit_type: 'Cruise Missile', hosting: 'cargo', host_unit: 1 }),
    unit({ global_id: 8, unit_type: 'Defense Radar', hosting: 'attachment', host_facility: 1 }),
  ];

  it('finds the attachments on a unit host — not its cargo, not a facility with the same id', () => {
    expect(attachedRiders(units, { kind: 'unit', id: 1 }).map((u) => u.global_id)).toEqual([4, 5, 6]);
    expect(attachedRiders(units, { kind: 'facility', id: 1 }).map((u) => u.global_id)).toEqual([8]);
  });

  it('summarises riders by type', () => {
    expect(riderSummary(attachedRiders(units, { kind: 'unit', id: 1 }))).toBe('Cruise Missile ×2, Defense Radar');
    expect(riderSummary([])).toBe('');
  });
});

describe('attachCandidates', () => {
  const base = facility({ global_id: 10, type_id: 1 });
  const launcher = facility({ global_id: 30, type_id: 1, facility_type: 'Launcher', q: 1, r: 0 });
  const missile = unit({ global_id: 1, unit_type: 'Cruise Missile', inactive_facility: 10 });
  const ctx = (units: Unit[], extra: Partial<Parameters<typeof attachCandidates>[1]> = {}) => ({
    nationId: 'A',
    compat,
    units,
    facilities: [base, launcher],
    ...extra,
  });

  it('offers a host in the same base (path a)', () => {
    const ship = unit({ global_id: 2, unit_type: 'Battleship', inactive_facility: 10 });
    const out = attachCandidates(missile, ctx([missile, ship]));
    expect(out.find((c) => c.key === 'unit:2')?.check).toEqual({ ok: true, path: 'a' });
  });

  it('offers a dormant host in the same base too — nothing needs activating (founder, 2026-12-25)', () => {
    const ship = unit({ global_id: 2, unit_type: 'Battleship', inactive_facility: 10, is_active: false });
    const out = attachCandidates({ ...missile, is_active: false }, ctx([missile, ship]));
    expect(out.find((c) => c.key === 'unit:2')?.check).toEqual({ ok: true, path: 'a' });
  });

  it('leaves out hosts in another base and types that cannot carry it', () => {
    const elsewhere = unit({ global_id: 2, unit_type: 'Battleship', inactive_facility: 11 });
    const tank = unit({ global_id: 3, unit_type: 'Tank', inactive_facility: 10 });
    const keys = attachCandidates(missile, ctx([missile, elsewhere, tank])).map((c) => c.key);
    expect(keys).not.toContain('unit:2');
    expect(keys).not.toContain('unit:3');
  });

  it('offers a Launcher linked to the base (path d), and says why an unlinked one cannot', () => {
    const linked = attachCandidates(missile, ctx([missile], { sameLink: (a, b) => a === 10 && b === 30 }));
    expect(linked.find((c) => c.key === 'facility:30')?.check).toEqual({ ok: true, path: 'd' });

    const unlinked = attachCandidates(missile, ctx([missile]));
    expect(unlinked.find((c) => c.key === 'facility:30')?.check).toEqual({
      ok: false,
      reason: 'That Launcher is not linked to the base it is stored in.',
    });
  });

  it('offers a radar its own base (path e), and never the base to a missile', () => {
    const radar = unit({ global_id: 4, unit_type: 'Defense Radar', inactive_facility: 10 });
    const forRadar = attachCandidates(radar, ctx([radar]));
    expect(forRadar.find((c) => c.key === 'facility:10')).toMatchObject({
      label: 'Military Base #1 (this base)',
      check: { ok: true, path: 'e' },
    });
    expect(forRadar.find((c) => c.key === 'facility:30')).toBeUndefined();
    expect(attachCandidates(missile, ctx([missile])).find((c) => c.key === 'facility:10')).toBeUndefined();
  });

  it('offers nothing for a unit that is not in a base', () => {
    expect(attachCandidates(unit({ unit_type: 'Cruise Missile' }), ctx([]))).toEqual([]);
  });
});

describe('needsLinks', () => {
  const launcher = facility({ global_id: 30, facility_type: 'Launcher' });

  it('is true only for a missile when the nation has a Launcher that takes it', () => {
    expect(needsLinks({ unit_type: 'Cruise Missile' }, [launcher], compat)).toBe(true);
    expect(needsLinks({ unit_type: 'Cruise Missile' }, [], compat)).toBe(false);
    expect(needsLinks({ unit_type: 'Defense Radar' }, [launcher], compat)).toBe(false);
    // ICBM has no Launcher pairing in this compat fixture.
    expect(needsLinks({ unit_type: 'ICBM' }, [launcher], compat)).toBe(false);
  });
});

describe('canGoToBase (default D8)', () => {
  const types = [
    { unit_type: 'Tank', class: 'Army' },
    { unit_type: 'Truck', class: 'Trade' },
    { unit_type: 'Worker', class: 'Labor' },
    { unit_type: 'Odd', class: null },
  ] as unknown as UnitType[];

  it('allows military classes only', () => {
    expect(canGoToBase('Tank', types)).toBe(true);
    expect(canGoToBase('Truck', types)).toBe(false);
    expect(canGoToBase('Worker', types)).toBe(false);
    expect(canGoToBase('Odd', types)).toBe(false);
    expect(canGoToBase('Unknown', types)).toBe(false);
  });
});

// Founder, 2026-12-17: "the worker should not be currently placed in a facility, but it is fine if
// they were before" — the Workers a Troops order can use up.
describe('freeWorkers', () => {
  it('keeps every Worker not working at a facility, wherever it is', () => {
    const units = [
      unit({ global_id: 3, unit_type: 'Worker' }),
      unit({ global_id: 1, unit_type: 'Worker' }),
      unit({ global_id: 2, unit_type: 'Worker', worked_facility: 40 }),
      unit({ global_id: 4, unit_type: 'Worker', planet_id: 'p1', q: 1, r: 1 }),
      unit({ global_id: 5, unit_type: 'Worker', inactive_facility: 10 }),
      unit({ global_id: 6, unit_type: 'Tank' }),
    ];
    expect(freeWorkers(units).map((u) => u.global_id).sort()).toEqual([1, 3, 4, 5]);
  });
});

describe('storeEach', () => {
  const units = [unit({ global_id: 1, type_id: 1 }), unit({ global_id: 2, type_id: 2 }), unit({ global_id: 3, type_id: 3 })];

  it('stores one unit at a time, in order, and goes on past every failure', async () => {
    const order: number[] = [];
    const store = vi.fn((id: number) => {
      order.push(id);
      if (id === 2) return Promise.resolve({ data: null, error: { message: 'Move next to the base first — it is 2 cells away.' } });
      if (id === 3) return Promise.reject(new Error('network down'));
      return Promise.resolve({ data: 'SUCCESS: stored', error: null });
    });
    const out = await storeEach(units, store);
    expect(order).toEqual([1, 2, 3]);
    expect(out).toEqual([
      { unitId: 1, label: 'Tank #1', ok: true, message: 'stored' },
      { unitId: 2, label: 'Tank #2', ok: false, message: 'Move next to the base first — it is 2 cells away.' },
      { unitId: 3, label: 'Tank #3', ok: false, message: 'network down' },
    ]);
  });

  it('counts a NOTICE as not stored', async () => {
    const out = await storeEach([units[0]], () => Promise.resolve({ data: 'NOTICE: already there', error: null }));
    expect(out[0].ok).toBe(false);
  });

  it('uses the given fallback when the server says nothing', async () => {
    const out = await storeEach([units[0]], () => Promise.resolve({ data: null, error: null }), (l) => `${l} is dormant in its base.`);
    expect(out[0].message).toBe('Tank #1 is dormant in its base.');
  });
});

// ── R3-10 (founder, 2026-12-16): "For a piece on the board to be put into a base, it must be in a
// cell touching the base." (Stored pieces are always dormant since 2026-12-25.) ─────────────────
describe('storeBaseChoices (R3-10)', () => {
  // Base #1 at (0,0) on p1, base #2 at (10,0) on p1, base #3 at (0,0) on p2, base #4 switched off
  // at (2,-1) on p1, base #5 not on the board.
  const facilities = [
    facility({ global_id: 10, type_id: 1 }),
    facility({ global_id: 11, type_id: 2, q: 10, r: 0 }),
    facility({ global_id: 12, type_id: 3, planet_id: 'p2' }),
    facility({ global_id: 13, type_id: 4, q: 2, r: -1, is_active: false }),
    facility({ global_id: 14, type_id: 5, q: null, r: null, planet_id: null }),
    facility({ global_id: 20, type_id: 1, facility_type: 'Copper Mine', q: 1, r: 0 }),
  ];
  const placedAt = (q: number, r: number, over: Partial<Unit> = {}) => unit({ planet_id: 'p1', q, r, ...over });

  it('a placed unit gets only the usable bases it touches, on its own planet', () => {
    expect(storeBaseChoices(placedAt(1, 0), facilities)).toEqual([{ id: 10, label: 'Military Base #1' }]);
    expect(storeBaseChoices(placedAt(9, 0), facilities)).toEqual([{ id: 11, label: 'Military Base #2' }]);
  });

  it('counts the base\'s own cell, as store_unit does', () => {
    expect(storeBaseChoices(placedAt(0, 0), facilities).map((b) => b.id)).toEqual([10]);
  });

  it('offers nothing from two cells away, from another planet, or from open space', () => {
    expect(storeBaseChoices(placedAt(2, 0), facilities)).toEqual([]);
    expect(storeBaseChoices(unit({ planet_id: 'p3', q: 1, r: 0 }), facilities)).toEqual([]);
    expect(storeBaseChoices(unit({ planet_id: null, q: 1, r: 0 }), facilities)).toEqual([]);
  });

  it('never offers a switched-off base, even one the unit touches', () => {
    // (1,0) touches #1 and the switched-off #4; (3,-1) touches only #4.
    expect(storeBaseChoices(placedAt(1, 0), facilities).map((b) => b.id)).toEqual([10]);
    expect(storeBaseChoices(placedAt(3, -1), facilities)).toEqual([]);
  });

  it('a unit not placed yet can go into any base (D2), unusable ones listed and marked', () => {
    expect(storeBaseChoices(unit(), facilities)).toEqual(storageBaseOptions(facilities));
  });

  it('a unit already in a base, or riding a host, has no choices', () => {
    expect(storeBaseChoices(unit({ inactive_facility: 10 }), facilities)).toEqual([]);
    expect(storeBaseChoices(placedAt(1, 0, { hosting: 'attachment', host_unit: 5 }), facilities)).toEqual([]);
  });

});

describe("a base's card on the board: what it holds (founder, 2026-12-16)", () => {
  const base = facility({ global_id: 10, type_id: 1, facility_type: 'Military Base', planet_id: 'p1', q: 0, r: 0 });
  const other = facility({ global_id: 11, type_id: 2, facility_type: 'Military Base', planet_id: 'p1', q: 6, r: 0 });
  const units = [
    unit({ global_id: 4, inactive_facility: 10, is_active: false }),
    unit({ global_id: 2, inactive_facility: 10, is_active: false }),
    unit({ global_id: 3, inactive_facility: 10, is_active: false }),
    unit({ global_id: 1, inactive_facility: 10, is_active: false }),
    unit({ global_id: 5, inactive_facility: 11, is_active: false }),
    // A rider on a stored host is not a stored piece of its own.
    unit({ global_id: 6, hosting: 'attachment', host_unit: 3 }),
    // On the board.
    unit({ global_id: 7, planet_id: 'p1', q: 1, r: 0 }),
  ];

  it('lists only the pieces stored in that base, oldest first', () => {
    expect(storedInBase(units, [base, other], 10).map((u) => u.global_id)).toEqual([1, 2, 3, 4]);
    expect(storedInBase(units, [base, other], 11).map((u) => u.global_id)).toEqual([5]);
    expect(storedInBase(units, [base, other], 99)).toEqual([]);
  });
});

// ── The Military page's rows (founder, 2026-12-16 redesign) ─────────────────────────────────────
describe('unitStatLine', () => {
  it('writes the stats as one short line', () => {
    expect(unitStatLine({ damage: 12, attack_range: 2, speed: 3 })).toBe('Damage 12 · Range 2 · Speed 3');
  });
  it('leaves out what a type does not have, rather than showing 0', () => {
    expect(unitStatLine({ damage: 25, attack_range: 24, speed: 0 })).toBe('Damage 25 · Range 24');
    expect(unitStatLine({ damage: 0, attack_range: 0, speed: 0 })).toBeNull();
  });
  it('shows a group\'s whole damage', () => {
    expect(unitStatLine({ damage: 10, attack_range: 1, speed: 2 }, 4)).toBe('Damage 40 (4 × 10) · Range 1 · Speed 2');
  });
  it('has nothing to say for an unknown type', () => {
    expect(unitStatLine(undefined)).toBeNull();
  });
});

describe('storeMenuLabel: Store in base only where it can work (founder, 2026-12-16)', () => {
  const types = [{ unit_type: 'Tank', class: 'Army' }, { unit_type: 'Truck', class: 'Trade' }] as unknown as UnitType[];
  const facilities = [
    facility({ global_id: 10, type_id: 1, custom_name: 'Fort Ada' }),
    facility({ global_id: 11, type_id: 2, q: 2, r: 0 }),
  ];
  const placedAt = (q: number, r: number, over: Partial<Unit> = {}) => unit({ planet_id: 'p1', q, r, ...over });

  it('is not offered for a unit on the board that touches no base', () => {
    expect(storeMenuLabel(placedAt(5, 0), facilities, types)).toBeNull();
  });
  it('names the one base a unit on the board is parked next to', () => {
    expect(storeMenuLabel(placedAt(-1, 0), facilities, types)).toBe('Store in Fort Ada');
    expect(storeMenuLabel(placedAt(3, 0), facilities, types)).toBe('Store in Military Base #2');
  });
  it('asks which, when the unit touches two bases', () => {
    expect(storeMenuLabel(placedAt(1, 0), facilities, types)).toBe('Store in a base');
  });
  it('a unit not placed yet can go into any base, if the nation has one', () => {
    expect(storeMenuLabel(unit(), facilities, types)).toBe('Store in a base');
    expect(storeMenuLabel(unit(), [], types)).toBeNull();
  });
  it('is never offered for a non-military unit, or one already in a base', () => {
    expect(storeMenuLabel(placedAt(-1, 0, { unit_type: 'Truck' }), facilities, types)).toBeNull();
    expect(storeMenuLabel(unit({ inactive_facility: 10 }), facilities, types)).toBeNull();
  });
  it('nearbyBaseNames lists the bases a placed unit touches, by name', () => {
    expect(nearbyBaseNames(placedAt(1, 0), facilities)).toEqual(['Fort Ada', 'Military Base #2']);
    expect(nearbyBaseNames(unit(), facilities)).toEqual([]);
  });
});

describe('riderNote', () => {
  it('says what a missile, an ICBM and a radar are, since they have no health or attacks to show', () => {
    expect(riderNote('Cruise Missile')).toBe('Single use: fired from its host, no health');
    expect(riderNote('ICBM')).toBe('Single use: fired from its host, no health');
    expect(riderNote('Defense Radar')).toBe('Spots incoming attacks; no health, no attacks');
    expect(riderNote('Something New')).toBe('Rides a host; no health, no attacks');
  });
});
