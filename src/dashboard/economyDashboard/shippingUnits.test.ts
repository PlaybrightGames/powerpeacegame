import { describe, it, expect } from 'vitest';
import { shippingUnits } from './shippingUnits';

const unitTypes = [
  { unit_type: 'Truck', is_shipment_enabled: true },
  { unit_type: 'Barge', is_shipment_enabled: true },
  { unit_type: 'Tank', is_shipment_enabled: false },
  { unit_type: 'Scout' }, // flag missing on the row: not a carrier
];

const unit = (global_id: number, unit_type: string, type_id: number, is_active = true) =>
  ({ global_id, unit_type, type_id, is_active });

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
