import { describe, it, expect } from 'vitest';
import { resourceColumn, storedResources } from './inventory';

describe('resourceColumn', () => {
  it('uses the same rule as take_from_origin: lower-case, spaces to underscores', () => {
    expect(resourceColumn('Copper')).toBe('copper');
    expect(resourceColumn('Copper Ore')).toBe('copper_ore');
    expect(resourceColumn(' Uranium  Ore ')).toBe('uranium_ore');
  });
});

describe('storedResources', () => {
  const names = ['Copper', 'Gold', 'Copper Ore', 'Steel'];

  it('lists what is actually in store, with how much — the founder’s “Copper: 10”', () => {
    expect(storedResources({ copper: 10, gold: 0, copper_ore: 312, steel: null }, names)).toEqual([
      { resource: 'Copper', amount: 10 },
      { resource: 'Copper Ore', amount: 312 },
    ]);
  });

  it('keeps the offered order, and ignores anything that is not a positive number', () => {
    expect(storedResources({ steel: '4', copper: 'lots', gold: -2 }, names)).toEqual([{ resource: 'Steel', amount: 4 }]);
  });

  it('is empty for a structure it cannot see', () => {
    expect(storedResources(null, names)).toEqual([]);
    expect(storedResources(undefined, names)).toEqual([]);
  });
});
