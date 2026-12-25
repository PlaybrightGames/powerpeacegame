import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  acceptDeliveryVerbs,
  attachPicker,
  attachedRiders,
  canMoveOnItsOwn,
  cardAfterPick,
  cargoPieces,
  chosenOption,
  combinePicker,
  detachPicker,
  facilityName,
  isMilitaryVerb,
  loadPicker,
  militaryCardVerbs,
  militaryPicker,
  optionAt,
  PICKER_GONE,
  pickerGlow,
  pickerGroups,
  pieceArtRef,
  splitPicker,
  SPLIT_OWN_CELL,
  storeTargets,
  unitName,
  unloadPicker,
  type MilitaryContext,
  type Picker,
} from './militaryBoard';
import { boardRowsFromOwnTables, type BoardPieceRow } from './livePieces';
import { loadPlanetMap, type PlanetMap } from '../lib/mapData';
import { hexesInRange, type Axial } from '../lib/hex';
import { hexRadiusCells } from '../lib/planetPresets';
import { parseManifest } from '../lib/assetResolver';
import type { TerrainType } from '../lib/terrain';
import type { Facility, HostingCompat, Unit, UnitType } from '../types';

// ── Fixtures ─────────────────────────────────────────────────────────────────
// Rows carry dozens of economy columns none of this reads, so the factories build only the ones
// the military rules touch and cast (the convention of livePieces.test.ts / placementModel.test.ts).

const ME = 'A';
const P = 'p1';
const STILL = { route: null, departed_interval: null, arrives_interval: null };
/** A journey in progress: the server's "not parked" is `arrives_interval` set. */
const MOVING = { route: [{ p: P, q: 0, r: 0 }, { p: P, q: 1, r: 0 }], departed_interval: 10, arrives_interval: 12 };
/** pause_journey: the rest of the route is kept, both intervals cleared — the unit stands still. */
const PAUSED = { route: [{ p: P, q: 1, r: 0 }], departed_interval: null, arrives_interval: null };
/** Game time in every test: MOVING (arrives 12) is still on its way. */
const NOW = 11;
/**
 * advance_journeys found the way blocked: the unit stopped short, keeping its route AND both
 * intervals, its arrival time already passed. It stands on its cell (the server's rule since
 * 20261215205000).
 */
const STOPPED_SHORT = { route: [{ p: P, q: 5, r: 5 }, { p: P, q: 6, r: 5 }], departed_interval: 2, arrives_interval: 4 };

const unit = (id: number, unit_type: string, extra: Partial<Unit> = {}): Unit =>
  ({
    global_id: id, type_id: id, unit_type, nation_id: ME, custom_name: null,
    planet_id: null, q: null, r: null, layer: null,
    hosting: null, host_unit: null, host_facility: null, inactive_facility: null, is_active: true,
    route: null, departed_interval: null, arrives_interval: null,
    ...extra,
  }) as unknown as Unit;

/** A unit standing (parked) on a cell of planet p1. */
const at = (id: number, unit_type: string, q: number, r: number, extra: Partial<Unit> = {}): Unit =>
  unit(id, unit_type, { planet_id: P, q, r, ...STILL, ...extra });

/** A unit parked in open space, between the planets. */
const inSpace = (id: number, unit_type: string, q: number, r: number, extra: Partial<Unit> = {}): Unit =>
  unit(id, unit_type, { planet_id: null, q, r, ...STILL, ...extra });

const facility = (id: number, facility_type: string, q: number | null, r: number | null, extra: Partial<Facility> = {}): Facility =>
  ({
    global_id: id, type_id: id, facility_type, owner_nation: ME, custom_name: null, is_active: true,
    planet_id: q === null ? null : P, q, r, layer: null, ...extra,
  }) as unknown as Facility;

const type = (unit_type: string, cls: string, extra: Partial<UnitType> = {}): UnitType =>
  ({ unit_type, class: cls, is_shipment_enabled: false, cargo_capacity: null, ...extra }) as unknown as UnitType;

const UNIT_TYPES: UnitType[] = [
  type('Battleship', 'Navy'),
  type('Tank', 'Army'),
  type('Cruise Missile', 'Projectile'),
  type('ICBM', 'Projectile'),
  type('Defense Radar', 'Projectile'),
  type('Truck', 'Trade', { is_shipment_enabled: true }),
  type('Plane', 'Trade', { is_shipment_enabled: true, cargo_capacity: 1 }),
  type('Convoy', 'Army', { is_shipment_enabled: true }),
  type('Command Ship', 'Space Force', { is_shipment_enabled: true }),
  type('Bomber', 'Bomber', { domain: 'air' }),
  type('Cargo Jet', 'Trade', { is_shipment_enabled: true, domain: 'air' }),
  // Groups (R2-7): prod's max_health 15 each.
  type('Troops', 'Army', { max_health: 15 }),
  type('Space Fighter', 'Space Force', { max_health: 15 }),
];

/** `hosting_compat` as it stands on prod (2026-12-15). */
const COMPAT: HostingCompat[] = [
  ['Cruise Missile', 'Battleship', 2, 'missile'],
  ['Cruise Missile', 'Convoy', 1, 'missile'],
  ['Cruise Missile', 'Command Ship', 2, 'missile'],
  ['Cruise Missile', 'Launcher', 2, 'missile'],
  ['Defense Radar', 'Convoy', 1, null],
  ['Defense Radar', 'Military Base', 1, null],
  ['ICBM', 'Battleship', 1, 'missile'],
  ['ICBM', 'Launcher', 1, 'missile'],
  ['ICBM', 'Bomber', 1, 'missile'],
].map(([rider_type, host_type, max_count, exclusive_group]) => ({
  rider_type: rider_type as string,
  host_type: host_type as string,
  relationship: 'attachment' as const,
  max_count: max_count as number,
  exclusive_group: exclusive_group as string | null,
}));

/** A disc of plain land, radius 4, with some cells overridden (water). */
function discMap(overrides: Record<string, TerrainType> = {}): PlanetMap {
  return loadPlanetMap({
    planetId: P,
    tiles: hexesInRange(4).map((h) => ({ q: h.q, r: h.r, height: 0, layer: 2, type: overrides[`${h.q},${h.r}`] ?? 'plain' })),
  });
}

/** The board as the view would show it: placed pieces only, with each unit's journey columns. */
function rowsOf(units: Unit[], facilities: Facility[], rivals: BoardPieceRow[] = []): BoardPieceRow[] {
  const rows = boardRowsFromOwnTables({ planets: [], units, facilities, settlements: [] }).map((row) => {
    if (row.kind !== 'unit') return { ...row, type_id: row.id };
    const u = units.find((x) => x.global_id === row.id);
    return {
      ...row,
      route: u?.route ?? null,
      departed_interval: u?.departed_interval ?? null,
      arrives_interval: u?.arrives_interval ?? null,
      type_id: row.id,
    };
  });
  return [...rows.filter((r) => Number.isInteger(r.q)), ...rivals];
}

function ctx(
  units: Unit[],
  facilities: Facility[] = [],
  opts: { map?: PlanetMap; rivals?: BoardPieceRow[]; paintedWater?: Axial[] } = {},
): MilitaryContext {
  const map = opts.map ?? discMap();
  return {
    nationId: ME,
    units,
    facilities,
    unitTypes: UNIT_TYPES,
    compat: COMPAT,
    boardRows: rowsOf(units, facilities, opts.rivals),
    mapFor: (planetId) => (planetId === P ? map : null),
    paintedWaterFor: (planetId) => (planetId === P ? opts.paintedWater ?? [] : []),
    now: () => NOW,
  };
}

const keys = (picker: Picker | null) => picker?.options.map((o) => o.key) ?? null;

// ── Names ────────────────────────────────────────────────────────────────────

describe('names', () => {
  it('names a piece the way the dashboard numbers it, or by the player’s own name', () => {
    expect(unitName(unit(3, 'Cruise Missile'))).toBe('Cruise Missile #3');
    expect(unitName({ ...unit(3, 'Tank'), custom_name: 'Rex' })).toBe('Rex');
    expect(facilityName(facility(1, 'Military Base', 0, 0))).toBe('Military Base #1');
  });

  it('knows its four picker modes', () => {
    expect(['attach', 'load', 'detach', 'unload'].every(isMilitaryVerb)).toBe(true);
    expect(isMilitaryVerb('place')).toBe(false);
    expect(isMilitaryVerb('link')).toBe(false);
  });
});

// ── Moving ───────────────────────────────────────────────────────────────────

describe('canMoveOnItsOwn', () => {
  it('never lets a missile, ICBM or radar move by itself (rule 3)', () => {
    expect(canMoveOnItsOwn(at(1, 'Cruise Missile', 0, 0), 'Cruise Missile', COMPAT)).toBe(false);
    expect(canMoveOnItsOwn(at(1, 'ICBM', 0, 0), 'ICBM', COMPAT)).toBe(false);
    expect(canMoveOnItsOwn(undefined, 'Defense Radar', COMPAT)).toBe(false);
  });

  it('lets a placed unit move, but not one in a base, on a host or aboard a carrier', () => {
    expect(canMoveOnItsOwn(at(1, 'Tank', 0, 0), 'Tank', COMPAT)).toBe(true);
    expect(canMoveOnItsOwn(unit(1, 'Tank', { inactive_facility: 9 }), 'Tank', COMPAT)).toBe(false);
    expect(canMoveOnItsOwn(unit(1, 'Tank', { hosting: 'cargo', host_unit: 2 }), 'Tank', COMPAT)).toBe(false);
  });

  it('goes by the type alone when the row is not the viewer’s', () => {
    expect(canMoveOnItsOwn(undefined, 'Tank', COMPAT)).toBe(true);
  });
});

// ── Riders and cargo ─────────────────────────────────────────────────────────

describe('attachedRiders / cargoPieces', () => {
  const units = [
    unit(5, 'ICBM', { hosting: 'attachment', host_unit: 1 }),
    unit(4, 'Cruise Missile', { hosting: 'attachment', host_unit: 1 }),
    unit(6, 'Defense Radar', { hosting: 'attachment', host_facility: 1 }),
    unit(7, 'Cruise Missile', { hosting: 'cargo', host_unit: 1 }),
  ];

  it('lists the attachments on one host — unit or facility, never confusing the two', () => {
    expect(attachedRiders({ kind: 'unit', id: 1 }, units).map((u) => u.global_id)).toEqual([4, 5]);
    expect(attachedRiders({ kind: 'facility', id: 1 }, units).map((u) => u.global_id)).toEqual([6]);
  });

  it('lists the pieces aboard a carrier, which are not attachments', () => {
    expect(cargoPieces(1, units).map((u) => u.global_id)).toEqual([7]);
  });
});

// ── Attach (rule 4b) ─────────────────────────────────────────────────────────

describe('attachPicker', () => {
  const missile = at(1, 'Cruise Missile', 0, 0);

  it('offers every host of yours in a touching cell that takes it — units and facilities', () => {
    const c = ctx([missile, at(2, 'Battleship', 1, 0), at(3, 'Tank', 0, 1)], [facility(4, 'Launcher', -1, 0)]);
    const picker = attachPicker(1, c);
    expect(keys(picker)).toEqual(['unit:2', 'facility:4']);
    expect(picker?.options[0]).toMatchObject({
      label: 'Battleship #2',
      group: 'Hosts in touching cells',
      confirm: 'Attach it',
      at: { planetId: P, q: 1, r: 0 },
      piece: { kind: 'unit', id: 2 },
      call: { fn: 'attach_rider', args: { p_rider_id: 1, p_host_kind: 'unit', p_host_id: 2 } },
    });
    expect(picker?.options[1].call).toEqual({ fn: 'attach_rider', args: { p_rider_id: 1, p_host_kind: 'facility', p_host_id: 4 } });
    expect(picker?.empty).toBeNull();
  });

  it('counts the same cell as touching (default D4)', () => {
    expect(keys(attachPicker(1, ctx([missile, at(2, 'Battleship', 0, 0)])))).toEqual(['unit:2']);
  });

  it('leaves out a host two cells away, a full host, and one carrying the other kind of missile', () => {
    const c = ctx([
      missile,
      at(2, 'Battleship', 2, 0),
      at(3, 'Convoy', 1, 0),
      unit(30, 'Cruise Missile', { hosting: 'attachment', host_unit: 3 }),
      at(4, 'Battleship', 0, 1),
      unit(40, 'ICBM', { hosting: 'attachment', host_unit: 4 }),
    ]);
    const picker = attachPicker(1, c);
    expect(picker?.options).toEqual([]);
    expect(picker?.empty).toBe(
      'Nothing of yours within one cell can take a Cruise Missile. Bring a host that carries one into a touching cell, or load it onto a carrier.',
    );
  });

  it('leaves out a rival’s host', () => {
    const rival = { ...at(2, 'Battleship', 1, 0), nation_id: 'B' } as Unit;
    expect(attachPicker(1, ctx([missile, rival]))?.options).toEqual([]);
  });

  it('asks a missile that is still on its way to wait', () => {
    expect(attachPicker(1, ctx([{ ...missile, ...MOVING } as Unit, at(2, 'Battleship', 1, 0)]))?.empty).toBe('Wait until it stops moving.');
  });

  it('is not a picker for a piece that does not attach to anything', () => {
    expect(attachPicker(1, ctx([at(1, 'Tank', 0, 0)]))).toBeNull();
    expect(attachPicker(99, ctx([missile]))).toBeNull();
  });
});

// ── Load (rule 3b, default D6) ──────────────────────────────────────────────

describe('loadPicker', () => {
  const missile = at(1, 'Cruise Missile', 0, 0);

  it('offers carriers of yours in touching cells, parked, with room', () => {
    const c = ctx([missile, at(2, 'Truck', 1, 0), at(3, 'Tank', 0, 1), at(4, 'Truck', 3, 0), at(5, 'Truck', -1, 0, MOVING)]);
    const picker = loadPicker(1, c);
    expect(keys(picker)).toEqual(['unit:2']);
    expect(picker?.options[0]).toMatchObject({
      confirm: 'Load it',
      call: { fn: 'load_piece', args: { p_piece_id: 1, p_carrier_id: 2 } },
    });
  });

  it('offers a PAUSED carrier — load_piece takes it (arrives_interval null), though it keeps its route', () => {
    const picker = loadPicker(1, ctx([missile, at(2, 'Truck', 1, 0, PAUSED)]));
    expect(keys(picker)).toEqual(['unit:2']);
  });

  it('offers a carrier that STOPPED SHORT — load_piece takes it once its arrival time has passed', () => {
    expect(keys(loadPicker(1, ctx([missile, at(2, 'Truck', 1, 0, STOPPED_SHORT)])))).toEqual(['unit:2']);
    // Without the game time the board cannot tell, so it hides the carrier rather than offer a refusal.
    const blind = { ...ctx([missile, at(2, 'Truck', 1, 0, STOPPED_SHORT)]), now: undefined };
    expect(keys(loadPicker(1, blind))).toEqual([]);
  });

  it('respects a carrier’s cargo capacity (Plane 1)', () => {
    const c = ctx([missile, at(2, 'Plane', 1, 0), unit(9, 'ICBM', { hosting: 'cargo', host_unit: 2 })]);
    const picker = loadPicker(1, c);
    expect(picker?.options).toEqual([]);
    expect(picker?.empty).toBe('No carrier of yours with room for it is standing in a touching cell. Park one next to it first.');
  });

  it('is not a picker for a unit that is not a rider type', () => {
    expect(loadPicker(1, ctx([at(1, 'Tank', 0, 0)]))).toBeNull();
  });
});

// ── Detach (rule 5, default D5) ──────────────────────────────────────────────

describe('detachPicker', () => {
  const rider = unit(1, 'Cruise Missile', { hosting: 'attachment', host_unit: 2 });

  it('on a planet, offers the free touching cells, numbered and named in words', () => {
    const c = ctx([rider, at(2, 'Battleship', 0, 0), at(3, 'Tank', 1, 0)], [facility(4, 'Tier I Factory', 2, -1)]);
    const picker = detachPicker(1, c);
    // Six touching cells; the Tank's (1,0) is taken.
    expect(picker?.options).toHaveLength(5);
    expect(picker?.title).toBe('Detach Cruise Missile #1 from Battleship #2');
    expect(picker?.options.map((o) => o.label)).toEqual([
      'Cell 1 — open ground',
      'Cell 2 — open ground',
      'Cell 3 — open ground',
      'Cell 4 — open ground',
      // (1,-1) touches the factory at (2,-1). Cells are ordered by q then r, so the list is stable.
      'Cell 5 — next to Tier I Factory #4',
    ]);
    expect(picker?.options[0]).toMatchObject({
      group: 'Closest free cells',
      confirm: 'Detach it here',
      call: { fn: 'detach_rider', args: { p_rider_id: 1, p_planet_id: P, p_q: -1, p_r: 0, p_layer: 2 } },
    });
    expect(picker?.options.every((o) => o.piece === undefined)).toBe(true);
  });

  it('never offers water — a rider cannot rest on the sea', () => {
    const c = ctx([rider, at(2, 'Battleship', 0, 0)], [], { map: discMap({ '1,0': 'ocean', '0,1': 'ocean' }) });
    expect(detachPicker(1, c)?.options.map((o) => o.at)).not.toContainEqual({ planetId: P, q: 1, r: 0 });
    expect(detachPicker(1, c)?.options).toHaveLength(4);
  });

  it('goes to the next ring out only when every touching cell is blocked (D5)', () => {
    const ring = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]].map(([q, r], i) => at(10 + i, 'Tank', q, r));
    const picker = detachPicker(1, ctx([rider, at(2, 'Battleship', 0, 0), ...ring]));
    expect(picker?.options).toHaveLength(12);
    expect(picker?.options.every((o) => Math.max(Math.abs(o.at.q), Math.abs(o.at.r), Math.abs(o.at.q + o.at.r)) === 2)).toBe(true);
  });

  // REGRESSION (review of Phase A): the picker skipped water the server cannot see and offered the
  // next ring out, so on a ship at sea every cell it offered was refused ("A closer cell is free").
  const SEA = { '1,0': 'ocean', '1,-1': 'ocean', '0,-1': 'ocean', '-1,0': 'ocean', '-1,1': 'ocean', '0,1': 'ocean' } as const;
  const seaCells = Object.keys(SEA).map((k) => {
    const [q, r] = k.split(',').map(Number);
    return { q, r };
  });

  it('a ship at sea on an UNPAINTED planet: offers nothing farther out, and says why', () => {
    const c = ctx([rider, at(2, 'Battleship', 0, 0)], [], { map: discMap(SEA) });
    const picker = detachPicker(1, c);
    expect(picker?.options).toEqual([]);
    expect(picker?.empty).toBe(
      'A rider comes off onto the closest open cells only, and every open cell 1 cell from Battleship #2 is water or past the edge of the planet. Move Battleship #2 next to dry land first.',
    );
  });

  it('a ship at sea on a PAINTED planet: the server sees the water too, so the ring out is offered', () => {
    const c = ctx([rider, at(2, 'Battleship', 0, 0)], [], { map: discMap(SEA), paintedWater: seaCells });
    const picker = detachPicker(1, c);
    expect(picker?.options).toHaveLength(12);
    expect(picker?.options.every((o) => Math.max(Math.abs(o.at.q), Math.abs(o.at.r), Math.abs(o.at.q + o.at.r)) === 2)).toBe(true);
  });

  // REGRESSION (review 2026-12-15, F13): a host on the edge of the disc, every touching cell OF THE
  // PLANET taken. The server used to count the cells past the edge as free (ring 1), so the picker
  // offered nothing; both now look one ring out, and only at cells of the planet.
  it('a host on the edge of the planet: the cells past it do not count, so the ring moves out', () => {
    const E = hexRadiusCells(); // the planet's outermost ring, as the server counts it
    const disc = loadPlanetMap({
      planetId: P,
      tiles: hexesInRange(E).map((h) => ({ ...h, height: 0, layer: 2, type: 'plain' as TerrainType })),
    });
    const blockers = [at(3, 'Tank', E, -1), at(4, 'Tank', E - 1, 0), at(5, 'Tank', E - 1, 1)];
    const picker = detachPicker(1, ctx([rider, at(2, 'Battleship', E, 0), ...blockers], [], { map: disc }));
    const cells = picker?.options.map((o) => o.at) ?? [];
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.every((c) => Math.max(Math.abs(c.q - E), Math.abs(c.r), Math.abs(c.q - E + c.r)) === 2)).toBe(true);
    expect(cells.every((c) => Math.max(Math.abs(c.q), Math.abs(c.r), Math.abs(c.q + c.r)) <= E)).toBe(true);
  });

  it('a map missing cells of the disc: the server sees free cells the map lacks, so no ring out', () => {
    // A planet of three cells: the host's, one taken by a Tank, and one two cells away.
    const tiny = loadPlanetMap({
      planetId: P,
      tiles: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }].map((h) => ({ ...h, height: 0, layer: 2, type: 'plain' as TerrainType })),
    });
    const picker = detachPicker(1, ctx([rider, at(2, 'Battleship', 0, 0), at(3, 'Tank', 1, 0)], [], { map: tiny }));
    expect(picker?.options).toEqual([]);
    expect(picker?.empty).toMatch(/every open cell 1 cell from Battleship #2 is water or past the edge/);
  });

  it('says it is waiting for the map rather than that the planet is full', () => {
    const c = { ...ctx([rider, at(2, 'Battleship', 0, 0)]), mapFor: () => null };
    expect(detachPicker(1, c)?.empty).toMatch(/map has not loaded yet/);
  });

  // REGRESSION (review of Phase A): a unit that stopped short keeps its route and both intervals.
  // The picker counted it as moving: it offered its cell, and refused to detach from it.
  it('treats a unit that STOPPED SHORT as standing — its cell is taken, and a host that stopped short can detach', () => {
    const blocked = ctx([rider, at(2, 'Battleship', 0, 0), at(3, 'Tank', 0, 1, STOPPED_SHORT)]);
    const cells = detachPicker(1, blocked)?.options.map((o) => `${o.at.q},${o.at.r}`);
    expect(cells).not.toContain('0,1');
    expect(cells).toHaveLength(5);
    expect(detachPicker(1, ctx([rider, at(2, 'Battleship', 0, 0, STOPPED_SHORT)]))?.options).toHaveLength(6);
  });

  it('treats a rival’s parked piece as blocking, and a moving one of yours as not', () => {
    const rivalRow: BoardPieceRow = { kind: 'unit', id: 50, nation: 'B', type_key: 'Tank', planet_id: P, q: 1, r: 0, layer: null };
    const c = ctx([rider, at(2, 'Battleship', 0, 0), at(3, 'Tank', 0, 1, MOVING)], [], { rivals: [rivalRow] });
    const cells = detachPicker(1, c)?.options.map((o) => `${o.at.q},${o.at.r}`);
    expect(cells).not.toContain('1,0');
    expect(cells).toContain('0,1');
  });

  it('treats a PAUSED unit of yours as blocking — it stands on its cell, as detach_rider counts it', () => {
    const c = ctx([rider, at(2, 'Battleship', 0, 0), at(3, 'Tank', 0, 1, PAUSED)]);
    const cells = detachPicker(1, c)?.options.map((o) => `${o.at.q},${o.at.r}`);
    expect(cells).not.toContain('0,1');
    expect(cells).toHaveLength(5);
  });

  it('lets a PAUSED host detach — it is parked by the server’s rule', () => {
    expect(detachPicker(1, ctx([rider, at(2, 'Battleship', 0, 0, PAUSED)]))?.options).toHaveLength(6);
  });

  it('works for a facility host — a Cruise Missile on a Launcher goes on a cell beside it', () => {
    const cm = unit(1, 'Cruise Missile', { hosting: 'attachment', host_facility: 9 });
    const picker = detachPicker(1, ctx([cm], [facility(9, 'Launcher', 0, 0)]));
    expect(picker?.options).toHaveLength(6);
    expect(picker?.options[0].label).toBe('Cell 1 — next to Launcher #9');
    expect(keys(picker)).not.toContain('into-base');
  });

  // Founder, 2026-12-17: "if a shipping unit is there and the launcher wants to detach and send as
  // shipment (all as one), they can".
  it('a Launcher hands its missile straight to a carrier on the ground beside it, ahead of the cells', () => {
    const cm = unit(1, 'Cruise Missile', { hosting: 'attachment', host_facility: 9 });
    const picker = detachPicker(1, ctx([cm, at(2, 'Truck', 1, 0), at(3, 'Truck', 3, 0), at(4, 'Tank', 0, 1)], [facility(9, 'Launcher', 0, 0)]));
    expect(picker?.options[0]).toMatchObject({
      key: 'unit:2', group: 'Onto a carrier beside it, as a shipment', confirm: 'Load it onto this',
      call: { fn: 'detach_rider', args: { p_rider_id: 1, p_carrier_id: 2 } },
    });
    expect(keys(picker)).not.toContain('unit:3'); // not beside it
    expect(keys(picker)).not.toContain('unit:4'); // not a carrier
  });

  it('a rider on a UNIT on the ground is not handed to a carrier — it still comes off onto a cell', () => {
    const cm = unit(1, 'Cruise Missile', { hosting: 'attachment', host_unit: 5 });
    const picker = detachPicker(1, ctx([cm, at(5, 'Convoy', 0, 0), at(2, 'Truck', 1, 0)]));
    expect(keys(picker)).not.toContain('unit:2');
  });

  // Founder, 2026-12-16 (R2-5): a radar detached from a Military Base — "Let's give an option for
  // either": back into the base's storage, activated, or onto the closest free cell.
  describe('a radar on a Military Base (R2-5)', () => {
    const radar = unit(1, 'Defense Radar', { hosting: 'attachment', host_facility: 9 });
    const base = facility(9, 'Military Base', 0, 0);

    it('offers back into the base first, then the closest free cells', () => {
      const picker = detachPicker(1, ctx([radar], [base]));
      expect(picker?.options).toHaveLength(7);
      expect(picker?.options[0]).toEqual({
        key: 'into-base',
        group: 'Back into the base',
        label: 'Into Military Base #9’s storage, activated',
        confirm: 'Put it in the base',
        at: { planetId: P, q: 0, r: 0 },
        piece: { kind: 'facility', id: 9 },
        call: { fn: 'detach_radar_to_base', args: { p_rider_id: 1 } },
      });
      expect(picker?.options[1]).toMatchObject({ group: 'Closest free cells', label: 'Cell 1 — next to Military Base #9' });
      expect(pickerGroups(picker as Picker).map((g) => g.label)).toEqual(['Back into the base', 'Closest free cells']);
      // Clicking the base on the board picks it; a bare cell still picks that cell.
      expect(optionAt(picker as Picker, { planetId: P, q: 0, r: 0 }, { kind: 'facility', id: 9 })?.key).toBe('into-base');
      expect(chosenOption(picker, null)?.key).toBe('into-base');
      expect(cardAfterPick('detach', picker?.options[0] as Picker['options'][number])).toBeNull();
    });

    it('still offers the base when every cell around it is taken, or the map is not loaded', () => {
      const ring = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]].map(([q, r], i) => at(10 + i, 'Tank', q, r));
      const tiny = loadPlanetMap({
        planetId: P,
        tiles: [{ q: 0, r: 0 }, ...ring.map((u) => ({ q: u.q as number, r: u.r as number }))]
          .map((h) => ({ ...h, height: 0, layer: 2, type: 'plain' as TerrainType })),
      });
      const hemmed = detachPicker(1, ctx([radar, ...ring], [base], { map: tiny }));
      expect(keys(hemmed)).toEqual(['into-base']);
      expect(hemmed?.empty).toBeNull();
      const noMap = detachPicker(1, { ...ctx([radar], [base]), mapFor: () => null });
      expect(keys(noMap)).toEqual(['into-base']);
      expect(noMap?.empty).toBeNull();
    });

    it('is not offered for a radar on any other host', () => {
      const convoyRadar = unit(1, 'Defense Radar', { hosting: 'attachment', host_unit: 2 });
      expect(keys(detachPicker(1, ctx([convoyRadar, at(2, 'Convoy', 0, 0)])))).not.toContain('into-base');
    });
  });

  it('asks a moving host to stop first', () => {
    const picker = detachPicker(1, ctx([rider, at(2, 'Battleship', 0, 0, MOVING)]));
    expect(picker?.options).toEqual([]);
    expect(picker?.empty).toBe('Wait until the host stops moving.');
  });

  it('in open space, offers only a carrier alongside — never the host itself (rule 5)', () => {
    const host = inSpace(2, 'Command Ship', 0, 0);
    const c = ctx([rider, host, inSpace(3, 'Plane', 1, 0), inSpace(4, 'Truck', 3, 0), at(5, 'Truck', 0, 1)]);
    const picker = detachPicker(1, { ...c, units: c.units.map((u) => (u.global_id === 1 ? { ...rider, host_unit: 2 } : u)) });
    expect(keys(picker)).toEqual(['unit:3']);
    expect(picker?.options[0]).toMatchObject({
      group: 'Carriers alongside, in the air',
      at: { planetId: null, q: 1, r: 0 },
      call: { fn: 'detach_rider', args: { p_rider_id: 1, p_carrier_id: 3 } },
    });
  });

  it('in open space with no carrier alongside, says what is needed', () => {
    const picker = detachPicker(1, ctx([rider, inSpace(2, 'Battleship', 0, 0)]));
    expect(picker?.empty).toBe(
      'Battleship #2 is in the air, so the Cruise Missile cannot be dropped to the ground or left on its own. Bring a carrier with room, or a host that can carry it, alongside in the air first.',
    );
  });

  describe('a host held in the air over a planet (founder, 2026-12-16)', () => {
    /** Held mid-air: a paused flight whose first step carries "a". */
    const hover = (q: number, r: number) => ({
      route: [{ p: P, q, r, a: true }, { p: P, q: q + 1, r }], departed_interval: null, arrives_interval: null,
    });
    const icbm = unit(1, 'ICBM', { hosting: 'attachment', host_unit: 2 });
    const bomber = at(2, 'Bomber', 0, 0, hover(0, 0));

    it('regression: never offers a ground cell under it — only pieces beside it in the air', () => {
      const picker = detachPicker(1, ctx([
        icbm, bomber,
        at(3, 'Bomber', 1, 0, hover(1, 0)),      // a host beside it in the air: attaches
        at(4, 'Cargo Jet', 0, 1, hover(0, 1)),   // a carrier beside it in the air: loads
        at(5, 'Convoy', -1, 0),                  // a carrier on the ground: no
        at(6, 'Cargo Jet', 3, 0, hover(3, 0)),   // too far
      ]));
      expect(keys(picker)).toEqual(['unit:3', 'unit:4']);
      expect(picker?.options.every((o) => o.call.fn === 'detach_rider' && 'p_carrier_id' in o.call.args)).toBe(true);
      expect(pickerGroups(picker as Picker).map((g) => g.label)).toEqual(['Hosts alongside, in the air', 'Carriers alongside, in the air']);
    });

    it('with nothing in the air beside it, says so instead of offering the ground', () => {
      const picker = detachPicker(1, ctx([icbm, bomber, at(5, 'Convoy', -1, 0)]));
      expect(picker?.options).toEqual([]);
      expect(picker?.empty).toBe(
        'Bomber #2 is in the air, so the ICBM cannot be dropped to the ground or left on its own. Bring a carrier with room, or a host that can carry it, alongside in the air first — or land first.',
      );
    });

    it('once it has landed, the closest free cells are offered as before', () => {
      const picker = detachPicker(1, ctx([icbm, at(2, 'Bomber', 0, 0)]));
      expect(picker?.options.length).toBeGreaterThan(0);
      expect(picker?.options.every((o) => 'p_q' in o.call.args)).toBe(true);
    });
  });

  it('on a host stored in a base, the rider stays in that base (rule 5)', () => {
    const stored = unit(2, 'Battleship', { inactive_facility: 9, is_active: true });
    const picker = detachPicker(1, ctx([rider, stored], [facility(9, 'Military Base', 0, 0)]));
    expect(picker?.options).toEqual([
      expect.objectContaining({ key: 'base', label: 'Stays in Military Base #9, unattached', call: { fn: 'detach_rider', args: { p_rider_id: 1 } } }),
    ]);
  });

  it('is not a picker for a piece that is not attached', () => {
    expect(detachPicker(1, ctx([at(1, 'Cruise Missile', 0, 0)]))).toBeNull();
  });
});

// ── Unload (rules 3b, 4c) ────────────────────────────────────────────────────

describe('unloadPicker', () => {
  const piece = unit(1, 'Cruise Missile', { hosting: 'cargo', host_unit: 2 });
  const truck = at(2, 'Truck', 0, 0);

  it('offers free cells beside the carrier, a base of yours beside it, and hosts beside it that take it', () => {
    const c = ctx(
      [piece, truck, at(3, 'Battleship', 1, 0), at(4, 'Tank', -1, 0), at(5, 'Battleship', 3, 0)],
      [facility(6, 'Military Base', 0, 1), facility(7, 'Military Base', 0, -1, { is_active: false })],
    );
    const picker = unloadPicker(1, c);
    const groups = pickerGroups(picker as Picker);
    expect(groups.map((g) => g.label)).toEqual(['Put it down beside the carrier', 'Store it in a Military Base', 'Attach this shipment to']);
    // (1,0) Battleship, (-1,0) Tank, (0,1) base and (0,-1) base are taken: two cells left.
    expect(groups[0].options.map((o) => `${o.at.q},${o.at.r}`)).toEqual(['-1,1', '1,-1']);
    expect(groups[0].options[0]).toMatchObject({
      confirm: 'Put it down',
      call: { fn: 'unload_piece', args: { p_piece_id: 1, p_mode: 'place', p_planet_id: P, p_q: -1, p_r: 1, p_layer: 2 } },
    });
    expect(groups[1].options.map((o) => o.call)).toEqual([
      { fn: 'unload_piece', args: { p_piece_id: 1, p_mode: 'store', p_target_kind: 'facility', p_target_id: 6 } },
    ]);
    expect(groups[2].options.map((o) => o.call)).toEqual([
      { fn: 'unload_piece', args: { p_piece_id: 1, p_mode: 'attach', p_target_kind: 'unit', p_target_id: 3 } },
    ]);
    expect(picker?.title).toBe('Unload Cruise Missile #1 from Truck #2');
  });

  it('offers a carrier that is itself a host of the piece, saying so', () => {
    const picker = unloadPicker(1, ctx([{ ...piece, host_unit: 2 } as Unit, at(2, 'Convoy', 0, 0)]));
    const attach = picker?.options.filter((o) => o.group === 'Attach this shipment to');
    expect(attach?.map((o) => o.label)).toEqual(['Convoy #2 (the carrier itself)']);
  });

  it('asks a moving carrier to stop first', () => {
    const picker = unloadPicker(1, ctx([piece, { ...truck, ...MOVING } as Unit]));
    expect(picker?.empty).toBe('Wait until the carrier stops moving.');
  });

  it('unloads from a PAUSED carrier — unload_piece takes it', () => {
    const picker = unloadPicker(1, ctx([piece, { ...truck, ...PAUSED } as Unit]));
    expect(picker?.empty).toBeNull();
    expect(picker?.options.length).toBeGreaterThan(0);
  });

  it('in open space, never puts a piece down — only into a base or onto a host', () => {
    const picker = unloadPicker(1, ctx([piece, inSpace(2, 'Truck', 0, 0)]));
    expect(picker?.options).toEqual([]);
    expect(picker?.empty).toBe(
      'In open space a piece cannot be put down. Fly the carrier next to a Military Base of yours, or a host that takes it.',
    );
  });

  it('regression: a carrier held in the air does not put a missile down on the ground', () => {
    const jet = at(2, 'Cargo Jet', 0, 0, {
      route: [{ p: P, q: 0, r: 0, a: true }, { p: P, q: 1, r: 0 }], departed_interval: null, arrives_interval: null,
    });
    const picker = unloadPicker(1, ctx([piece, jet]));
    expect(picker?.options).toEqual([]);
    expect(picker?.empty).toBe(
      'Cargo Jet #2 is in the air, so the Cruise Missile cannot be put down. Land it first, or bring a host that takes it alongside.',
    );
    // Landed, it can.
    expect(unloadPicker(1, ctx([piece, at(2, 'Cargo Jet', 0, 0)]))?.options.length).toBeGreaterThan(0);
  });

  it('is not a picker for a piece that is not aboard a carrier', () => {
    expect(unloadPicker(1, ctx([at(1, 'Cruise Missile', 0, 0)]))).toBeNull();
  });
});

describe('militaryPicker', () => {
  it('opens the picker its verb names', () => {
    const c = ctx([at(1, 'Cruise Missile', 0, 0), at(2, 'Battleship', 1, 0), at(3, 'Truck', 0, 1)]);
    expect(militaryPicker({ verb: 'attach', pieceId: 1 }, c)?.verb).toBe('attach');
    expect(militaryPicker({ verb: 'load', pieceId: 1 }, c)?.verb).toBe('load');
  });

  it('says so, rather than vanishing, once the piece has left the state it was opened for', () => {
    // Standing on its own: it is neither attached (detach) nor aboard a carrier (unload).
    const c = ctx([at(1, 'Cruise Missile', 0, 0)]);
    for (const verb of ['detach', 'unload'] as const) {
      expect(militaryPicker({ verb, pieceId: 1 }, c)).toEqual({
        verb, title: 'Nothing to choose any more', instructions: '', options: [], empty: PICKER_GONE,
      });
    }
    expect(militaryPicker({ verb: 'attach', pieceId: 404 }, c).empty).toBe(PICKER_GONE);
  });
});

// ── Choosing ─────────────────────────────────────────────────────────────────

describe('choosing an option', () => {
  const c = ctx(
    [unit(1, 'Cruise Missile', { hosting: 'cargo', host_unit: 2 }), at(2, 'Truck', 0, 0), at(3, 'Battleship', 1, 0)],
    [facility(6, 'Military Base', 0, 1)],
  );
  const picker = unloadPicker(1, c) as Picker;

  it('pre-picks the first option, and keeps the player’s pick while it is on offer', () => {
    expect(chosenOption(picker, null)?.key).toBe(picker.options[0].key);
    expect(chosenOption(picker, 'store:facility:6')?.key).toBe('store:facility:6');
    // A pick that has left the list falls back rather than being confirmed.
    expect(chosenOption(picker, 'place:cell:9,9')?.key).toBe(picker.options[0].key);
    expect(chosenOption(null, 'x')).toBeNull();
  });

  it('matches a board click on a piece to that piece, and a bare cell to that cell', () => {
    expect(optionAt(picker, { planetId: P, q: 1, r: 0 }, { kind: 'unit', id: 3 })?.key).toBe('attach:unit:3');
    expect(optionAt(picker, { planetId: P, q: 0, r: 1 }, { kind: 'facility', id: 6 })?.key).toBe('store:facility:6');
    expect(optionAt(picker, { planetId: P, q: -1, r: 1 }, null)?.key).toBe('place:cell:-1,1');
    expect(optionAt(picker, { planetId: P, q: 3, r: 0 }, null)).toBeNull();
    expect(optionAt(picker, { planetId: 'p2', q: -1, r: 1 }, null)).toBeNull();
  });

  it('glows every option’s cell once, and the chosen one apart', () => {
    const glow = pickerGlow(picker, chosenOption(picker, 'attach:unit:3'));
    expect(glow.get(P)?.cells).toContainEqual({ q: 1, r: 0 });
    expect(glow.get(P)?.cells).toHaveLength(picker.options.length);
    expect(glow.get(P)?.selected).toEqual({ q: 1, r: 0 });
    expect(pickerGlow(null, null).size).toBe(0);
  });

  it('glows nothing in open space, where there is no tile', () => {
    const space = ctx([unit(1, 'Cruise Missile', { hosting: 'attachment', host_unit: 2 }), inSpace(2, 'Battleship', 0, 0), inSpace(3, 'Truck', 1, 0)]);
    expect(pickerGlow(detachPicker(1, space), null).size).toBe(0);
  });

  it('shows the host or carrier afterwards for attach and load, and keeps the card otherwise', () => {
    const option = picker.options.find((o) => o.key === 'attach:unit:3')!;
    expect(cardAfterPick('attach', option)).toEqual({ kind: 'unit', id: 3 });
    expect(cardAfterPick('load', option)).toEqual({ kind: 'unit', id: 3 });
    expect(cardAfterPick('unload', option)).toBeNull();
    expect(cardAfterPick('detach', option)).toBeNull();
  });
});

// ── Store in base (default D2) ───────────────────────────────────────────────

describe('storeTargets', () => {
  const base = facility(9, 'Military Base', 0, 0);

  it('offers a base of yours the unit stands next to', () => {
    expect(storeTargets(at(1, 'Tank', 1, 0), ctx([at(1, 'Tank', 1, 0)], [base])).map((f) => f.global_id)).toEqual([9]);
  });

  it('not from two cells away, not while moving, not into a switched-off base', () => {
    expect(storeTargets(at(1, 'Tank', 2, 0), ctx([], [base]))).toEqual([]);
    expect(storeTargets(at(1, 'Tank', 1, 0, MOVING), ctx([], [base]))).toEqual([]);
    expect(storeTargets(at(1, 'Tank', 1, 0), ctx([], [{ ...base, is_active: false } as Facility]))).toEqual([]);
  });

  it('offers a PAUSED unit — store_unit takes it (arrives_interval null)', () => {
    expect(storeTargets(at(1, 'Tank', 1, 0, PAUSED), ctx([], [base])).map((f) => f.global_id)).toEqual([9]);
  });

  // REGRESSION (review of Phase A): store_unit now takes a unit that stopped short; so must the card.
  it('offers a unit that STOPPED SHORT — its arrival time has passed and it stands beside the base', () => {
    expect(storeTargets(at(1, 'Tank', 1, 0, STOPPED_SHORT), ctx([], [base])).map((f) => f.global_id)).toEqual([9]);
  });

  it('only military units (D8), and never a missile on its own (rule 3: attach or ship it)', () => {
    expect(storeTargets(at(1, 'Truck', 1, 0), ctx([], [base]))).toEqual([]);
    expect(storeTargets(at(1, 'Cruise Missile', 1, 0), ctx([], [base]))).toEqual([]);
  });
});

// ── The card ─────────────────────────────────────────────────────────────────

describe('militaryCardVerbs', () => {
  const row = (kind: string, id: number, nation = ME): BoardPieceRow =>
    ({ kind, id, nation, type_key: null, planet_id: P, q: 0, r: 0, layer: null });

  it('offers a standalone missile Attach and Load, each only when something can take it', () => {
    const units = [at(1, 'Cruise Missile', 0, 0), at(2, 'Battleship', 1, 0), at(3, 'Truck', 0, 1)];
    expect(militaryCardVerbs(row('unit', 1), ctx(units)).map((v) => v.label)).toEqual(['Attach to…', 'Load onto carrier…']);
    expect(militaryCardVerbs(row('unit', 1), ctx([at(1, 'Cruise Missile', 0, 0)]))).toEqual([]);
  });

  // R3-10 (founder, 2026-12-16): from a touching cell "it can be stored as an active or dormant unit".
  it('offers a military unit next to its base Store active and Store dormant, each one call that then shows the base', () => {
    const verbs = militaryCardVerbs(row('unit', 1), ctx([at(1, 'Tank', 1, 0)], [facility(9, 'Military Base', 0, 0)]));
    expect(verbs).toEqual([
      {
        key: 'mil-store-9-active',
        label: 'Store in Military Base #9 (active)',
        call: { fn: 'store_unit', args: { p_unit_id: 1, p_base_id: 9, p_active: true } },
        cardAfter: { kind: 'facility', id: 9 },
      },
      {
        key: 'mil-store-9-dormant',
        label: 'Store in Military Base #9 (dormant)',
        call: { fn: 'store_unit', args: { p_unit_id: 1, p_base_id: 9, p_active: false } },
        cardAfter: { kind: 'facility', id: 9 },
      },
    ]);
  });

  it('offers no Store option from two cells away (R3-10: it must touch the base)', () => {
    const verbs = militaryCardVerbs(row('unit', 1), ctx([at(1, 'Tank', 2, 0)], [facility(9, 'Military Base', 0, 0)]));
    expect(verbs.filter((v) => v.key.startsWith('mil-store'))).toEqual([]);
  });

  it('offers a carrier Unload for each piece aboard, and a host Detach for each rider', () => {
    const units = [
      at(2, 'Convoy', 0, 0),
      unit(5, 'Cruise Missile', { hosting: 'cargo', host_unit: 2 }),
      unit(6, 'Defense Radar', { hosting: 'attachment', host_unit: 2 }),
    ];
    expect(militaryCardVerbs(row('unit', 2), ctx(units))).toEqual([
      { key: 'mil-unload-5', label: 'Unload Cruise Missile #5…', open: { verb: 'unload', pieceId: 5 } },
      { key: 'mil-detach-6', label: 'Detach Defense Radar #6…', open: { verb: 'detach', pieceId: 6 } },
    ]);
  });

  it('offers a facility host Detach for its riders', () => {
    const units = [unit(6, 'Defense Radar', { hosting: 'attachment', host_facility: 9 })];
    expect(militaryCardVerbs(row('facility', 9), ctx(units, [facility(9, 'Military Base', 0, 0)])).map((v) => v.key)).toEqual(['mil-detach-6']);
  });

  it('offers nothing on a rival’s piece', () => {
    expect(militaryCardVerbs(row('unit', 2, 'B'), ctx([at(2, 'Convoy', 0, 0)]))).toEqual([]);
  });

  // Founder, 2026-12-17: "there are so many buttons it is getting too confusing" — Unload and
  // Detach show only when there is somewhere for the piece to go right now.
  it('regression: offers no Unload or Detach from a carrier that is not on the board', () => {
    const units = [
      unit(2, 'Convoy'),
      unit(5, 'Cruise Missile', { hosting: 'cargo', host_unit: 2 }),
      unit(6, 'Defense Radar', { hosting: 'attachment', host_unit: 2 }),
    ];
    expect(unloadPicker(5, ctx(units))?.options).toEqual([]);
    expect(detachPicker(6, ctx(units))?.options).toEqual([]);
    expect(militaryCardVerbs(row('unit', 2), ctx(units)).map((v) => v.key)).toEqual([]);
  });
});

// ── Groups: combine and split (R2-7) ─────────────────────────────────────────
// Founder, 2026-12-16: "Troops should be able to combine into a larger troups that can move as one
// and attack as one … Same with space fighters. Up to four pieces would be a good limit."

describe('names of a group', () => {
  it('says how many a group is: "Troops #3 ×4"', () => {
    expect(unitName(at(3, 'Troops', 0, 0, { group_size: 4 }))).toBe('Troops #3 ×4');
    expect(unitName(at(3, 'Troops', 0, 0, { group_size: 4, custom_name: 'Old Guard' }))).toBe('Old Guard ×4');
    expect(unitName(at(3, 'Troops', 0, 0))).toBe('Troops #3');
  });

  it('knows combine and split as picker modes', () => {
    expect(isMilitaryVerb('combine')).toBe(true);
    expect(isMilitaryVerb('split')).toBe(true);
  });
});

describe('combinePicker', () => {
  it('offers your Troops of the same type on this cell, saying how big they make it', () => {
    const units = [at(1, 'Troops', 0, 0, { group_size: 2 }), at(2, 'Troops', 0, 0), at(3, 'Troops', 0, 0), at(4, 'Tank', 0, 0), at(5, 'Troops', 3, 0)];
    const picker = combinePicker(1, ctx(units)) as Picker;
    expect(picker.title).toBe('Combine Troops #1 ×2');
    expect(picker.options.map((o) => [o.key, o.label, o.confirm])).toEqual([
      ['unit:2', 'Troops #2 — together ×3', 'Combine'],
      ['unit:3', 'Troops #3 — together ×3', 'Combine'],
    ]);
    // The one picked joins the unit whose card it is, which keeps its row (combine_units' first id).
    expect(picker.options[0].call).toEqual({ fn: 'combine_units', args: { p_unit_id: 1, p_other_id: 2 } });
    expect(picker.options[0].piece).toEqual({ kind: 'unit', id: 2 });
  });

  it('R3-1: offers units on touching cells again — they move onto this cell, where the group stays', () => {
    const picker = combinePicker(1, ctx([at(1, 'Troops', 0, 0), at(2, 'Troops', 1, 0), at(3, 'Troops', 0, 1), at(4, 'Troops', 2, 0)])) as Picker;
    expect(picker.options.map((o) => [o.key, o.label])).toEqual([
      ['unit:2', 'Troops #2 — together ×2, moves onto this cell'],
      ['unit:3', 'Troops #3 — together ×2, moves onto this cell'],
    ]);
    expect(picker.instructions).toBe(
      'Pick the Troops to join it — from this list, or click it on the board. The group stays on Troops #1’s cell and keeps its number.',
    );
    // The unit whose card it is goes first: combine_units keeps ITS cell.
    expect(picker.options[0].call).toEqual({ fn: 'combine_units', args: { p_unit_id: 1, p_other_id: 2 } });
  });

  it('says so when nothing stands on this cell or a touching one', () => {
    const picker = combinePicker(1, ctx([at(1, 'Troops', 0, 0), at(2, 'Troops', 2, 0)])) as Picker;
    expect(picker.options).toEqual([]);
    expect(picker.empty).toBe('No other Troops of yours stands still on this cell or a touching one with room to join. Move one next to it first — a group holds at most 4.');
  });

  it('never offers more than four together, a moving unit, or a rival’s', () => {
    const units = [at(1, 'Troops', 0, 0, { group_size: 3 }), at(2, 'Troops', 0, 0, { group_size: 2 }), at(3, 'Troops', 0, 0, { ...MOVING })];
    const picker = combinePicker(1, ctx(units, [], { rivals: [{ kind: 'unit', id: 50, nation: 'B', type_key: 'Troops', planet_id: P, q: 0, r: 0, layer: null }] })) as Picker;
    expect(picker.options).toEqual([]);
    expect(picker.empty).toMatch(/No other Troops of yours stands still on this cell or a touching one with room to join/);
  });

  it('says a full group is full, and a moving unit must stop first', () => {
    expect(combinePicker(1, ctx([at(1, 'Troops', 0, 0, { group_size: 4 }), at(2, 'Troops', 0, 0)]))?.empty).toBe(
      'Troops #1 ×4 is already a full group: a group holds at most 4.',
    );
    expect(combinePicker(1, ctx([at(1, 'Troops', 0, 0, { ...MOVING }), at(2, 'Troops', 0, 0)]))?.empty).toBe('Wait until it stops moving.');
  });

  it('combines two Space Fighters on one cell or touching cells of open space — never across frames', () => {
    const units = [inSpace(1, 'Space Fighter', 0, 0), inSpace(2, 'Space Fighter', 0, 0), inSpace(4, 'Space Fighter', 0, 1), inSpace(5, 'Space Fighter', 0, 2), at(3, 'Space Fighter', 0, 0)];
    expect(keys(combinePicker(1, ctx(units)))).toEqual(['unit:2', 'unit:4']);
  });

  it('is not a picker for a type that does not group, or a unit off the board', () => {
    expect(combinePicker(1, ctx([at(1, 'Tank', 0, 0), at(2, 'Tank', 1, 0)]))).toBeNull();
    expect(combinePicker(1, ctx([unit(1, 'Troops', { inactive_facility: 9 })]))).toBeNull();
  });
});

describe('splitPicker', () => {
  const group = (extra: Partial<Unit> = {}) => at(1, 'Troops', 0, 0, { group_size: 4, health: 60, ...extra });

  it('offers the touching land cells first and the group’s own cell last, one split off by default', () => {
    const picker = splitPicker({ verb: 'split', pieceId: 1 }, ctx([group()])) as Picker;
    expect(picker.title).toBe('Split Troops #1 ×4');
    expect(picker.count).toEqual({ label: 'How many split off', value: 1, choices: [1, 2, 3] });
    expect(picker.options.map((o) => o.key)).toEqual([
      'split:cell:-1,0', 'split:cell:-1,1', 'split:cell:0,-1', 'split:cell:0,1', 'split:cell:1,-1', 'split:cell:1,0', 'own-cell',
    ]);
    expect(picker.options[0]).toMatchObject({ label: 'Cell 1 — open ground', confirm: 'Split off 1' });
    expect(picker.options[0].call).toEqual({
      fn: 'split_group', args: { p_unit_id: 1, p_count: 1, p_planet_id: P, p_q: -1, p_r: 0 },
    });
    expect(picker.options[6]).toMatchObject({ label: SPLIT_OWN_CELL, confirm: 'Split off 1' });
    expect(picker.options[6].call).toEqual({
      fn: 'split_group', args: { p_unit_id: 1, p_count: 1, p_planet_id: P, p_q: 0, p_r: 0 },
    });
  });

  it('REGRESSION (review, 2026-12-16): the default is a FREE touching cell, not the group’s own (where the new unit hid inside the group)', () => {
    // Units stand on (-1,0) and (-1,1); the first free touching cell is (0,-1).
    const picker = splitPicker({ verb: 'split', pieceId: 1 }, ctx([group(), at(2, 'Tank', -1, 0), at(3, 'Troops', -1, 1)])) as Picker;
    expect(chosenOption(picker, null)?.key).toBe('split:cell:0,-1');
    expect(picker.options.map((o) => o.key)).toEqual([
      'split:cell:0,-1', 'split:cell:0,1', 'split:cell:1,-1', 'split:cell:1,0', 'split:cell:-1,0', 'split:cell:-1,1', 'own-cell',
    ]);
    expect(picker.instructions).toMatch(/a touching cell, which they walk to at their own speed/);
  });

  it('carries the chosen count in every call, and falls back when it is no longer on offer', () => {
    const three = splitPicker({ verb: 'split', pieceId: 1, count: 3 }, ctx([group()])) as Picker;
    expect(three.options.every((o) => o.call.fn === 'split_group' && o.call.args.p_count === 3)).toBe(true);
    expect(three.options[1].confirm).toBe('Split off 3');
    // Hurt to 40 of 60, splitting off 3 (45) would leave nothing behind: back to the first count.
    const hurt = splitPicker({ verb: 'split', pieceId: 1, count: 3 }, ctx([group({ health: 40 })])) as Picker;
    expect(hurt.count).toEqual({ label: 'How many split off', value: 1, choices: [1, 2] });
  });

  it('never puts them on water (painted or not), on a building’s cell, or past the planet’s edge', () => {
    // On the rim of a radius-4 disc at (4,0): (5,0), (5,-1) and (4,1) are past the edge; (3,0) holds
    // the base; (3,1) is water in the map; (4,-1) is open land.
    const map = discMap({ '3,1': 'ocean' });
    const rim = ctx([group({ q: 4, r: 0 })], [facility(9, 'Military Base', 3, 0)], { map });
    expect(keys(splitPicker({ verb: 'split', pieceId: 1 }, rim))).toEqual(['split:cell:4,-1', 'own-cell']);
    // Water the host painted (what the server refuses) is left out too.
    const painted = ctx([group({ q: 4, r: 0 })], [facility(9, 'Military Base', 3, 0)], { map, paintedWater: [{ q: 4, r: -1 }] });
    expect(keys(splitPicker({ verb: 'split', pieceId: 1 }, painted))).toEqual(['own-cell']);
  });

  it('shares a cell with a unit: units may stand together', () => {
    const picker = splitPicker({ verb: 'split', pieceId: 1 }, ctx([group(), at(2, 'Tank', 1, 0)])) as Picker;
    expect(picker.options.map((o) => o.key)).toContain('split:cell:1,0');
  });

  it('splits a Space Fighter group onto open space beside it, when the board says which cells those are', () => {
    const fighters = inSpace(1, 'Space Fighter', 0, 0, { group_size: 2, health: 30 });
    const base = ctx([fighters]);
    expect(keys(splitPicker({ verb: 'split', pieceId: 1 }, base))).toEqual(['own-cell']);
    const withSpace = { ...base, isSpaceCell: (q: number, r: number) => !(q === 1 && r === 0) };
    const picker = splitPicker({ verb: 'split', pieceId: 1 }, withSpace) as Picker;
    expect(picker.options.map((o) => o.key)).toEqual([
      'split:space:-1,0', 'split:space:-1,1', 'split:space:0,-1', 'split:space:0,1', 'split:space:1,-1', 'own-cell',
    ]);
    expect(picker.options[0]).toMatchObject({ label: 'Cell 1 — open space', at: { planetId: null, q: -1, r: 0 } });
    expect(picker.options[0].call).toEqual({
      fn: 'split_group', args: { p_unit_id: 1, p_count: 1, p_planet_id: null, p_q: -1, p_r: 0 },
    });
  });

  it('says why when nothing can split off, or the group is on its way', () => {
    const wounded = splitPicker({ verb: 'split', pieceId: 1 }, ctx([at(1, 'Troops', 0, 0, { group_size: 2, health: 15 })])) as Picker;
    expect(wounded.options).toEqual([]);
    expect(wounded.empty).toMatch(/wounds are too deep/);
    expect(wounded.count).toBeUndefined();
    expect(splitPicker({ verb: 'split', pieceId: 1 }, ctx([group({ ...MOVING })]))?.empty).toBe('Wait until it stops moving.');
  });

  it('R3-1: a group that already split this interval offers no cells and says why; next interval it may', () => {
    const marked = group({ last_split_interval: 5000 });
    const now = splitPicker({ verb: 'split', pieceId: 1 }, { ...ctx([marked]), interval: 5000 }) as Picker;
    expect(now.options).toEqual([]);
    expect(now.empty).toBe('This group already split this interval. It can split again next interval.');
    const next = splitPicker({ verb: 'split', pieceId: 1 }, { ...ctx([marked]), interval: 5001 }) as Picker;
    expect(next.empty).toBeNull();
    expect(next.options.length).toBeGreaterThan(0);
    // Without the interval the board cannot tell: it offers the cells and the server decides.
    expect((splitPicker({ verb: 'split', pieceId: 1 }, ctx([marked])) as Picker).empty).toBeNull();
  });

  it('is not a picker for a single unit, or a group off the board', () => {
    expect(splitPicker({ verb: 'split', pieceId: 1 }, ctx([at(1, 'Troops', 0, 0)]))).toBeNull();
    expect(splitPicker({ verb: 'split', pieceId: 1 }, ctx([unit(1, 'Troops', { group_size: 3, inactive_facility: 9 })]))).toBeNull();
  });

  it('opens through militaryPicker, and shows the group’s card once it has gone through', () => {
    const c = ctx([group(), at(2, 'Troops', 1, 0)]);
    const split = militaryPicker({ verb: 'split', pieceId: 1, count: 2 }, c);
    expect(split.verb).toBe('split');
    expect(cardAfterPick('split', split.options[1])).toEqual({ kind: 'unit', id: 1 });
    const combine = militaryPicker({ verb: 'combine', pieceId: 2 }, c);
    expect(combine.options.map((o) => o.key)).toEqual([]);
    const intoOne = militaryPicker({ verb: 'combine', pieceId: 2 }, ctx([at(1, 'Troops', 0, 0, { group_size: 2 }), at(2, 'Troops', 0, 0)]));
    // The partner picked on the board (its card opened) is gone afterwards: show the one it joined.
    expect(cardAfterPick('combine', intoOne.options[0])).toEqual({ kind: 'unit', id: 2 });
  });
});

describe('militaryCardVerbs on Troops and Space Fighters', () => {
  const row = (id: number): BoardPieceRow => ({ kind: 'unit', id, nation: ME, type_key: 'Troops', planet_id: P, q: 0, r: 0, layer: null });

  it('offers Combine when one can join, and Split on a group', () => {
    const units = [at(1, 'Troops', 0, 0, { group_size: 2, health: 30 }), at(2, 'Troops', 0, 0)];
    expect(militaryCardVerbs(row(1), ctx(units))).toEqual([
      { key: 'mil-combine', label: 'Combine…', open: { verb: 'combine', pieceId: 1 } },
      { key: 'mil-split', label: 'Split…', open: { verb: 'split', pieceId: 1 } },
    ]);
  });

  it('offers neither on a lone single unit, nor on a type that does not group', () => {
    expect(militaryCardVerbs(row(1), ctx([at(1, 'Troops', 0, 0)]))).toEqual([]);
    expect(militaryCardVerbs(row(1), ctx([at(1, 'Tank', 0, 0), at(2, 'Tank', 1, 0)]))).toEqual([]);
  });
});

// ── Art ──────────────────────────────────────────────────────────────────────

describe('pieceArtRef', () => {
  const manifest = parseManifest(JSON.parse(readFileSync(join(process.cwd(), 'public/packs/base/manifest.json'), 'utf8')));

  it('draws the combination art for exactly what a host carries', () => {
    expect(pieceArtRef(manifest, { kind: 'unit', typeKey: 'Battleship', riders: [{ type: 'Cruise Missile', count: 2 }] }))
      .toBe('pieces/battleship_cruise_missile_x2');
    expect(pieceArtRef(manifest, { kind: 'facility', typeKey: 'Launcher', riders: [{ type: 'ICBM', count: 1 }] }))
      .toBe('pieces/launcher_icbm');
    expect(pieceArtRef(manifest, {
      kind: 'unit', typeKey: 'Missile Satellite',
      riders: [{ type: 'ICBM', count: 1 }, { type: 'Defense Radar', count: 1 }],
    })).toBe('pieces/missile_satellite_radar_icbm');
  });

  it('falls back to the host’s own art with no riders, or a load nobody has drawn', () => {
    expect(pieceArtRef(manifest, { kind: 'unit', typeKey: 'Battleship' })).toBe('pieces/battleship');
    expect(pieceArtRef(manifest, { kind: 'unit', typeKey: 'Battleship', riders: [] })).toBe('pieces/battleship');
    expect(pieceArtRef(manifest, { kind: 'unit', typeKey: 'Convoy', riders: [{ type: 'Cruise Missile', count: 2 }] }))
      .toBe('pieces/convoy');
  });

  it('draws nothing for a type with no art at all', () => {
    expect(pieceArtRef(manifest, { kind: 'unit', typeKey: 'No Such Piece', riders: [{ type: 'ICBM', count: 1 }] })).toBeNull();
  });
});

// Founder, 2026-12-17: "If a shipping unit is next to it that is carry an ICBM or missiles as cargo,
// it should show an option to accept delivery and attach (all as one) ... the launcher can never store
// extras, only what it can attach at the time."
describe('acceptDeliveryVerbs', () => {
  const launcher = facility(9, 'Launcher', 0, 0);
  const truck = at(2, 'Truck', 1, 0);

  it('offers each missile aboard a carrier beside the Launcher, as one call', () => {
    const verbs = acceptDeliveryVerbs(9, ctx([truck, unit(10, 'Cruise Missile', { hosting: 'cargo', host_unit: 2 })], [launcher]));
    expect(verbs).toEqual([{
      key: 'mil-accept-10',
      label: 'Accept Cruise Missile #10 from Truck #2 and attach',
      call: { fn: 'unload_piece', args: { p_piece_id: 10, p_mode: 'attach', p_target_kind: 'facility', p_target_id: 9 } },
      cardAfter: { kind: 'facility', id: 9 },
    }]);
  });

  it('offers nothing it cannot take: a full Launcher, another kind, a tank, or a carrier far away', () => {
    const full = [1, 3].map((id) => unit(id, 'Cruise Missile', { hosting: 'attachment', host_facility: 9 }));
    const aboard = (id: number, t: string, host = 2) => unit(id, t, { hosting: 'cargo', host_unit: host });
    expect(acceptDeliveryVerbs(9, ctx([truck, ...full, aboard(10, 'Cruise Missile')], [launcher]))).toEqual([]);
    expect(acceptDeliveryVerbs(9, ctx([truck, full[0], aboard(10, 'ICBM')], [launcher]))).toEqual([]);
    expect(acceptDeliveryVerbs(9, ctx([truck, aboard(10, 'Tank')], [launcher]))).toEqual([]);
    expect(acceptDeliveryVerbs(9, ctx([at(3, 'Truck', 3, 0), aboard(10, 'ICBM', 3)], [launcher]))).toEqual([]);
  });

  it('waits until the carrier stops moving', () => {
    const moving = unit(2, 'Truck', { planet_id: P, q: 1, r: 0, ...MOVING });
    expect(acceptDeliveryVerbs(9, ctx([moving, unit(10, 'ICBM', { hosting: 'cargo', host_unit: 2 })], [launcher]))).toEqual([]);
  });

  it('shows on the Launcher’s card', () => {
    const c = ctx([truck, unit(10, 'ICBM', { hosting: 'cargo', host_unit: 2 })], [launcher]);
    const row = rowsOf([...c.units], [...c.facilities]).find((r) => r.kind === 'facility' && r.id === 9) as BoardPieceRow;
    expect(militaryCardVerbs(row, c).map((v) => v.label)).toContain('Accept ICBM #10 from Truck #2 and attach');
  });
});
