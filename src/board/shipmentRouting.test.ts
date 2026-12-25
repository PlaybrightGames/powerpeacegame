import { describe, it, expect } from 'vitest';
import {
  adjacentStructure,
  blockedCells,
  ownTypeId,
  cargoOf,
  deliveryCalls,
  deliveryTargets,
  parseShipmentId,
  adjacentCarriers,
  shippableOrigins,
  cargoLabel,
  routableShipments,
  routeOffer,
  routeShipmentArgs,
  type RoutableShipment,
} from './shipmentRouting';
import type { BoardPieceRow, WorldShipmentRow } from './livePieces';
import { leavesPlanet } from './journey';
import { loadPlanetMap, type PlanetMap } from '../lib/mapData';
import { axialDistance, hexesInRange } from '../lib/hex';
import { buildTravelGrid } from '../lib/travelGrid';
import { DEFAULT_TUNING } from '../lib/tuning';
import type { TerrainType } from '../lib/terrain';
import type { Planet } from '../types';
import type { RouteCell } from './shipmentRouting';

const T = DEFAULT_TUNING;
const INTERVAL = 8 * 60 * 1000;
const SPEED = 15;

const map: PlanetMap = loadPlanetMap({
  planetId: 'p0',
  tiles: hexesInRange(5).map(({ q, r }) => ({
    q, r, height: 0, layer: 0, type: 'plain' as TerrainType,
  })),
});
const planets = [{ planet_id: 'p0', slot: 0 }, { planet_id: 'p1', slot: 1 }] as unknown as Planet[];

const shipRow = (over: Partial<WorldShipmentRow> = {}): WorldShipmentRow => ({
  shipment_id: 1, origin_nation: 'A', destination_nation: null, destination: '',
  unit_type: 'Truck', unit_id: 50, departed_at: null,
  origin_planet_id: null, origin_q: null, origin_r: null,
  dest_planet_id: null, dest_q: null, dest_r: null, route: null,
  cargo: [{ resource: 'Copper Ore', amount: 10 }], ...over,
});

const carrier = (over: Partial<BoardPieceRow> = {}): BoardPieceRow => ({
  kind: 'unit', id: 50, nation: 'A', type_key: 'Truck',
  planet_id: 'p0', q: -3, r: 0, layer: 0, ...over,
});

const held = (over: Partial<RoutableShipment> = {}): RoutableShipment =>
  ({ ...routableShipments([shipRow()], 'A')[0], ...over });

describe('cargoLabel', () => {
  it('reads the manifest, including several resources aboard', () => {
    expect(cargoLabel([{ resource: 'Copper Ore', amount: 10 }])).toBe('10 Copper Ore');
    expect(cargoLabel([{ resource: 'Steel', amount: 2 }, { resource: 'Food', amount: 5 }]))
      .toBe('2 Steel + 5 Food');
    expect(cargoLabel([])).toBe('');
  });
});

describe('routableShipments', () => {
  it('offers only this nation’s shipments — you cannot redirect someone else’s cargo', () => {
    const rows = [shipRow({ shipment_id: 1, origin_nation: 'A' }), shipRow({ shipment_id: 2, origin_nation: 'B' })];
    expect(routableShipments(rows, 'A').map((s) => s.shipmentId)).toEqual([1]);
    expect(routableShipments(rows, null)).toEqual([]);
  });

  it('calls a shipment HELD until it has both a route and a departure', () => {
    expect(routableShipments([shipRow()], 'A')[0].phase).toBe('held');
    expect(routableShipments([shipRow({ route: [{ p: 'p0', q: 0, r: 0 }] })], 'A')[0].phase).toBe('held');
    expect(routableShipments([shipRow({ departed_at: '2026-09-10T00:00:00Z' })], 'A')[0].phase).toBe('held');
    const moving = shipRow({
      route: [{ p: 'p0', q: 0, r: 0 }, { p: 'p0', q: 1, r: 0 }],
      departed_at: '2026-09-10T00:00:00Z',
    });
    expect(routableShipments([moving], 'A')[0].phase).toBe('in-transit');
  });

  it('carries a destination only when the row actually has one', () => {
    expect(routableShipments([shipRow()], 'A')[0].destination).toBeNull();
    const bound = shipRow({ dest_planet_id: 'p0', dest_q: 2, dest_r: 1 });
    expect(routableShipments([bound], 'A')[0].destination).toEqual({ planetId: 'p0', q: 2, r: 1 });
  });
});

describe('routeOffer', () => {
  const base = {
    nationId: 'A', slot: 0, planets, map, domain: 'surface' as const,
    tuning: T, speed: SPEED, intervalMs: INTERVAL,
    origin: { planetId: 'p0', q: -3, r: 0 },
  };

  it('offers several different routes to a bare cell', () => {
    const offer = routeOffer({ ...base, shipment: held(), q: 3, r: 0 });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    expect(offer.choices.length).toBeGreaterThan(1);
    expect(offer.destination).toEqual({ planetId: 'p0', q: 3, r: 0 });
    // Cheapest first, and each carries an ETA the player can compare.
    const costs = offer.choices.map((c) => c.cost);
    expect([...costs].sort((a, b) => a - b)).toEqual(costs);
    for (const c of offer.choices) expect(c.intervals).toBeGreaterThan(0);
  });

  it('refuses, with a reason, when it cannot offer anything', () => {
    const refusals: [string, ReturnType<typeof routeOffer>][] = [
      ['no nation', routeOffer({ ...base, nationId: null, shipment: held(), q: 3, r: 0 })],
      ['nothing picked', routeOffer({ ...base, shipment: null, q: 3, r: 0 })],
      ['carrier not placed', routeOffer({ ...base, shipment: held(), origin: null, q: 3, r: 0 })],
      ['off the map', routeOffer({ ...base, shipment: held(), q: 99, r: 99 })],
      ['already there', routeOffer({ ...base, shipment: held(), q: -3, r: 0 })],
      ['unknown tile', routeOffer({ ...base, shipment: held(), slot: 9, q: 3, r: 0 })],
    ];
    for (const [label, offer] of refusals) {
      expect(offer.ok, label).toBe(false);
      if (!offer.ok) expect(offer.status.message.length, label).toBeGreaterThan(10);
    }
  });

  it('tells a unit that cannot leave its planet so, when the target is another planet', () => {
    const offer = routeOffer({ ...base, shipment: held(), slot: 1, q: 1, r: 0 });
    expect(offer.ok).toBe(false);
    if (!offer.ok) expect(offer.status.message).toMatch(/cannot leave its planet/i);
  });

  it('gives a spacecraft a flight path to another planet, launching from its own and landing on the other', () => {
    const geometry = { boxSize: 60, planetRadius: 9 };
    const layout = { orientation: 'flat' as const, size: 1, origin: { x: 0, z: 0 } };
    const cross = {
      canLeavePlanet: true,
      ctx: {
        planets: { p0: { map, slot: 0, angle: 0 }, p1: { map, slot: 1, angle: 0 } },
        planetLayout: layout,
        travelGrid: buildTravelGrid(geometry, layout),
        geometry,
      },
    };
    const offer = routeOffer({ ...base, shipment: held(), slot: 1, q: 1, r: 0, cross });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    const steps = offer.choices[0].steps!;
    // Each step carries its cost so far: none spent at the start, the whole flight at the end.
    expect(steps[0]).toEqual({ p: 'p0', q: -3, r: 0, c: 0 });
    expect(steps.at(-1)).toEqual({ p: 'p1', q: 1, r: 0, c: offer.choices[0].cost });
    expect(steps.some((s) => s.p === null)).toBe(true); // it crossed the space between
    expect(offer.destination).toEqual({ planetId: 'p1', q: 1, r: 0 });
    // and the RPC carries the frame-tagged steps, not a one-planet stamp
    const args = routeShipmentArgs(7, offer.origin, offer.destination, offer.choices[0], null);
    expect(args.p_route).toEqual(steps);
  });
});

describe('routeOffer — open space, between the planets (founder, 2026-09-11)', () => {
  const geometry = { boxSize: 60, planetRadius: 9 };
  const layout = { orientation: 'flat' as const, size: 1, origin: { x: 0, z: 0 } };
  const travelGrid = buildTravelGrid(geometry, layout);
  const cross = (canLeavePlanet = true) => ({
    canLeavePlanet,
    ctx: {
      planets: { p0: { map, slot: 0, angle: 0 }, p1: { map, slot: 1, angle: 0 } },
      planetLayout: layout, travelGrid, geometry,
    },
  });
  const spot = travelGrid.fromWorld({ x: 0, z: 0 }); // the middle of the board: open space
  const base = {
    nationId: 'A', slot: -1, planets, map: null, domain: 'air' as const,
    tuning: T, speed: SPEED, intervalMs: INTERVAL, origin: { planetId: 'p0', q: -3, r: 0 },
  };

  it('parks a spacecraft out in open space — a flight that ends between the planets', () => {
    const offer = routeOffer({ ...base, shipment: held(), inSpace: true, q: spot.q, r: spot.r, cross: cross() });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    expect(offer.destination).toEqual({ planetId: null, q: spot.q, r: spot.r });
    const steps = offer.choices[0].steps!;
    const cost = offer.choices[0].cost;
    expect(steps[0]).toEqual({ p: 'p0', q: -3, r: 0, c: 0 });
    expect(steps.at(-1)).toEqual({ p: null, q: spot.q, r: spot.r, c: cost });
    // and the RPC ends the route on no planet
    const args = routeShipmentArgs(7, offer.origin, offer.destination, offer.choices[0], null);
    expect(args.p_dest_planet_id).toBeNull();
    expect(args.p_route.at(-1)).toEqual({ p: null, q: spot.q, r: spot.r, c: cost });
  });

  it('flies down again from where it is parked', () => {
    const offer = routeOffer({
      ...base, shipment: held(), origin: { planetId: null, q: spot.q, r: spot.r },
      slot: 1, map, q: 1, r: 0, cross: cross(),
    });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    expect(offer.choices[0].steps![0]).toEqual({ p: null, q: spot.q, r: spot.r, c: 0 });
    expect(offer.destination).toEqual({ planetId: 'p1', q: 1, r: 0 });
  });

  it('refuses a unit that cannot leave its planet, a spot already taken, and the spot it is on', () => {
    const grounded = routeOffer({ ...base, shipment: held(), inSpace: true, q: spot.q, r: spot.r, cross: cross(false) });
    expect(grounded.ok).toBe(false);
    if (!grounded.ok) expect(grounded.status.message).toMatch(/cannot leave its planet/i);

    const parked = carrier({ id: 77, type_key: 'Transport', planet_id: null, q: spot.q, r: spot.r });
    const taken = routeOffer({ ...base, shipment: held(), inSpace: true, q: spot.q, r: spot.r, cross: cross(), pieces: [parked] });
    expect(taken.ok).toBe(false);
    // One piece per cell of open space (20261216212000), in route_unit's sentence.
    if (!taken.ok) {
      expect(taken.status.message).toBe(
        'A Transport is already on that cell of open space. Only one piece can hold a cell of open space.',
      );
    }

    const same = routeOffer({
      ...base, shipment: held(), origin: { planetId: null, q: spot.q, r: spot.r },
      inSpace: true, q: spot.q, r: spot.r, cross: cross(),
    });
    expect(same.ok).toBe(false);
  });

  it('two carriers parked side by side out there can hand cargo over — space is a place like any other', () => {
    const a = carrier({ id: 60, type_key: 'Transport', type_id: 1, planet_id: null, q: spot.q, r: spot.r });
    const b = carrier({ id: 61, type_key: 'Transport', type_id: 2, planet_id: null, q: spot.q + 1, r: spot.r });
    const onPlanet = carrier({ id: 62, type_key: 'Transport', type_id: 3, planet_id: 'p0', q: spot.q, r: spot.r + 1 });
    expect(deliveryTargets(a, { q: spot.q, r: spot.r }, [a, b, onPlanet], new Set(['Transport'])).map((t) => t.id)).toEqual([61]);
  });
});

describe('a flyer crossing its OWN planet is not a flight', () => {
  // The regression the founder hit: one-planet routes gained steps (to carry the water marks),
  // the board read "has steps" as "is an interplanetary flight", and drew them in world space —
  // so the line swept round with the turning planet instead of lying on the ground where clicked.
  const base = {
    nationId: 'A', slot: 0, planets, map, domain: 'air' as const,
    tuning: T, speed: SPEED, intervalMs: INTERVAL, origin: { planetId: 'p0', q: -3, r: 0 },
  };

  it('offers a route to the clicked cell, with every step on the one planet', () => {
    const offer = routeOffer({ ...base, shipment: held(), q: 3, r: 0 });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    expect(offer.destination).toEqual({ planetId: 'p0', q: 3, r: 0 });

    const steps = offer.choices[0].steps!;
    expect(steps.length).toBeGreaterThan(1);
    expect(steps.every((x) => x.p === 'p0')).toBe(true);
    expect(leavesPlanet(steps)).toBe(false);          // ...so the board draws it ON the tile
    expect(steps.at(-1)).toMatchObject({ q: 3, r: 0 }); // and it reaches where we clicked
  });

  it('is told apart from a real flight, which does leave', () => {
    const geometry = { boxSize: 60, planetRadius: 9 };
    const layout = { orientation: 'flat' as const, size: 1, origin: { x: 0, z: 0 } };
    const cross = {
      canLeavePlanet: true,
      ctx: {
        planets: { p0: { map, slot: 0, angle: 0 }, p1: { map, slot: 1, angle: 0 } },
        planetLayout: layout, travelGrid: buildTravelGrid(geometry, layout), geometry,
      },
    };
    const offer = routeOffer({ ...base, shipment: held(), slot: 1, q: 1, r: 0, cross });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    expect(leavesPlanet(offer.choices[0].steps!)).toBe(true);
  });
});

describe('where a journey may END, by domain (founder, 2026-11-29)', () => {
  // Half land, half sea: q >= 2 is ocean.
  const coast: PlanetMap = loadPlanetMap({
    planetId: 'p0',
    tiles: hexesInRange(5).map(({ q, r }) => ({
      q, r, height: 0, layer: 0, type: (q >= 2 ? 'ocean' : 'plain') as TerrainType,
    })),
  });
  const base = {
    nationId: 'A', slot: 0, planets, map: coast,
    tuning: T, speed: SPEED, intervalMs: INTERVAL,
  };

  it('a FLYER may cross water but not land on it', () => {
    const onSea = routeOffer({ ...base, domain: 'air', origin: { planetId: 'p0', q: -3, r: 0 }, shipment: held(), q: 3, r: 0 });
    expect(onSea.ok).toBe(false);
    if (!onSea.ok) expect(onSea.status.message).toMatch(/land on water/i);

    const onLand = routeOffer({ ...base, domain: 'air', origin: { planetId: 'p0', q: -3, r: 0 }, shipment: held(), q: 1, r: 0 });
    expect(onLand.ok).toBe(true);
  });

  it('a BOAT may stop only on water — the opposite rule', () => {
    // "boats/barges are ONLY allowed on water"
    const onLand = routeOffer({ ...base, domain: 'sea', origin: { planetId: 'p0', q: 3, r: 0 }, shipment: held(), q: 0, r: 0 });
    expect(onLand.ok).toBe(false);
    if (!onLand.ok) expect(onLand.status.message).toMatch(/only stop on water/i);

    const atSea = routeOffer({ ...base, domain: 'sea', origin: { planetId: 'p0', q: 2, r: 0 }, shipment: held(), q: 4, r: 0 });
    expect(atSea.ok).toBe(true);
  });

  it('a TRUCK is refused water, as it always was', () => {
    const offer = routeOffer({ ...base, domain: 'surface', origin: { planetId: 'p0', q: -3, r: 0 }, shipment: held(), q: 3, r: 0 });
    expect(offer.ok).toBe(false);
  });

  it('marks only the steps the TRAVELLER may not stop on', () => {
    const lake: PlanetMap = loadPlanetMap({
      planetId: 'p0',
      tiles: hexesInRange(5).map(({ q, r }) => ({
        q, r, height: 0, layer: 0, type: (q === 0 ? 'ocean' : 'plain') as TerrainType,
      })),
    });
    // A flyer crossing the lake: the water steps are marked, the destination is not.
    const flight = routeOffer({ ...base, map: lake, domain: 'air', origin: { planetId: 'p0', q: -3, r: 0 }, shipment: held(), q: 3, r: 0 });
    expect(flight.ok).toBe(true);
    if (!flight.ok) return;
    const steps = flight.choices[0].steps!;
    expect(steps.some((x) => x.w)).toBe(true);
    expect(steps[steps.length - 1].w).toBeFalsy();

    // A BOAT's route is all water, and it may rest anywhere on it — so nothing is marked, or it
    // could never arrive at all.
    const voyage = routeOffer({ ...base, domain: 'sea', origin: { planetId: 'p0', q: 2, r: 0 }, shipment: held(), q: 4, r: 0 });
    expect(voyage.ok).toBe(true);
    if (!voyage.ok) return;
    expect(voyage.choices[0].steps!.some((x) => x.w)).toBe(false);
  });
});

describe('adjacentStructure — naming where a route ENDS (founder, 2026-11-29)', () => {
  const factory = carrier({ kind: 'facility', id: 9, type_key: 'Tier IV Factory', type_id: 2, planet_id: 'p0', q: 7, r: 1 });
  const truck = carrier({ id: 50, planet_id: 'p0', q: 6, r: 2 });

  it('finds the building a vehicle will be parked next to', () => {
    // A route ends BESIDE a building, never on it, so (6,2) next to the factory at (7,1) is the
    // cell a delivery to that factory actually goes to — and it must be named for the factory.
    expect(adjacentStructure([factory, truck], 'p0', { q: 6, r: 2 })?.type_key).toBe('Tier IV Factory');
  });

  it('is null for a cell that really is on its own, and ignores vehicles and other planets', () => {
    expect(adjacentStructure([factory], 'p0', { q: 0, r: 0 })).toBeNull();
    expect(adjacentStructure([truck], 'p0', { q: 6, r: 1 })).toBeNull();        // a truck is not a place
    expect(adjacentStructure([factory], 'p1', { q: 6, r: 2 })).toBeNull();      // a different planet
  });

  it('does not count the cell itself — that is a route that never happens', () => {
    expect(adjacentStructure([factory], 'p0', { q: 7, r: 1 })).toBeNull();
  });
});

describe('routeShipmentArgs', () => {
  it('builds the RPC call, stamping every step with its planet', () => {
    const offer = routeOffer({
      nationId: 'A', slot: 0, planets, map, domain: 'surface', tuning: T, speed: SPEED,
      intervalMs: INTERVAL, origin: { planetId: 'p0', q: -3, r: 0 }, shipment: held(), q: 3, r: 0,
    });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;

    const args = routeShipmentArgs(7001, offer.origin, offer.destination, offer.choices[0], 'B');
    expect(args.p_shipment_id).toBe(7001);
    expect(args.p_origin_q).toBe(-3);
    expect(args.p_dest_q).toBe(3);
    expect(args.p_destination_nation).toBe('B');
    // The client PRICES the journey because only it knows terrain cost; the server turns that
    // into a position on the interval counter.
    expect(args.p_intervals).toBe(offer.choices[0].intervals);
    expect(args.p_intervals).toBeGreaterThan(0);
    // The endpoints the SQL validates must line up, or route_shipment refuses the call.
    expect(args.p_route[0]).toEqual({ p: 'p0', q: -3, r: 0, c: 0 });
    expect(args.p_route.at(-1)).toEqual({ p: 'p0', q: 3, r: 0, c: offer.choices[0].cost });
    for (const step of args.p_route) expect(step.p).toBe('p0');
  });

  it('a choice built without steps still sends a cost on every step — evenly spaced cells', () => {
    const args = routeShipmentArgs(
      1, { planetId: 'p0', q: 0, r: 0 }, { planetId: 'p0', q: 2, r: 0 },
      { cells: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }], cost: 2, intervals: 0.2 },
    );
    expect(args.p_route.map((s) => s.c)).toEqual([0, 1, 2]);
  });

  it('defaults to no receiving nation — a bare cell needs none', () => {
    const args = routeShipmentArgs(
      1, { planetId: 'p0', q: 0, r: 0 }, { planetId: 'p0', q: 1, r: 0 },
      { cells: [{ q: 0, r: 0 }, { q: 1, r: 0 }], cost: 1, intervals: 100 },
    );
    expect(args.p_destination_nation).toBeNull();
  });

  it('hands the server the trip length in INTERVALS, not a moment in the day', () => {
    // Game time: the server adds this to its own counter, so a pause or a change of pace cannot
    // make the trip longer or shorter than the player was quoted (founder, 2026-11-29).
    const args = routeShipmentArgs(
      1, { planetId: 'p0', q: 0, r: 0 }, { planetId: 'p0', q: 1, r: 0 },
      { cells: [{ q: 0, r: 0 }, { q: 1, r: 0 }], cost: 1, intervals: 1.5 },
    );
    expect(args.p_intervals).toBe(1.5);
  });
});


describe('adjacentCarriers — the loading rule', () => {
  const CARRIERS = new Set(['Truck', 'Barge']);
  const warehouse: RouteCell = { planetId: 'p0', q: 0, r: 0 };
  const unit = (over: Partial<BoardPieceRow>): BoardPieceRow =>
    ({ kind: 'unit', id: 1, nation: 'A', type_key: 'Truck', planet_id: 'p0', q: 1, r: 0, layer: 0, ...over });

  it('offers only carriers standing on a neighbouring cell', () => {
    const pieces = [
      unit({ id: 1, q: 1, r: 0 }),   // neighbour
      unit({ id: 2, q: 0, r: -1 }),  // neighbour
      unit({ id: 3, q: 3, r: 0 }),   // two cells away — cannot reach over the fence
    ];
    expect(adjacentCarriers(warehouse, pieces, 'A', CARRIERS).map((p) => p.id)).toEqual([1, 2]);
  });

  it('does NOT count a unit standing on the facility itself', () => {
    expect(adjacentCarriers(warehouse, [unit({ q: 0, r: 0 })], 'A', CARRIERS)).toEqual([]);
  });

  it('excludes other nations, other planets, and units that cannot carry cargo', () => {
    const pieces = [
      unit({ id: 1, nation: 'B' }),
      unit({ id: 2, planet_id: 'p1' }),
      unit({ id: 3, type_key: 'Tank' }),
      unit({ id: 4, kind: 'facility' }),
    ];
    expect(adjacentCarriers(warehouse, pieces, 'A', CARRIERS)).toEqual([]);
    expect(adjacentCarriers(warehouse, pieces, null, CARRIERS)).toEqual([]);
  });

  it('reads the carrier set from the DB flag, never from the type name', () => {
    const pieces = [unit({ id: 1, type_key: 'Convoy' })];
    expect(adjacentCarriers(warehouse, pieces, 'A', CARRIERS)).toEqual([]);
    expect(adjacentCarriers(warehouse, pieces, 'A', new Set(['Convoy'])).map((p) => p.id)).toEqual([1]);
  });
});

describe('shippableOrigins', () => {
  it('is this nation’s structures — units are carriers, not senders', () => {
    const pieces: BoardPieceRow[] = [
      { kind: 'facility', id: 1, nation: 'A', type_key: 'Tier I Factory', planet_id: 'p0', q: 0, r: 0, layer: 0 },
      { kind: 'settlement', id: 2, nation: 'A', type_key: 'Town', planet_id: 'p0', q: 1, r: 0, layer: 0 },
      { kind: 'unit', id: 3, nation: 'A', type_key: 'Truck', planet_id: 'p0', q: 2, r: 0, layer: 0 },
      { kind: 'facility', id: 4, nation: 'B', type_key: 'Mine', planet_id: 'p0', q: 3, r: 0, layer: 0 },
    ];
    expect(shippableOrigins(pieces, 'A').map((p) => p.id)).toEqual([1, 2]);
    expect(shippableOrigins(pieces, null)).toEqual([]);
  });
});


describe('ownTypeId — the id the shipment RPCs actually want', () => {
  const own = {
    units: [{ global_id: 13, type_id: 2 }, { global_id: 14, type_id: 3 }],
    facilities: [{ global_id: 4, type_id: 2 }],
    settlements: [{ global_id: 4, type_id: 1 }],
  };

  it('maps the board id to the per-type number — the founder’s “Truck #13” is Truck 2', () => {
    expect(ownTypeId('unit', 13, own)).toBe(2);
    expect(ownTypeId('facility', 4, own)).toBe(2);
  });

  it('keeps the tables apart — a global_id is only unique within its own table', () => {
    expect(ownTypeId('settlement', 4, own)).toBe(1);
  });

  it('is null for a piece that is not this nation’s, rather than a wrong number', () => {
    expect(ownTypeId('unit', 99, own)).toBeNull();
    expect(ownTypeId('asteroid', 13, own)).toBeNull();
  });
});

describe('parseShipmentId', () => {
  it('reads the id out of create_shipment’s success answer', () => {
    expect(parseShipmentId('SUCCESS: shipment 42 created')).toBe(42);
    expect(parseShipmentId('SUCCESS: shipment 7001 created')).toBe(7001);
  });

  it('returns null for anything it cannot read, rather than a wrong id', () => {
    expect(parseShipmentId('CRITICAL ERROR: Access Denied: Nation mismatch.')).toBeNull();
    expect(parseShipmentId('')).toBeNull();
    expect(parseShipmentId(null)).toBeNull();
    expect(parseShipmentId('SUCCESS: created')).toBeNull();
  });
});


describe('blockedCells — buildings are solid, vehicles are not', () => {
  const at = (kind: BoardPieceRow['kind'], id: number, q: number, r: number, over: Partial<BoardPieceRow> = {}): BoardPieceRow =>
    ({ kind, id, nation: 'A', type_key: 'X', planet_id: 'p0', q, r, layer: 0, ...over });

  it('blocks structures and lets vehicles share ground', () => {
    const blocked = blockedCells([at('facility', 1, 1, 0), at('settlement', 2, 2, 0), at('unit', 3, 3, 0)], 'p0');
    expect([...blocked].sort()).toEqual(['1,0', '2,0']);
  });

  it('blocks EVERY nation’s buildings — a rival’s town is as solid as your own', () => {
    const blocked = blockedCells([at('facility', 1, 1, 0, { nation: 'B' })], 'p0');
    expect(blocked.has('1,0')).toBe(true);
  });

  it('ignores other planets and unplaced rows', () => {
    const blocked = blockedCells(
      [at('facility', 1, 1, 0, { planet_id: 'p1' }), at('facility', 2, 0, 0, { q: null })],
      'p0',
    );
    expect(blocked.size).toBe(0);
  });

  it('spares the endpoints, so a convoy can leave a warehouse and arrive at one', () => {
    const pieces = [at('facility', 1, 0, 0), at('facility', 2, 5, 0), at('facility', 3, 2, 0)];
    const blocked = blockedCells(pieces, 'p0', [{ planetId: 'p0', q: 0, r: 0 }, { planetId: 'p0', q: 5, r: 0 }]);
    expect(blocked.has('0,0')).toBe(false);
    expect(blocked.has('5,0')).toBe(false);
    expect(blocked.has('2,0')).toBe(true);
  });
});

describe('routeOffer — routing around buildings', () => {
  const base = {
    nationId: 'A', slot: 0, planets, map, domain: 'surface' as const,
    tuning: T, speed: SPEED, intervalMs: INTERVAL,
    origin: { planetId: 'p0', q: -3, r: 0 },
  };
  const wall = (): BoardPieceRow[] =>
    // A line of warehouses across r=0, leaving the route to go around.
    [-1, 0, 1].map((r, i) => ({
      kind: 'facility' as const, id: i + 1, nation: 'B', type_key: 'Depot',
      planet_id: 'p0', q: 0, r, layer: 0,
    }));

  it('does not drive through a building', () => {
    const offer = routeOffer({ ...base, shipment: held(), q: 3, r: 0, pieces: wall() });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    const blocked = new Set(['0,-1', '0,0', '0,1']);
    for (const choice of offer.choices) {
      for (const c of choice.cells) expect(blocked.has(`${c.q},${c.r}`)).toBe(false);
    }
  });

  it('still drives over other vehicles', () => {
    const trucks: BoardPieceRow[] = [{ kind: 'unit', id: 9, nation: 'B', type_key: 'Truck', planet_id: 'p0', q: 0, r: 0, layer: 0 }];
    const offer = routeOffer({ ...base, shipment: held(), q: 3, r: 0, pieces: trucks });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    // The straight line through (0,0) is available, so the cheapest route takes it.
    expect(offer.choices[0].cells.some((c) => c.q === 0 && c.r === 0)).toBe(true);
  });

  it('parks BESIDE a building, never on it — a click on a factory means "go to it"', () => {
    const depotAtGoal: BoardPieceRow[] = [{ kind: 'facility', id: 1, nation: 'B', type_key: 'Depot', planet_id: 'p0', q: 3, r: 0, layer: 0 }];
    const offer = routeOffer({ ...base, shipment: held(), q: 3, r: 0, pieces: depotAtGoal });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    const end = offer.choices[0].cells.at(-1)!;
    // One step from the depot, on the near side: the cheapest free neighbour, not just any.
    expect(Math.max(Math.abs(end.q - 3), Math.abs(end.r), Math.abs(end.q - 3 + end.r))).toBe(1);
    expect(end).toEqual({ q: 2, r: 0 });
    expect(offer.destination).toEqual({ planetId: 'p0', q: 2, r: 0 });
    expect(offer.beside?.id).toBe(1);
    for (const c of offer.choices) for (const cell of c.cells) expect(cell).not.toEqual({ q: 3, r: 0 });
  });

  it('prefers a cell beside the building that no other vehicle is parked on', () => {
    const pieces: BoardPieceRow[] = [
      { kind: 'facility', id: 1, nation: 'B', type_key: 'Depot', planet_id: 'p0', q: 3, r: 0, layer: 0 },
      { kind: 'unit', id: 9, nation: 'B', type_key: 'Truck', planet_id: 'p0', q: 2, r: 0, layer: 0 },
    ];
    const offer = routeOffer({ ...base, shipment: held(), q: 3, r: 0, pieces });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    expect(offer.destination).not.toEqual({ planetId: 'p0', q: 2, r: 0 });
  });

  it('says so when the unit is already next to the building', () => {
    const depot: BoardPieceRow[] = [{ kind: 'facility', id: 1, nation: 'A', type_key: 'Depot', planet_id: 'p0', q: -2, r: 0, layer: 0 }];
    const offer = routeOffer({ ...base, shipment: held(), q: -2, r: 0, pieces: depot });
    expect(offer.ok).toBe(false);
    if (!offer.ok) expect(offer.status.message).toMatch(/already next to/i);
  });

  it('says buildings may be in the way when nothing gets through', () => {
    // Seal the destination in on all six sides.
    const sealed: BoardPieceRow[] = [
      [4, 0], [2, 0], [3, -1], [3, 1], [4, -1], [2, 1],
    ].map(([q, r], i) => ({
      kind: 'facility' as const, id: i + 1, nation: 'B', type_key: 'Depot',
      planet_id: 'p0', q, r, layer: 0,
    }));
    const offer = routeOffer({ ...base, shipment: held(), q: 3, r: 0, pieces: sealed });
    expect(offer.ok).toBe(false);
    if (!offer.ok) expect(offer.status.message).toMatch(/buildings/i);
  });
});

describe('delivery — unload next door, to anyone', () => {
  const truck: BoardPieceRow = { kind: 'unit', id: 13, nation: 'A', type_key: 'Truck', planet_id: 'p0', q: 0, r: 0, layer: 0, type_id: 2 };
  const beside = (over: Partial<BoardPieceRow> = {}): BoardPieceRow => ({
    kind: 'facility', id: 4, nation: 'A', type_key: 'Tier I Factory', planet_id: 'p0', q: 1, r: 0, layer: 0, type_id: 2, ...over,
  });
  const HAULERS = new Set(['Truck']);

  it('offers any neighbouring building, town or carrier — any nation’s — but not itself or a tank', () => {
    const pieces = [
      truck,
      beside(),
      beside({ kind: 'settlement', id: 5, type_key: 'Town', q: 0, r: 1, nation: 'B', type_id: 1 }),
      beside({ kind: 'unit', id: 77, type_key: 'Truck', q: -1, r: 0, nation: 'B', type_id: 5 }),
      beside({ kind: 'unit', id: 78, type_key: 'Tank', q: 0, r: -1, type_id: 1 }),
      beside({ id: 6, q: 3, r: 0 }),                // not a neighbour
      beside({ id: 7, planet_id: 'p1' }),           // another planet
      beside({ id: 8, q: 1, r: -1, type_id: null }), // no number: cannot be addressed
    ];
    expect(deliveryTargets(truck, { q: 0, r: 0 }, pieces, HAULERS).map((p) => `${p.kind}:${p.id}`))
      .toEqual(['facility:4', 'settlement:5', 'unit:77']);
  });

  // Founder, 2026-12-17: "the launcher should not be able to store anything".
  it('never offers a building that stores nothing, such as a Launcher', () => {
    const pieces = [truck, beside(), beside({ id: 9, type_key: 'Launcher', q: 0, r: 1 })];
    expect(deliveryTargets(truck, { q: 0, r: 0 }, pieces, HAULERS, new Set(['Launcher'])).map((p) => `${p.kind}:${p.id}`))
      .toEqual(['facility:4']);
  });

  it('draws a line from the truck’s shipments in turn, addressed by type_id AND nation', () => {
    const ships = [
      shipRow({ shipment_id: 9, unit_id: 13, cargo: [{ resource: 'Copper', amount: 2 }] }),
      shipRow({ shipment_id: 4, unit_id: 13, cargo: [{ resource: 'Copper', amount: 1 }] }),
    ];
    expect(deliveryCalls(ships, [{ resource: 'Copper', amount: 3 }], beside({ nation: 'B', type_id: 7 }))).toEqual({
      ok: true,
      calls: [
        { p_shipment_id: 4, p_resource: 'Copper', p_amount: 1, p_destination_id: 7, p_destination_type: 'Tier I Factory', p_destination_nation: 'B' },
        { p_shipment_id: 9, p_resource: 'Copper', p_amount: 2, p_destination_id: 7, p_destination_type: 'Tier I Factory', p_destination_nation: 'B' },
      ],
    });
  });

  it('refuses more than is aboard, and an empty delivery', () => {
    expect(deliveryCalls([shipRow({ cargo: [{ resource: 'Copper', amount: 1 }] })], [{ resource: 'Copper', amount: 2 }], beside()))
      .toEqual({ ok: false, message: 'Only 1 Copper aboard.' });
    expect(deliveryCalls([shipRow({})], [], beside()).ok).toBe(false);
  });

  it('sums what is aboard across a truck’s shipments', () => {
    expect(cargoOf([
      shipRow({ cargo: [{ resource: 'Copper', amount: 1 }] }),
      shipRow({ shipment_id: 2, cargo: [{ resource: 'Copper', amount: 2 }, { resource: 'Gold', amount: 1 }] }),
    ])).toEqual([{ resource: 'Copper', amount: 3 }, { resource: 'Gold', amount: 1 }]);
  });
});

describe('a flyer goes DIRECT (founder, 2026-11-30)', () => {
  // "flyers should descend directly to destination cell, no taxiing or on-ground travel at all."
  // A flight is the straight line of cells between the two ends and nothing else: no road to
  // follow, no buildings to go round, no planet surface to crawl across at either end.
  const geometry = { boxSize: 60, planetRadius: 9 };
  const layout = { orientation: 'flat' as const, size: 1, origin: { x: 0, z: 0 } };
  const travelGrid = buildTravelGrid(geometry, layout);
  const cross = {
    canLeavePlanet: true,
    ctx: {
      planets: { p0: { map, slot: 0, angle: 0 }, p1: { map, slot: 1, angle: 0 } },
      planetLayout: layout,
      travelGrid,
      geometry,
    },
  };
  const base = {
    nationId: 'A', slot: 0, planets, map, domain: 'air' as const,
    tuning: T, speed: SPEED, intervalMs: INTERVAL, origin: { planetId: 'p0', q: -3, r: 0 },
  };

  it('crosses its own planet in a straight line, one cell per hex of it', () => {
    const offer = routeOffer({ ...base, shipment: held(), q: 3, r: 0 });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    const cells = offer.choices[0].cells;
    expect(cells).toHaveLength(axialDistance({ q: -3, r: 0 }, { q: 3, r: 0 }) + 1);
    for (let i = 1; i < cells.length; i += 1) expect(axialDistance(cells[i - 1], cells[i])).toBe(1);
    expect(offer.choices[0].cost).toBe(cells.length - 1);
  });

  it('offers ONE route, because a straight line has no alternatives', () => {
    const offer = routeOffer({ ...base, shipment: held(), q: 3, r: 0, count: 3 });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    expect(offer.choices).toHaveLength(1);
  });

  it('flies straight OVER a building instead of going round it', () => {
    const wall: BoardPieceRow[] = [-1, 0, 1].map((r, i) => ({
      kind: 'facility' as const, id: i + 1, nation: 'B', type_key: 'Depot',
      planet_id: 'p0', q: 0, r, layer: 0,
    }));
    const air = routeOffer({ ...base, shipment: held(), q: 3, r: 0, pieces: wall });
    expect(air.ok).toBe(true);
    if (!air.ok) return;
    expect(air.choices[0].cells.some((c) => c.q === 0 && c.r === 0)).toBe(true);

    // ...while a truck still has to drive round it.
    const road = routeOffer({ ...base, domain: 'surface', shipment: held(), q: 3, r: 0, pieces: wall });
    expect(road.ok).toBe(true);
    if (!road.ok) return;
    expect(road.choices[0].cells.some((c) => c.q === 0 && c.r === 0)).toBe(false);
  });

  it('crosses the destination planet in the AIR and touches down once, where clicked', () => {
    const offer = routeOffer({ ...base, shipment: held(), slot: 1, q: 1, r: 0, cross });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    const steps = offer.choices[0].steps!;
    expect(steps[0]).toEqual({ p: 'p0', q: -3, r: 0, c: 0 });
    expect(steps.at(-1)).toMatchObject({ p: 'p1', q: 1, r: 0 });
    // The old route reached the RIM of the destination planet and then travelled its surface cell
    // by cell to the clicked one — about nine steps of taxiing, 60% of a whole trip spent on the
    // two planets. The line still passes over cells of p1, but every one of them is marked mid-air:
    // waypoints to hover at if paused, not ground the craft drives along.
    const onP1 = steps.filter((x) => x.p === 'p1');
    expect(onP1.length).toBeGreaterThan(1);
    for (const step of onP1.slice(0, -1)) expect(step.a).toBe(true);
    expect(onP1.at(-1)!.a).toBeFalsy();
  });

  it('marks every step between the ends as mid-air, so a pause leaves it hovering', () => {
    const offer = routeOffer({ ...base, shipment: held(), slot: 1, q: 1, r: 0, cross });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    const steps = offer.choices[0].steps!;
    expect(steps.length).toBeGreaterThan(2);
    expect(steps[0].a).toBeFalsy();                  // it takes off from the ground
    expect(steps.at(-1)!.a).toBeFalsy();             // and lands on it
    for (const step of steps.slice(1, -1)) expect(step.a).toBe(true);
  });

  it('starts in the air when the craft is ALREADY in the air — a re-route mid-flight', () => {
    // The same rule as resuming a pause: it must not drop to the ground to set off again.
    const offer = routeOffer({ ...base, shipment: held(), q: 3, r: 0, airborne: true });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    expect(offer.choices[0].steps![0].a).toBe(true);

    const flight = routeOffer({ ...base, shipment: held(), slot: 1, q: 1, r: 0, cross, airborne: true });
    expect(flight.ok).toBe(true);
    if (!flight.ok) return;
    expect(flight.choices[0].steps![0].a).toBe(true);
  });

  it('a truck is untouched by any of this: still a road, still three of them', () => {
    const offer = routeOffer({ ...base, domain: 'surface', shipment: held(), q: 3, r: 0, count: 3 });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    expect(offer.choices.length).toBeGreaterThan(1);
    expect(offer.choices[0].steps!.every((x) => !x.a)).toBe(true);
  });
});

describe('every route step carries its cost so far, c (MILITARY_GEOMETRY.md C3)', () => {
  // Q4, founder 2026-12-15: routes record per-step timing, so the server can find a moving piece
  // exactly where the board draws it — and the board stops recomputing costs from the map.
  const mixed: PlanetMap = loadPlanetMap({
    planetId: 'p0',
    tiles: hexesInRange(5).map(({ q, r }) => ({
      q, r, height: 0, layer: 0, type: (q === 0 ? 'forest' : 'plain') as TerrainType,
    })),
  });
  const base = {
    nationId: 'A', slot: 0, planets, tuning: T, speed: SPEED, intervalMs: INTERVAL,
    origin: { planetId: 'p0', q: -3, r: 0 },
  };
  const rising = (cs: (number | undefined)[]) => {
    expect(cs.every((c) => typeof c === 'number' && Number.isFinite(c))).toBe(true);
    for (let j = 1; j < cs.length; j += 1) expect(cs[j]!).toBeGreaterThan(cs[j - 1]!);
  };

  it('a road: 0 at the start, the route’s price at the end, terrain cost in between', () => {
    const offer = routeOffer({ ...base, map: mixed, domain: 'surface', shipment: held(), q: 3, r: 0, count: 3 });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    for (const choice of offer.choices) {
      const cs = choice.steps!.map((s) => s.c);
      expect(cs).toHaveLength(choice.cells.length);
      expect(cs[0]).toBe(0);
      expect(cs.at(-1)).toBeCloseTo(choice.cost, 12);
      rising(cs);
    }
    // The forest column costs more to enter than the plain around it, so the steps are NOT even:
    // that is the whole point of storing them.
    const best = offer.choices[0];
    const gaps = best.steps!.slice(1).map((s, j) => s.c! - best.steps![j].c!);
    expect(new Set(gaps).size).toBeGreaterThan(1);
  });

  it('a flyer across its own planet: one per cell of its straight line', () => {
    const offer = routeOffer({ ...base, map, domain: 'air', shipment: held(), q: 3, r: 0 });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    expect(offer.choices[0].steps!.map((s) => s.c)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('a flight between planets: its cost spread along the line where each waypoint lies', () => {
    const geometry = { boxSize: 60, planetRadius: 9 };
    const layout = { orientation: 'flat' as const, size: 1, origin: { x: 0, z: 0 } };
    const cross = {
      canLeavePlanet: true,
      ctx: {
        planets: { p0: { map, slot: 0, angle: 0 }, p1: { map, slot: 1, angle: 0 } },
        planetLayout: layout,
        travelGrid: buildTravelGrid(geometry, layout),
        geometry,
      },
    };
    const offer = routeOffer({ ...base, map, domain: 'air', shipment: held(), slot: 1, q: 1, r: 0, cross });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    const { steps, cost } = offer.choices[0];
    const cs = steps!.map((s) => s.c);
    expect(cs[0]).toBe(0);
    expect(cs.at(-1)).toBe(cost);
    rising(cs);
  });
});

describe('routeOffer — bridges (founder, 2026-12-24)', () => {
  // A river two cells wide (q = 0, 1) splits the planet; a truck stands on the west bank.
  const river: PlanetMap = loadPlanetMap({
    planetId: 'p0',
    tiles: hexesInRange(5).map(({ q, r }) => ({
      q, r, height: 0, layer: 0, type: (q === 0 || q === 1 ? 'ocean' : 'plain') as TerrainType,
    })),
  });
  const base = {
    nationId: 'A', slot: 0, planets, map: river, domain: 'surface' as const,
    tuning: T, speed: SPEED, intervalMs: INTERVAL,
    origin: { planetId: 'p0', q: -3, r: 0 },
  };
  const section = (id: number, q: number, nation = 'B'): BoardPieceRow => ({
    kind: 'facility', id, nation, type_key: 'Bridge', planet_id: 'p0', q, r: 0, layer: 0, facing: 30,
  });
  const DOMAINS: Record<string, string> = { Truck: 'surface', Barge: 'sea' };
  const domainOf = (t: string | null) => (t ? DOMAINS[t] ?? null : null);

  it('with no bridge a truck has no way across', () => {
    const offer = routeOffer({ ...base, shipment: held(), q: 3, r: 0, pieces: [carrier()] });
    expect(offer.ok).toBe(false);
  });

  it('drives across anyone\'s finished bridge, over both its sections', () => {
    const pieces = [carrier(), section(1, 0), section(2, 1)];
    const offer = routeOffer({ ...base, shipment: held(), q: 3, r: 0, pieces, domainOf });
    expect(offer.ok).toBe(true);
    if (!offer.ok) return;
    const cells = offer.choices[0]!.steps!.map((s) => `${s.q},${s.r}`);
    expect(cells).toContain('0,0');
    expect(cells).toContain('1,0');
  });

  it('may be sent to stop ON the deck — the bridge is not a building to park beside', () => {
    const pieces = [carrier(), section(1, 0), section(2, 1)];
    const offer = routeOffer({ ...base, shipment: held(), q: 0, r: 0, pieces, domainOf });
    expect(offer.ok).toBe(true);
    if (offer.ok) expect(offer.destination).toEqual({ planetId: 'p0', q: 0, r: 0 });
  });

  it('a boat beneath the deck does not stop a truck stopping on it', () => {
    const barge: BoardPieceRow = { kind: 'unit', id: 77, nation: 'B', type_key: 'Barge', planet_id: 'p0', q: 0, r: 0, layer: 0 };
    const pieces = [carrier(), section(1, 0), section(2, 1), barge];
    const offer = routeOffer({ ...base, shipment: held(), q: 0, r: 0, pieces, domainOf });
    expect(offer.ok).toBe(true);
  });

  it('an unfinished bridge carries nothing', () => {
    const pieces = [carrier(), section(1, 0)];
    const offer = routeOffer({ ...base, shipment: held(), q: 3, r: 0, pieces, domainOf });
    expect(offer.ok).toBe(false);
  });
});
