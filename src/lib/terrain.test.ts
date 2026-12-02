import { describe, it, expect } from 'vitest';
import { isWater, TERRAIN_TYPES } from './terrain';
import { canEnter } from './cost';
import { DEFAULT_TUNING } from './tuning';

describe('isWater — where nothing may come to rest', () => {
  it('is the ocean, and only the ocean', () => {
    expect(isWater('ocean')).toBe(true);
    for (const t of TERRAIN_TYPES.filter((x) => x !== 'ocean')) expect(isWater(t)).toBe(false);
  });

  it('is about STOPPING, not crossing: air still passes over water', () => {
    // Two separate rules on purpose — taking ocean out of air's passability would ground every
    // flyer on planets that are mostly sea.
    expect(canEnter('air', 'ocean', DEFAULT_TUNING)).toBe(true);
    expect(canEnter('surface', 'ocean', DEFAULT_TUNING)).toBe(false);
  });
});
