import { describe, it, expect } from 'vitest';
import { canCarryShipment, shippingUnits } from './shippingUnits';

const unitTypes = [
  { unit_type: 'Truck', is_shipment_enabled: true },
  { unit_type: 'Barge', is_shipment_enabled: true },
  { unit_type: 'Tank', is_shipment_enabled: false },
  { unit_type: 'Scout' }, // flag missing on the row: not a carrier
];

const unit = (
  global_id: number,
  unit_type: string,
  type_id: number,
  is_active = true,
  where: { q?: number | null; inactive_facility?: number | null; hosting?: 'attachment' | 'cargo' | null } = {},
) => ({ global_id, unit_type, type_id, is_active, q: null, inactive_facility: null, hosting: null, ...where });

describe('shippingUnits', () => {
  it('keeps active units of shipment-enabled types, labelled "<type> #<type_id>"', () => {
    const units = [unit(100, 'Truck', 2), unit(101, 'Tank', 5), unit(102, 'Scout', 1), unit(103, 'Barge', 4)];
    expect(shippingUnits(units, unitTypes)).toEqual([
      { id: 100, unit_type: 'Truck', type_id: 2, display_name: 'Truck #2' },
      { id: 103, unit_type: 'Barge', type_id: 4, display_name: 'Barge #4' },
    ]);
  });

  it('leaves out inactive (demobilised) carriers', () => {
    expect(shippingUnits([unit(100, 'Truck', 2, false)], unitTypes)).toEqual([]);
  });

  // REGRESSION (review of Phase A): an ACTIVATED carrier in a Military Base has is_active true, so
  // it was offered — and a shipment on it could not move. The server now refuses it too.
  it('leaves out a carrier in a Military Base, even an ACTIVATED one', () => {
    expect(shippingUnits([unit(100, 'Truck', 2, true, { inactive_facility: 9 })], unitTypes)).toEqual([]);
    expect(shippingUnits([unit(100, 'Truck', 2, false, { inactive_facility: 9 })], unitTypes)).toEqual([]);
  });

  it('leaves out a carrier riding a host or aboard another carrier', () => {
    expect(shippingUnits([unit(100, 'Truck', 2, true, { hosting: 'cargo' })], unitTypes)).toEqual([]);
    expect(shippingUnits([unit(103, 'Barge', 4, true, { hosting: 'attachment' })], unitTypes)).toEqual([]);
  });

  it('keeps a carrier on the board and one not placed yet', () => {
    const units = [unit(100, 'Truck', 2, true, { q: 3 }), unit(103, 'Barge', 4)];
    expect(shippingUnits(units, unitTypes).map(u => u.id)).toEqual([100, 103]);
  });

  it('canCarryShipment: placed or not placed yet, and switched on', () => {
    expect(canCarryShipment(unit(1, 'Truck', 1, true, { q: 0 }))).toBe(true);
    expect(canCarryShipment(unit(1, 'Truck', 1))).toBe(true);
    expect(canCarryShipment(unit(1, 'Truck', 1, false, { q: 0 }))).toBe(false);
    expect(canCarryShipment(unit(1, 'Truck', 1, true, { inactive_facility: 9 }))).toBe(false);
  });

  it('leaves out a unit whose type is not in the type list', () => {
    expect(shippingUnits([unit(100, 'Hovercraft', 1)], unitTypes)).toEqual([]);
  });

  it('drops the excluded unit (the carrier a transfer starts from)', () => {
    const units = [unit(100, 'Truck', 2), unit(103, 'Barge', 4)];
    expect(shippingUnits(units, unitTypes, 100).map(u => u.id)).toEqual([103]);
  });

  it('is empty until both lists have loaded', () => {
    expect(shippingUnits(undefined, unitTypes)).toEqual([]);
    expect(shippingUnits([unit(100, 'Truck', 2)], null)).toEqual([]);
  });
});
