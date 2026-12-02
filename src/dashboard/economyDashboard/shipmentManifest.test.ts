// Cargo-manifest helpers.
//
// These replace `shipment.resource` / `shipment.amount`, which were removed when a
// shipment became able to carry several resources. Four screens read cargo through these,
// so a mistake here shows up as different screens disagreeing about what a truck holds.
import { describe, it, expect } from 'vitest';
import {
  manifestFor, carriedAmount, manifestLabel, manifestTotal, totalInTransit,
} from './shipmentManifest';
import type { ShipmentItem } from '../../types';

const item = (shipment_id: number, resource: string, amount: number, id = amount): ShipmentItem =>
  ({ id, shipment_id, resource, amount, created_at: '2026-08-18T00:00:00Z' });

const items = [
  item(1, 'Steel', 400),
  item(1, 'Fuel', 150),
  item(2, 'Steel', 90),
];

describe('manifestFor', () => {
  it('returns only the given shipment, sorted for stable rendering', () => {
    expect(manifestFor(items, 1).map(i => i.resource)).toEqual(['Fuel', 'Steel']);
  });

  it('returns empty for a shipment with no cargo', () => {
    expect(manifestFor(items, 99)).toEqual([]);
  });
});

describe('carriedAmount', () => {
  it('reads the amount of one resource aboard', () => {
    expect(carriedAmount(items, 1, 'Steel')).toBe(400);
  });

  it('is 0 for a resource not aboard, not undefined', () => {
    // Callers compare against this; undefined would silently poison the comparison.
    expect(carriedAmount(items, 1, 'Gold')).toBe(0);
  });

  it('does not leak amounts across shipments', () => {
    expect(carriedAmount(items, 2, 'Steel')).toBe(90);
    expect(carriedAmount(items, 2, 'Fuel')).toBe(0);
  });
});

describe('manifestLabel', () => {
  it('lists every resource aboard', () => {
    expect(manifestLabel(items, 1)).toBe('150 Fuel, 400 Steel');
  });

  it('says "empty" rather than rendering a blank', () => {
    // A shipment mid-unload genuinely has no items; a blank would read as a bug.
    expect(manifestLabel(items, 99)).toBe('empty');
  });
});

describe('manifestTotal', () => {
  it('sums across resources', () => {
    expect(manifestTotal(items, 1)).toBe(550);
  });

  it('is 0 for an empty manifest', () => {
    expect(manifestTotal(items, 99)).toBe(0);
  });
});

describe('totalInTransit', () => {
  it('sums one resource across every shipment', () => {
    // This is what the national resource table shows as "in transit".
    expect(totalInTransit(items, 'Steel')).toBe(490);
  });

  it('is 0 for a resource nobody is carrying', () => {
    expect(totalInTransit(items, 'Gold')).toBe(0);
  });

  it('coerces string amounts, which is how bigint arrives over the wire', () => {
    const wire = [{ ...item(1, 'Steel', 0), amount: '400' as unknown as number }];
    expect(totalInTransit(wire, 'Steel')).toBe(400);
  });
});

describe('missing manifest data', () => {
  // `shipments` and `shipment_items` are two separate realtime tables, so a render can
  // briefly see one without the other. Throwing there would blank the whole screen.
  it('treats a null/undefined item list as empty everywhere', () => {
    expect(manifestFor(undefined, 1)).toEqual([]);
    expect(manifestFor(null, 1)).toEqual([]);
    expect(carriedAmount(undefined, 1, 'Steel')).toBe(0);
    expect(manifestLabel(undefined, 1)).toBe('empty');
    expect(manifestTotal(undefined, 1)).toBe(0);
    expect(totalInTransit(undefined, 'Steel')).toBe(0);
  });
});
