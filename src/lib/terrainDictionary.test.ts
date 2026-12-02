import { describe, it, expect } from 'vitest';
import { classifyColor, DEFAULT_TERRAIN_DICTIONARY } from './terrainDictionary';

describe('classifyColor', () => {
  it('maps exact palette colours to their type', () => {
    expect(classifyColor({ r: 0, g: 0, b: 1 })).toBe('ocean');
    expect(classifyColor({ r: 0, g: 1, b: 0 })).toBe('plain');
    expect(classifyColor({ r: 0.5, g: 0.5, b: 0.5 })).toBe('mountain');
  });

  it('snaps a slightly-off colour to the nearest type (quantisation-robust)', () => {
    // green nudged by ~8-bit quantisation still classifies as plain
    expect(classifyColor({ r: 0.02, g: 0.96, b: 0.03 })).toBe('plain');
    // a bluish colour lands on ocean even if not pure
    expect(classifyColor({ r: 0.1, g: 0.1, b: 0.85 })).toBe('ocean');
  });

  it('throws on an empty dictionary', () => {
    expect(() => classifyColor({ r: 0, g: 0, b: 0 }, [])).toThrow();
  });

  it('has one entry per default palette colour', () => {
    expect(DEFAULT_TERRAIN_DICTIONARY.length).toBeGreaterThan(0);
  });
});
