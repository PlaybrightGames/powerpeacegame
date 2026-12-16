import { describe, it, expect } from 'vitest';
import { effectiveLevel, gunLevelCost, levelCellPhrase, unitLevel } from './attackLevels';

const HOVER = [{ p: 'p1', a: true }, { p: 'p1' }];
const HELD_GROUND = [{ p: 'p1' }, { p: 'p1' }];

describe('unitLevel (board_unit_level)', () => {
  it('a ground unit is on the ground, even on the move', () => {
    expect(unitLevel({ domain: 'surface', inOpenSpace: false, moving: true, heldRoute: null })).toBe('ground');
    expect(unitLevel({ domain: undefined, inOpenSpace: false, moving: false, heldRoute: null })).toBe('ground');
  });
  it('a flyer on a journey is in the air — ascent and descent included', () => {
    expect(unitLevel({ domain: 'air', inOpenSpace: false, moving: true, heldRoute: null })).toBe('air');
  });
  it('a flyer held mid-air is in the air; one held on the ground, or landed, is on the ground', () => {
    expect(unitLevel({ domain: 'air', inOpenSpace: false, moving: false, heldRoute: HOVER })).toBe('air');
    expect(unitLevel({ domain: 'air', inOpenSpace: false, moving: false, heldRoute: HELD_GROUND })).toBe('ground');
    expect(unitLevel({ domain: 'air', inOpenSpace: false, moving: false, heldRoute: null })).toBe('ground');
    expect(unitLevel({ domain: 'air', inOpenSpace: false, moving: false, heldRoute: [{ p: 'p1', a: true }] })).toBe('ground');
  });
  it('anything in open space is in the air', () => {
    expect(unitLevel({ domain: 'surface', inOpenSpace: true, moving: false, heldRoute: null })).toBe('air');
  });
});

describe('gunLevelCost', () => {
  it('costs one more cell only from the ground into the air', () => {
    expect(gunLevelCost('ground', 'air')).toBe(1);
    expect(gunLevelCost('air', 'ground')).toBe(0);
    expect(gunLevelCost('air', 'air')).toBe(0);
    expect(gunLevelCost('ground', 'ground')).toBe(0);
  });
});

describe('effectiveLevel / levelCellPhrase', () => {
  it('open space is only the air', () => {
    expect(effectiveLevel(null, 'ground')).toBe('air');
    expect(effectiveLevel('p1', undefined)).toBe('ground');
    expect(effectiveLevel('p1', 'air')).toBe('air');
  });
  it('names a cell at its level, never by coordinates', () => {
    expect(levelCellPhrase('Acra', 'ground')).toBe('a cell on Acra');
    expect(levelCellPhrase('Acra', 'air')).toBe('the air above a cell on Acra');
    expect(levelCellPhrase(null, 'air')).toBe('a cell of open space');
  });
});
