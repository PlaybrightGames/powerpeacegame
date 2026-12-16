// The Economy screen's Operating Costs: the sum the server's process_treasury_debt bills.
import { describe, it, expect } from 'vitest';
import { facilityOperatingCost, operatingCosts, unitOperatingCost } from './operatingCosts';

const unitTypes = [
  { unit_type: 'Troops', oc_interval: 10000 },
  { unit_type: 'Tank', oc_interval: 1500 },
  { unit_type: 'Plane', oc_interval: null },
];
const facilityTypes = [
  { facility_type: 'Farm', oc_interval: 2000 },
  { facility_type: 'Launcher', oc_interval: '500' },
];

describe('unitOperatingCost', () => {
  it('REGRESSION (review, 2026-12-16): a group of 4 Troops pays four Troops\' upkeep, as the server bills it', () => {
    expect(unitOperatingCost({ unit_type: 'Troops', is_active: true, group_size: 4 }, unitTypes)).toBe(40000);
  });

  it('a single unit (no group_size, or 1) pays its type\'s upkeep once', () => {
    expect(unitOperatingCost({ unit_type: 'Tank', is_active: true }, unitTypes)).toBe(1500);
    expect(unitOperatingCost({ unit_type: 'Tank', is_active: true, group_size: 1 }, unitTypes)).toBe(1500);
    expect(unitOperatingCost({ unit_type: 'Tank', is_active: true, group_size: null }, unitTypes)).toBe(1500);
  });

  it('an inactive unit, an unknown type and a type with no cost pay nothing', () => {
    expect(unitOperatingCost({ unit_type: 'Troops', is_active: false, group_size: 4 }, unitTypes)).toBe(0);
    expect(unitOperatingCost({ unit_type: 'Dragon', is_active: true }, unitTypes)).toBe(0);
    expect(unitOperatingCost({ unit_type: 'Plane', is_active: true }, unitTypes)).toBe(0);
  });
});

describe('facilityOperatingCost', () => {
  it('an active facility pays its type\'s upkeep (a numeric string read as a number); an inactive one nothing', () => {
    expect(facilityOperatingCost({ facility_type: 'Farm', is_active: true }, facilityTypes)).toBe(2000);
    expect(facilityOperatingCost({ facility_type: 'Launcher', is_active: true }, facilityTypes)).toBe(500);
    expect(facilityOperatingCost({ facility_type: 'Farm', is_active: false }, facilityTypes)).toBe(0);
  });
});

describe('operatingCosts', () => {
  it('adds units (groups once per member) and facilities into the bill', () => {
    const units = [
      { unit_type: 'Troops', is_active: true, group_size: 4 },
      { unit_type: 'Tank', is_active: true, group_size: 1 },
      { unit_type: 'Troops', is_active: false, group_size: 2 },
    ];
    const facilities = [
      { facility_type: 'Farm', is_active: true },
      { facility_type: 'Launcher', is_active: false },
    ];
    expect(operatingCosts(units, facilities, unitTypes, facilityTypes)).toEqual({
      units: 41500,
      facilities: 2000,
      total: 43500,
    });
  });

  it('nothing to pay for: all zero', () => {
    expect(operatingCosts([], [], unitTypes, facilityTypes)).toEqual({ units: 0, facilities: 0, total: 0 });
  });
});
