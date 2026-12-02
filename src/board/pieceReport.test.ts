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
