import { describe, it, expect } from 'vitest';
import {
  planetPos,
  worldPos,
  isPlanet,
  isWorld,
  toAxial,
  withLayer,
  positionsEqual,
} from './boardPosition';

describe('constructors and guards', () => {
  it('builds a planet position carrying its planetId', () => {
    const p = planetPos('terra', 2, -1, 3);
    expect(p).toEqual({ frame: 'planet', planetId: 'terra', q: 2, r: -1, layer: 3 });
    expect(isPlanet(p)).toBe(true);
    expect(isWorld(p)).toBe(false);
  });

  it('builds a world position with no planetId', () => {
    const w = worldPos(0, 0, 5);
    expect(w).toEqual({ frame: 'world', q: 0, r: 0, layer: 5 });
    expect(isWorld(w)).toBe(true);
    expect(isPlanet(w)).toBe(false);
  });
});

describe('toAxial / withLayer', () => {
  it('drops frame and layer to a bare axial', () => {
    expect(toAxial(planetPos('mars', 4, 5, 9))).toEqual({ q: 4, r: 5 });
  });

  it('changes layer while preserving frame, planet, and hex', () => {
    const p = planetPos('mars', 4, 5, 0);
    const lifted = withLayer(p, 7);
    expect(lifted).toEqual({ frame: 'planet', planetId: 'mars', q: 4, r: 5, layer: 7 });
    // original untouched
    expect(p.layer).toBe(0);
  });
});

describe('positionsEqual', () => {
  it('is true for identical planet positions', () => {
    expect(positionsEqual(planetPos('terra', 1, 2, 3), planetPos('terra', 1, 2, 3))).toBe(true);
  });

  it('is false across different planets even at the same (q, r, layer)', () => {
    expect(positionsEqual(planetPos('terra', 1, 2, 3), planetPos('mars', 1, 2, 3))).toBe(false);
  });

  it('is false across frames even at matching coordinates', () => {
    expect(positionsEqual(planetPos('terra', 1, 2, 3), worldPos(1, 2, 3))).toBe(false);
  });

  it('distinguishes layer (altitude) differences', () => {
    expect(positionsEqual(worldPos(1, 2, 3), worldPos(1, 2, 4))).toBe(false);
  });
});
