import { describe, it, expect } from 'vitest';
import {
  parseShipmentEvent, shipmentHistory, tradePartners,
  counterparty, describeShipment, receivedByNation,
} from './shipmentHistory';
import type { GameFeed } from '../types';

const NEW = 'Nation A shipped 100 Copper from TestMine #1 to TestDepot #1 (B) via TestTruck #12';
const OLD = 'Nation A completed an external shipment of 1 Copper to Tier III Factory #1 (B)';

const ev = (over: Partial<GameFeed> = {}): GameFeed => ({
  id: 1, nation: 'A', event_type: 'external_shipment', cycle: 2, interval: 22,
  point_value: 3, points: 3, created_at: '2026-12-01T10:00:00Z', body: NEW, ...over,
});

describe('parseShipmentEvent — the new body', () => {
  it('pulls out origin, destination and carrier as well as the cargo', () => {
    expect(parseShipmentEvent(ev())).toMatchObject({
      direction: 'sent', kind: 'external', sender: 'A', amount: 100, resource: 'Copper',
      origin: 'TestMine #1', destination: 'TestDepot #1', destinationNation: 'B',
      carrier: 'TestTruck #12',
    });
  });

  it('keeps a multi-word resource whole', () => {
    const r = parseShipmentEvent(ev({ body: 'Nation A shipped 2 Crude Oil from Rig #1 to Refinery #2 (C) via Barge #3' }));
    expect(r).toMatchObject({ resource: 'Crude Oil', origin: 'Rig #1', carrier: 'Barge #3' });
  });

  it('reads a mixed-origin shipment as the words the database stored', () => {
    const r = parseShipmentEvent(ev({ body: 'Nation A shipped 10 Copper from several origins to Depot #1 (B) via Truck #1' }));
    expect(r?.origin).toBe('several origins');
  });
});

describe('parseShipmentEvent — inbound', () => {
  it('marks a shipment_received row as received, and scores it zero', () => {
    const r = parseShipmentEvent(ev({ event_type: 'shipment_received', nation: 'B', point_value: 0 }));
    expect(r).toMatchObject({ direction: 'received', kind: 'external', sender: 'A', amount: 100 });
    expect(r?.points).toBe(0);
  });

  it('names the SENDER as the counterparty of something received', () => {
    const r = parseShipmentEvent(ev({ event_type: 'shipment_received' }))!;
    expect(counterparty(r)).toBe('A');
  });

  it('names the DESTINATION nation as the counterparty of something sent', () => {
    expect(counterparty(parseShipmentEvent(ev())!)).toBe('B');
  });

  it('has no counterparty for an internal move', () => {
    const r = parseShipmentEvent(ev({ event_type: 'internal_shipment' }))!;
    expect(counterparty(r)).toBeNull();
  });
});

describe('parseShipmentEvent — the 27k older rows', () => {
  it('still parses the old wording, with no origin or carrier to report', () => {
    const r = parseShipmentEvent(ev({ body: OLD }));
    expect(r).toMatchObject({
      sender: 'A', amount: 1, resource: 'Copper',
      destination: 'Tier III Factory #1', destinationNation: 'B',
      origin: null, carrier: null,
    });
  });

  it('still returns the row when NEITHER format matches, falling back to the raw body', () => {
    const r = parseShipmentEvent(ev({ body: 'something else entirely' }));
    expect(r).not.toBeNull();
    expect(r?.resource).toBeNull();
    expect(r?.body).toBe('something else entirely');
  });

  it('ignores events that are not shipments', () => {
    expect(parseShipmentEvent(ev({ event_type: 'resource_refined' }))).toBeNull();
    expect(parseShipmentEvent(ev({ event_type: 'unit_lost' }))).toBeNull();
  });
});

describe('describeShipment', () => {
  it('reads as the founder asked, with the interval from the feed row', () => {
    expect(describeShipment(parseShipmentEvent(ev())!)).toBe(
      'shipment of 100 Copper from TestMine #1 to TestDepot #1 (B) via TestTruck #12 was completed interval 22',
    );
  });

  it('leaves out the clauses an older row cannot fill, rather than printing null', () => {
    const s = describeShipment(parseShipmentEvent(ev({ body: OLD }))!);
    expect(s).toBe('shipment of 1 Copper to Tier III Factory #1 (B) was completed interval 22');
    expect(s).not.toMatch(/null|undefined|from {2}| via/);
  });

  it('falls back to the raw body when nothing parsed', () => {
    expect(describeShipment(parseShipmentEvent(ev({ body: 'odd' }))!)).toBe('odd');
  });
});

describe('receivedByNation', () => {
  const inbound = (over: Partial<GameFeed> = {}) =>
    ev({ event_type: 'shipment_received', nation: 'B', point_value: 0, ...over });

  it('totals what arrived from each nation, by resource — what you may owe for', () => {
    const feed = [
      inbound({ id: 1, body: 'Nation A shipped 100 Copper from M #1 to D #1 (B) via T #1' }),
      inbound({ id: 2, body: 'Nation A shipped 50 Copper from M #1 to D #1 (B) via T #1' }),
      inbound({ id: 3, body: 'Nation A shipped 7 Steel from M #2 to D #1 (B) via T #1' }),
    ];
    expect(receivedByNation(shipmentHistory(feed))).toEqual([
      { nation: 'A', shipments: 3, resources: [{ resource: 'Copper', amount: 150 }, { resource: 'Steel', amount: 7 }] },
    ]);
  });

  it('keeps senders apart, busiest first', () => {
    const feed = [
      inbound({ id: 1, body: 'Nation C shipped 1 Copper from M #1 to D #1 (B) via T #1' }),
      inbound({ id: 2, body: 'Nation A shipped 1 Copper from M #1 to D #1 (B) via T #1' }),
      inbound({ id: 3, body: 'Nation A shipped 1 Copper from M #1 to D #1 (B) via T #1' }),
    ];
    expect(receivedByNation(shipmentHistory(feed)).map((r) => r.nation)).toEqual(['A', 'C']);
  });

  it('counts nothing you SENT — that is not something you owe for', () => {
    expect(receivedByNation(shipmentHistory([ev()]))).toEqual([]);
  });
});

describe('shipmentHistory / tradePartners', () => {
  it('keeps only shipments, newest first', () => {
    const feed = [ev({ id: 2 }), ev({ id: 9, event_type: 'facility_built' }), ev({ id: 7 })];
    expect(shipmentHistory(feed).map((r) => r.id)).toEqual([7, 2]);
  });

  it('is empty rather than throwing on an empty feed', () => {
    expect(shipmentHistory([])).toEqual([]);
  });

  it('tallies outbound only, so received rows do not inflate who you shipped to', () => {
    const feed = [ev({ id: 1 }), ev({ id: 2, event_type: 'shipment_received' })];
    expect(tradePartners(shipmentHistory(feed))).toEqual([{ nation: 'B', shipments: 1, units: 100 }]);
  });

  it('leaves internal shipments out — they have no counterparty', () => {
    const feed = [ev({ event_type: 'internal_shipment' })];
    expect(tradePartners(shipmentHistory(feed))).toEqual([]);
  });
});
