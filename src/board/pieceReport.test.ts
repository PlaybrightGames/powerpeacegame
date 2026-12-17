import { describe, it, expect } from 'vitest';
import { pieceReport, type ReportInput } from './pieceReport';
import { STORED_RESOURCES } from '../lib/inventory';
import type { BoardPieceRow, WorldShipmentRow } from './livePieces';
import type { Facility, FacilityType, Planet, Unit, UnitType } from '../types';


const factoryRow = {
  global_id: 4, type_id: 2, facility_type: 'Tier I Factory', custom_name: null, owner_nation: 'A',
  is_active: true, health: 50, workers_assigned: 2, copper: 4, gold: 0, copper_ore: 0,
} as unknown as Facility;
const t3Row = { global_id: 7, type_id: 1, facility_type: 'Tier III Factory', owner_nation: 'A' } as unknown as Facility;
const truckOwn = {
  global_id: 13, type_id: 2, unit_type: 'Truck', custom_name: null, nation_id: 'A',
  health: 10, max_health: 10, attacks_remaining: 0, is_active: true, worked_facility: null,
} as unknown as Unit;
const workerOwn = {
  global_id: 3, type_id: 3, unit_type: 'Worker', custom_name: null, nation_id: 'A',
  health: 5, max_health: 5, attacks_remaining: 0, is_active: true, worked_facility: 4,
} as unknown as Unit;

const at = (over: Partial<BoardPieceRow>): BoardPieceRow => ({
  kind: 'unit', id: 13, nation: 'A', type_key: 'Truck', planet_id: 'p1', q: 4, r: 1, layer: 0, ...over,
});
const factoryPiece = at({ kind: 'facility', id: 4, type_key: 'Tier I Factory', q: 3, r: 1 });
const t3Piece = at({ kind: 'facility', id: 7, type_key: 'Tier III Factory', q: 2, r: 2 });

function input(piece: BoardPieceRow, over: Partial<ReportInput> = {}): ReportInput {
  return {
    piece,
    nationId: 'A',
    own: { units: [truckOwn, workerOwn], facilities: [factoryRow, t3Row], settlements: [] },
    facilityTypes: [{ facility_type: 'Tier I Factory', needs_workers: true, output_type: null, output_amount_interval: 0, oc_interval: 3 }] as unknown as FacilityType[],
    unitTypes: [
      { unit_type: 'Truck', is_shipment_enabled: true, num_attacks: 0, oc_interval: 2 },
      { unit_type: 'Worker', is_shipment_enabled: false, num_attacks: 0 },
      { unit_type: 'Transport', is_shipment_enabled: true, num_attacks: 0 },
    ] as unknown as UnitType[],
    worldShipments: [],
    pieces: [factoryPiece, t3Piece],
    planets: [{ planet_id: 'p1', slot: 1, name: 'Planet Magister' }, { planet_id: 'p2', slot: 2, name: 'Planet Quoron' }] as unknown as Planet[],
    resourceNames: STORED_RESOURCES,
    nowInterval: 16,
    ...over,
  };
}
const shipmentFor = (unitId: number, over: Partial<WorldShipmentRow> = {}): WorldShipmentRow => ({
  shipment_id: 4, origin_nation: 'A', destination_nation: null, destination: '', unit_type: 'Truck', unit_id: unitId,
  departed_at: null, origin_planet_id: null, origin_q: null, origin_r: null, dest_planet_id: null, dest_q: null,
  dest_r: null, route: null, cargo: [{ resource: 'Copper', amount: 1 }], ...over,
});
/** Never a cell coordinate anywhere in what the card says. */
const noCells = (r: ReturnType<typeof pieceReport>) =>
  expect(JSON.stringify(r)).not.toMatch(/\(-?\d+, ?-?\d+\)/);

describe('pieceReport — your facilities', () => {
  it('names it the way the dashboard does, with the planet’s real name and the Economy tab’s facts', () => {
    const r = pieceReport(input(factoryPiece));
    expect(r.title).toBe('Tier I Factory #2');
    expect(r.subtitle).toBe('Yours · Planet Magister');
    expect(r.status).toEqual({ label: 'Active', tone: 'active' });
    expect(r.facts).toEqual([
      { label: 'Health', value: '50 / 50' },
      { label: 'Workers', value: '2' },
      { label: 'Operating cost', value: '3 per interval' },
      { label: 'Output', value: 'Refines Copper & Gold' },
    ]);
    expect(r.stockLabel).toBe('Storage');
    expect(r.stock).toEqual([{ resource: 'Copper', amount: 4 }]);
    noCells(r);
  });

  it('reads a facility’s full health from facility_types.max_health, not a hard-coded table', () => {
    // Regression: the card said "/ 300" for a base while the database started one at 50.
    const baseRow = { global_id: 2, type_id: 1, facility_type: 'Military Base', custom_name: null, owner_nation: 'A', is_active: true, health: 280 } as unknown as Facility;
    const basePiece = at({ kind: 'facility', id: 2, type_key: 'Military Base', q: 0, r: 0 });
    const r = pieceReport(input(basePiece, {
      own: { units: [], facilities: [baseRow], settlements: [] },
      facilityTypes: [{ facility_type: 'Military Base', max_health: 300, needs_workers: false }] as unknown as FacilityType[],
    }));
    expect(r.facts[0]).toEqual({ label: 'Health', value: '280 / 300' });
  });

  // Founder, 2026-12-17: "the launcher should not be able to store anything".
  it('a building that stores nothing (the Launcher) has no Storage section at all', () => {
    const launcherRow = { global_id: 14, type_id: 1, facility_type: 'Launcher', custom_name: null, owner_nation: 'A', is_active: true, health: 30 } as unknown as Facility;
    const r = pieceReport(input(at({ kind: 'facility', id: 14, type_key: 'Launcher', q: 0, r: 0 }), {
      own: { units: [], facilities: [launcherRow], settlements: [] },
      facilityTypes: [{ facility_type: 'Launcher', max_health: 30, needs_workers: false, holds_resources: false }] as unknown as FacilityType[],
    }));
    expect(r.stockLabel).toBeNull();
    expect(r.stock).toEqual([]);
  });

  it('says WHY a facility is idle when it has no workers, and that its cost is paused', () => {
    const idle = { ...factoryRow, is_active: false, workers_assigned: 0 } as unknown as Facility;
    const r = pieceReport(input(factoryPiece, { own: { units: [], facilities: [idle], settlements: [] } }));
    expect(r.status).toEqual({ label: 'Inactive — needs workers', tone: 'inactive' });
    expect(r.facts).toContainEqual({ label: 'Operating cost', value: '3 per interval (paused while off)' });
  });

  it('shows a rival’s building by name, nation and planet only — no status, no note', () => {
    const r = pieceReport(input({ ...factoryPiece, nation: 'B', id: 99 }));
    expect(r.title).toBe('Tier I Factory');
    expect(r.subtitle).toBe('Nation B · Planet Magister');
    expect(r.stock).toEqual([]);
    expect(r.status).toBeNull();
    expect(r.facts).toEqual([]);
    expect(r.note).toBeNull();
  });
});

describe('pieceReport — trucks: shipping, moving, idle loaded, idle empty', () => {
  const toT3 = [{ p: 'p1', q: 4, r: 1 }, { p: 'p1', q: 2, r: 3 }];   // (2,3) is beside the T3 at (2,2), and nothing else
  const toOpen = [{ p: 'p1', q: 4, r: 1 }, { p: 'p1', q: 6, r: -2 }]; // nothing beside (6,-2)

  it('idle and empty — with its operating cost', () => {
    const r = pieceReport(input(at({})));
    expect(r.title).toBe('Truck #2');
    expect(r.status).toEqual({ label: 'Idle — empty', tone: 'idle' });
    expect(r.facts).toContainEqual({ label: 'Operating cost', value: '2 per interval' });
    expect(r.stockLabel).toBeNull();
  });

  it('idle with cargo aboard — and how to unload it', () => {
    const r = pieceReport(input(at({}), { worldShipments: [shipmentFor(13)] }));
    expect(r.status).toEqual({ label: 'Idle — loaded', tone: 'idle' });
    expect(r.stockLabel).toBe('Aboard');
    expect(r.stock).toEqual([{ resource: 'Copper', amount: 1 }]);
    expect(r.note).toMatch(/deliver from this card/);
  });

  it('adds up cargo across shipments — a transfer gives a truck a second one', () => {
    const r = pieceReport(input(at({}), {
      worldShipments: [shipmentFor(13), shipmentFor(13, { shipment_id: 9, cargo: [{ resource: 'Copper', amount: 2 }, { resource: 'Gold', amount: 1 }] })],
    }));
    expect(r.stock).toEqual([{ resource: 'Copper', amount: 3 }, { resource: 'Gold', amount: 1 }]);
  });

  it('shipping: names where it is going by the building there, never by cell', () => {
    const r = pieceReport(input(
      at({ route: toT3, departed_interval: 15.8, arrives_interval: 16.9 }),
      { worldShipments: [shipmentFor(13)] },
    ));
    expect(r.status).toEqual({ label: 'Shipping → next to Tier III Factory #1', tone: 'moving' });
    expect(r.facts).toContainEqual({ label: 'Arrives', value: 'interval 17' });
    noCells(r);
  });

  it('moving empty, to open ground', () => {
    const r = pieceReport(input(at({ route: toOpen, departed_interval: 15.8, arrives_interval: 16.9 })));
    expect(r.status).toEqual({ label: 'Moving (empty) → open ground', tone: 'moving' });
  });

  it('waiting: stopped short because the way is blocked', () => {
    const r = pieceReport(input(at({
      q: 1, r: 0,
      route: [{ p: 'p1', q: 0, r: 0 }, { p: 'p1', q: 1, r: 0 }, { p: 'p1', q: 2, r: 0 }],
      departed_interval: 6, arrives_interval: 11,
    })));
    expect(r.status).toEqual({ label: 'Waiting — the way is blocked', tone: 'waiting' });
    noCells(r);
  });

  it('a rival’s truck shows only its name, nation and planet — not loaded, idle or on its way', () => {
    const rival = at({ nation: 'B', id: 77, route: toT3, departed_interval: 16, arrives_interval: 17 });
    const r = pieceReport(input(rival, { worldShipments: [shipmentFor(77, { origin_nation: 'B' })] }));
    expect(r).toEqual({
      title: 'Truck', subtitle: 'Nation B · Planet Magister',
      status: null, facts: [], stockLabel: null, stock: [], note: null,
    });
  });
});

describe('pieceReport — flights between planets', () => {
  it('a spacecraft on its way names the planet it is flying to', () => {
    const flying = at({
      id: 40, type_key: 'Transport',
      route: [{ p: 'p1', q: 4, r: 1 }, { p: null, q: 30, r: 0 }, { p: 'p2', q: 0, r: 0 }],
      departed_interval: 15.8, arrives_interval: 16.9,
    });
    const r = pieceReport(input(flying));
    expect(r.status).toEqual({ label: 'Flying → Planet Quoron', tone: 'moving' });
    expect(r.facts).toContainEqual({ label: 'Arrives', value: 'interval 17' });
  });

  it('a flight out into open space says so', () => {
    const flying = at({
      id: 40, type_key: 'Transport',
      route: [{ p: 'p1', q: 4, r: 1 }, { p: null, q: 30, r: 0 }, { p: null, q: 31, r: 0 }],
      departed_interval: 15.8, arrives_interval: 16.9,
    });
    expect(pieceReport(input(flying)).status).toEqual({ label: 'Flying → open space', tone: 'moving' });
  });

  it('a craft parked in open space is "Between planets" — never a cell', () => {
    const r = pieceReport(input(at({ id: 40, type_key: 'Transport', planet_id: null, q: 30, r: 0 })));
    expect(r.subtitle).toBe('Yours · Between planets');
    expect(r.status).toEqual({ label: 'Idle — empty', tone: 'idle' });
    noCells(r);
  });

  it('a rival craft parked out there shows only its name, nation and where it is', () => {
    const r = pieceReport(input(at({ id: 90, nation: 'B', type_key: 'Transport', planet_id: null, q: 30, r: 0 })));
    expect(r.subtitle).toBe('Nation B · Between planets');
    expect(r.status).toBeNull();
    expect(r.facts).toEqual([]);
  });
});

describe('pieceReport — other units', () => {
  it('says where a worker works', () => {
    const r = pieceReport(input(at({ id: 3, type_key: 'Worker' })));
    expect(r.title).toBe('Worker #3');
    expect(r.facts).toContainEqual({ label: 'Works at', value: 'Tier I Factory #2' });
    expect(r.status).toEqual({ label: 'Active', tone: 'active' });
  });
});

// Founder, 2026-12-16 (R2-7): Troops combine into a group of up to four — one piece, "Troops #3 ×4",
// with pooled health (size × the type's) and one upkeep per member (process_treasury_debt).
describe('pieceReport — a group of Troops', () => {
  const troops = {
    global_id: 30, type_id: 3, unit_type: 'Troops', custom_name: null, nation_id: 'A', health: 45, group_size: 4,
    attacks_remaining: 1, is_active: true, worked_facility: null,
  } as unknown as Unit;
  const types = [{ unit_type: 'Troops', is_shipment_enabled: false, num_attacks: 1, max_health: 15, oc_interval: 10000 }] as unknown as UnitType[];
  const piece = at({ id: 30, type_key: 'Troops', group_size: 4 });

  it('names it with its size, and pools its health and its upkeep', () => {
    const r = pieceReport(input(piece, { own: { units: [troops], facilities: [], settlements: [] }, unitTypes: types }));
    expect(r.title).toBe('Troops #3 ×4');
    expect(r.facts).toContainEqual({ label: 'Health', value: '45 / 60' });
    expect(r.facts).toContainEqual({ label: 'Operating cost', value: '40,000 per interval (4 × 10,000)' });
  });

  it('R3-2 ("Count ready members"): shows how many members are still ready to attack', () => {
    const r = pieceReport(input(piece, { own: { units: [troops], facilities: [], settlements: [] }, unitTypes: types }));
    expect(r.facts).toContainEqual({ label: 'Ready to attack', value: '1 of 4 ready' });
    expect(r.facts.some((f) => f.label === 'Attacks left')).toBe(false);
    const fresh = { ...troops, attacks_remaining: 4 } as Unit;
    const r2 = pieceReport(input(piece, { own: { units: [fresh], facilities: [], settlements: [] }, unitTypes: types }));
    expect(r2.facts).toContainEqual({ label: 'Ready to attack', value: '4 of 4 ready' });
  });

  it('shows a rival’s group with its size, as the board’s badge does — and nothing more', () => {
    const r = pieceReport(input(at({ id: 31, nation: 'B', type_key: 'Troops', group_size: 3 }), { unitTypes: types }));
    expect(r.title).toBe('Troops ×3');
    expect(r.facts).toEqual([]);
  });

  it('reads a single unit’s full health from its type', () => {
    const one = { ...troops, health: 15, group_size: 1 } as Unit;
    const r = pieceReport(input(at({ id: 30, type_key: 'Troops' }), { own: { units: [one], facilities: [], settlements: [] }, unitTypes: types }));
    expect(r.title).toBe('Troops #3');
    expect(r.facts).toContainEqual({ label: 'Health', value: '15 / 15' });
    expect(r.facts).toContainEqual({ label: 'Operating cost', value: '10,000 per interval' });
    expect(r.facts).toContainEqual({ label: 'Attacks left', value: '1 / 1' });
  });
});

describe('pieceReport — any piece on its way says where, and when (founder, 2026-11-29)', () => {
  const movingTank = at({
    id: 3, type_key: 'Worker', // a non-carrier of yours: its route is yours to see
    route: [{ p: 'p1', q: 4, r: 1 }, { p: 'p1', q: 3, r: 1 }, { p: 'p1', q: 2, r: 2 }],
    departed_interval: 15.8, arrives_interval: 16.9,
  });

  it('reports a NON-carrier driving its route, not just a truck', () => {
    const r = pieceReport(input(movingTank));
    expect(r.status).toEqual({ label: 'Moving → next to Tier I Factory #2', tone: 'moving' });
    expect(r.facts).toContainEqual({ label: 'Destination', value: 'next to Tier I Factory #2' });
    expect(r.facts).toContainEqual({ label: 'Arrives', value: 'interval 17' });
    expect(r.stockLabel).toBeNull(); // it carries nothing: no cargo list on a non-carrier
    noCells(r);
  });

  it('gives a shipping truck its destination alongside the ETA it already had', () => {
    const truck = at({
      route: [{ p: 'p1', q: 4, r: 1 }, { p: 'p1', q: 3, r: 1 }, { p: 'p1', q: 2, r: 2 }],
      departed_interval: 15.8, arrives_interval: 16.9,
    });
    const r = pieceReport(input(truck, { worldShipments: [shipmentFor(13)] }));
    expect(r.status).toEqual({ label: 'Shipping → next to Tier I Factory #2', tone: 'moving' });
    expect(r.facts).toContainEqual({ label: 'Destination', value: 'next to Tier I Factory #2' });
  });

  it('names a flight’s destination as a fact too', () => {
    const flying = at({
      id: 40, type_key: 'Transport',
      route: [{ p: 'p1', q: 4, r: 1 }, { p: null, q: 30, r: 0 }, { p: 'p2', q: 0, r: 0 }],
      departed_interval: 15.8, arrives_interval: 16.9,
    });
    expect(pieceReport(input(flying)).facts).toContainEqual({ label: 'Destination', value: 'Planet Quoron' });
  });
});

describe('pieceReport — a paused journey', () => {
  // pause_journey keeps the rest of the route and clears the clock.
  const paused = at({
    route: [{ p: 'p1', q: 3, r: 1 }, { p: 'p1', q: 2, r: 2 }],
    departed_interval: null, arrives_interval: null,
  });

  it('says it is paused, where it was going, and how much is left', () => {
    const r = pieceReport(input(paused));
    expect(r.status).toEqual({ label: 'Paused → next to Tier I Factory #2', tone: 'waiting' });
    expect(r.facts).toContainEqual({ label: 'Destination', value: 'next to Tier I Factory #2' });
    expect(r.facts).toContainEqual({ label: 'Journey left', value: '1 step' });
    expect(r.note).toMatch(/resume/i);
    noCells(r);
  });

  it('a paused flight holds its destination planet', () => {
    const r = pieceReport(input(at({
      id: 40, type_key: 'Transport',
      route: [{ p: null, q: 30, r: 0 }, { p: null, q: 31, r: 0 }, { p: 'p2', q: 0, r: 0 }],
      departed_interval: null, arrives_interval: null,
    })));
    expect(r.status).toEqual({ label: 'Paused → Planet Quoron', tone: 'waiting' });
    expect(r.facts).toContainEqual({ label: 'Journey left', value: '2 steps' });
  });

  it('a rival’s paused unit still says nothing at all', () => {
    const r = pieceReport(input({ ...paused, nation: 'B' }));
    expect(r.status).toBeNull();
    expect(r.facts).toEqual([]);
  });
});

// ── The founder's military rules (2026-12-15) ────────────────────────────────

describe('pieceReport — riders, pieces aboard, and a missile on its own', () => {
  const COMPAT = [
    { rider_type: 'Cruise Missile', host_type: 'Convoy', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
    { rider_type: 'Defense Radar', host_type: 'Military Base', relationship: 'attachment', max_count: 1, exclusive_group: null },
  ] as const;
  const mil = (over: Partial<Unit>): Unit =>
    ({
      global_id: 50, type_id: 5, unit_type: 'Cruise Missile', custom_name: null, nation_id: 'A', health: 0, max_health: 0,
      attacks_remaining: 0, is_active: true, worked_facility: null, hosting: null, host_unit: null, host_facility: null,
      inactive_facility: null, planet_id: null, q: null, r: null, route: null, ...over,
    }) as unknown as Unit;

  it('lists what a unit of yours has attached, by type', () => {
    const convoy = mil({ global_id: 20, type_id: 1, unit_type: 'Convoy', planet_id: 'p1', q: 4, r: 1 });
    const riders = [
      mil({ global_id: 51, hosting: 'attachment', host_unit: 20 }),
      mil({ global_id: 52, unit_type: 'Defense Radar', hosting: 'attachment', host_unit: 20 }),
      mil({ global_id: 53, hosting: 'attachment', host_unit: 20 }),
    ];
    const r = pieceReport(input(at({ id: 20, type_key: 'Convoy' }), {
      own: { units: [convoy, ...riders], facilities: [], settlements: [] },
      unitTypes: [{ unit_type: 'Convoy', is_shipment_enabled: false, num_attacks: 0 }] as unknown as UnitType[],
    }));
    expect(r.facts).toContainEqual({ label: 'Attached', value: 'Cruise Missile × 2, Defense Radar' });
  });

  it('lists a radar on a Military Base of yours', () => {
    const baseRow = { global_id: 2, type_id: 1, facility_type: 'Military Base', custom_name: null, owner_nation: 'A', is_active: true, health: 300 } as unknown as Facility;
    const r = pieceReport(input(at({ kind: 'facility', id: 2, type_key: 'Military Base' }), {
      own: { units: [mil({ unit_type: 'Defense Radar', hosting: 'attachment', host_facility: 2 })], facilities: [baseRow], settlements: [] },
    }));
    expect(r.facts).toContainEqual({ label: 'Attached', value: 'Defense Radar' });
  });

  it('names the pieces aboard a carrier, counts them as a load, and says how to unload them', () => {
    const r = pieceReport(input(at({}), {
      own: { units: [truckOwn, mil({ hosting: 'cargo', host_unit: 13 })], facilities: [], settlements: [] },
    }));
    expect(r.facts).toContainEqual({ label: 'Pieces aboard', value: 'Cruise Missile #5' });
    expect(r.status).toEqual({ label: 'Idle — loaded', tone: 'idle' });
    // Pieces are a fact, not stock: there are no resources to list.
    expect(r.stockLabel).toBeNull();
    expect(r.note).toMatch(/^Unload the pieces aboard from this card/);
  });

  it('says a missile standing on its own does nothing, and what it can do (rule 3)', () => {
    const own = mil({ planet_id: 'p1', q: 4, r: 1 });
    const r = pieceReport(input(at({ id: 50, type_key: 'Cruise Missile' }), {
      own: { units: [own], facilities: [], settlements: [] },
      hostingCompat: COMPAT.map((c) => ({ ...c })),
    }));
    expect(r.status).toEqual({ label: 'Not attached — no use on its own', tone: 'waiting' });
    expect(r.note).toBe('A Cruise Missile does nothing on its own. Attach it to a host in a touching cell, or load it onto a carrier next to it.');
  });

  it('reads as before when the hosting rules are not known', () => {
    const own = mil({ planet_id: 'p1', q: 4, r: 1 });
    const r = pieceReport(input(at({ id: 50, type_key: 'Cruise Missile' }), { own: { units: [own], facilities: [], settlements: [] } }));
    expect(r.status).toEqual({ label: 'Active', tone: 'active' });
  });

  it('shows a rival none of it', () => {
    const r = pieceReport(input(at({ id: 20, nation: 'B', type_key: 'Convoy' })));
    expect(r.facts).toEqual([]);
    expect(r.note).toBeNull();
  });
});
