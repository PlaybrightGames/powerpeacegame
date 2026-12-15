import { describe, expect, it } from 'vitest';
import { isTabled, typesInPlay } from './tabledTypes';

describe('tabled facility types', () => {
  const types = [
    { facility_type: 'Barn', is_available: true },
    { facility_type: 'Asteroid Miner', is_available: false },
    { facility_type: 'Gold Mine' },
    { facility_type: 'Food Processing Plant', is_available: false },
    { facility_type: 'Old Row', is_available: null },
  ];

  it('treats only an explicit false as tabled', () => {
    expect(types.map(isTabled)).toEqual([false, true, false, true, false]);
  });

  it('keeps every type in play, in order, and drops the tabled ones', () => {
    expect(typesInPlay(types).map((t) => t.facility_type)).toEqual(['Barn', 'Gold Mine', 'Old Row']);
  });

  it('keeps a mine the store will not sell — not for sale is not the same as not in the game', () => {
    expect(typesInPlay([{ facility_type: 'Gold Mine', is_purchasable: false, is_available: true }])).toHaveLength(1);
  });
});
