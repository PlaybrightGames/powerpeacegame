// Pure summarising rules behind the permanent operations sidebar.
import { describe, it, expect } from 'vitest';
import type { Facility, Order, Shipment } from '../../types';
import {
  activeShipments,
  capped,
  constructionOrders,
  countLabel,
  intervalsLabel,
} from './operationsSummary';

function shipment(over: Partial<Shipment> & { shipment_id: number }): Shipment {
  return {
    origin_nation: 'A',
    unit_id: 1,
    unit_type: 1,
    resource: 'Steel',
    destination: 'B',
    amount: 10,
    notes: '',
    departed_at: null,
    ...over,
  } as Shipment;
}

function order(over: Partial<Order> & { order_id: number }): Order {
  return {
    intervals_remaining: 1,
    nation_id: 'A',
    facility_id: 100,
    piece_type: 'Tank',
    ...over,
  } as Order;
}

function facility(over: Partial<Facility> & { global_id: number }): Facility {
  return { facility_type: 'Factory', type_id: 3, ...over } as Facility;
}

describe('activeShipments', () => {
  it('returns nothing for missing data rather than throwing', () => {
    expect(activeShipments(undefined, [])).toEqual([]);
    expect(activeShipments(null, [])).toEqual([]);
    expect(activeShipments([], [])).toEqual([]);
    // A missing manifest must degrade, not throw — cargo and journey arrive as two
    // separate realtime tables and can briefly be out of step.
    expect(activeShipments([], undefined)).toEqual([]);
  });

  it('summarises the whole manifest, not one resource', () => {
    const items = [
      { id: 1, shipment_id: 7, resource: 'Fuel', amount: 4, created_at: '' },
      { id: 2, shipment_id: 7, resource: 'Steel', amount: 10, created_at: '' },
    ];
    expect(activeShipments([shipment({ shipment_id: 7, destination: 'C' })], items)).toEqual([
      { id: 7, cargo: '4 Fuel, 10 Steel', destination: 'C' },
    ]);
  });

  it('shows a shipment whose cargo has all been delivered as empty, not blank', () => {
    expect(activeShipments([shipment({ shipment_id: 8, destination: 'C' })], [])).toEqual([
      { id: 8, cargo: 'empty', destination: 'C' },
    ]);
  });

  it('puts the most recent departure first', () => {
    const rows = activeShipments([
      shipment({ shipment_id: 1, departed_at: '2026-08-17T10:00:00Z' }),
      shipment({ shipment_id: 2, departed_at: '2026-08-17T12:00:00Z' }),
      shipment({ shipment_id: 3, departed_at: '2026-08-17T11:00:00Z' }),
    ], []);
    expect(rows.map(r => r.id)).toEqual([2, 3, 1]);
  });

  it('keeps shipments with no departure timestamp, sorted last', () => {
    // `departed_at` is null on rows created before that column existed. Dropping them would
    // hide real cargo from the player — worse than showing it in an odd position.
    const rows = activeShipments([
      shipment({ shipment_id: 1, departed_at: null }),
      shipment({ shipment_id: 2, departed_at: '2026-08-17T12:00:00Z' }),
    ], []);
    expect(rows.map(r => r.id)).toEqual([2, 1]);
  });

  it('falls back to newest id when timestamps are missing or unparseable', () => {
    const rows = activeShipments([
      shipment({ shipment_id: 1 }),
      shipment({ shipment_id: 9, departed_at: 'not-a-date' }),
      shipment({ shipment_id: 4 }),
    ], []);
    expect(rows.map(r => r.id)).toEqual([9, 4, 1]);
  });

  it('does not mutate the caller’s array', () => {
    const input = [shipment({ shipment_id: 1 }), shipment({ shipment_id: 2 })];
    activeShipments(input, []);
    expect(input.map(s => s.shipment_id)).toEqual([1, 2]);
  });
});

describe('constructionOrders', () => {
  it('returns nothing for missing data', () => {
    expect(constructionOrders(undefined, [])).toEqual([]);
    expect(constructionOrders(null, null)).toEqual([]);
  });

  it('drops orders that are no longer in production', () => {
    const rows = constructionOrders(
      [order({ order_id: 1, intervals_remaining: 0 }), order({ order_id: 2, intervals_remaining: 2 })],
      [],
    );
    expect(rows.map(r => r.id)).toEqual([2]);
  });

  it('lists the soonest to finish first', () => {
    const rows = constructionOrders(
      [
        order({ order_id: 1, intervals_remaining: 5 }),
        order({ order_id: 2, intervals_remaining: 1 }),
        order({ order_id: 3, intervals_remaining: 3 }),
      ],
      [],
    );
    expect(rows.map(r => r.id)).toEqual([2, 3, 1]);
  });

  it('breaks ties on order id so the list does not shuffle between renders', () => {
    const rows = constructionOrders(
      [order({ order_id: 8, intervals_remaining: 2 }), order({ order_id: 3, intervals_remaining: 2 })],
      [],
    );
    expect(rows.map(r => r.id)).toEqual([3, 8]);
  });

  it('names the building facility', () => {
    const rows = constructionOrders(
      [order({ order_id: 1, facility_id: 42, piece_type: 'Plane' })],
      [facility({ global_id: 42, facility_type: 'Factory', type_id: 2 })],
    );
    expect(rows[0]).toMatchObject({ pieceType: 'Plane', facilityLabel: 'Factory #2' });
  });

  it('still shows an order whose facility row is not loaded', () => {
    const rows = constructionOrders([order({ order_id: 1, facility_id: 999 })], [facility({ global_id: 1 })]);
    expect(rows[0].facilityLabel).toBe('Unknown facility');
  });
});

describe('countLabel', () => {
  it('is singular for one', () => {
    expect(countLabel(1, 'shipment')).toBe('1 shipment');
  });

  it('is plural for none and for many', () => {
    expect(countLabel(0, 'shipment')).toBe('0 shipments');
    expect(countLabel(3, 'shipment')).toBe('3 shipments');
  });

  it('takes an irregular plural when the default -s is wrong', () => {
    expect(countLabel(2, 'facility', 'facilities')).toBe('2 facilities');
  });
});

describe('intervalsLabel', () => {
  it('is singular for one interval', () => {
    expect(intervalsLabel(1)).toBe('1 interval');
  });

  it('is plural otherwise', () => {
    expect(intervalsLabel(4)).toBe('4 intervals');
  });
});

describe('capped', () => {
  it('shows everything when under the cap and hides nothing', () => {
    expect(capped([1, 2], 5)).toEqual({ shown: [1, 2], hidden: 0 });
  });

  it('reports how many it withheld', () => {
    expect(capped([1, 2, 3, 4], 2)).toEqual({ shown: [1, 2], hidden: 2 });
  });

  it('rejects a nonsense limit rather than silently guessing', () => {
    expect(() => capped([1], -1)).toThrow();
  });
});
