import { describe, it, expect } from 'vitest';
import { isBuildable, canPlace, cellKey, buildTerritory } from './placement';
import { loadPlanetMap, type PlanetMap } from './mapData';
import { hexesInRange } from './hex';
import type { TerrainType } from './terrain';

// A flat disc that's plain everywhere except a ring of ocean and one mountain spike.
function map(): PlanetMap {
  const tiles = hexesInRange(3).map(({ q, r }) => {
    let type: TerrainType = 'plain';
    let layer = 0;
    if (q === 3 || r === 3) type = 'ocean'; // an edge of water
    if (q === 1 && r === 0) { type = 'mountain'; layer = 2; }
    return { q, r, height: layer, layer, type };
  });
  return loadPlanetMap({ planetId: 'test', tiles });
}

describe('isBuildable', () => {
  const m = map();
  it('allows building on land, not on water', () => {
    expect(isBuildable(m, 0, 0)).toBe(true); // plain
    expect(isBuildable(m, 3, 0)).toBe(false); // ocean
  });

  it('respects a custom non-buildable list (e.g. no mountains)', () => {
    expect(isBuildable(m, 1, 0)).toBe(true); // mountain buildable by default
    expect(isBuildable(m, 1, 0, { nonBuildableTypes: ['ocean', 'space', 'mountain'] })).toBe(false);
  });

  it('rejects too-steep ground when a maxSlope is set', () => {
    // (0,0) sits next to the layer-2 mountain (1,0): slope 2 > maxSlope 1
    expect(isBuildable(m, 0, 0, { maxSlope: 1 })).toBe(false);
    // a plain cell away from the spike is fine
    expect(isBuildable(m, -2, 0, { maxSlope: 1 })).toBe(true);
  });

  it('is false off the map', () => {
    expect(isBuildable(m, 9, 9)).toBe(false);
  });
});

describe('canPlace', () => {
  const m = map();

  it('allows an empty, buildable cell', () => {
    expect(canPlace(0, 0, { map: m })).toEqual({ ok: true });
  });

  it('reports the first failing reason', () => {
    expect(canPlace(9, 9, { map: m })).toEqual({ ok: false, reason: 'off-map' });
    expect(canPlace(3, 0, { map: m })).toEqual({ ok: false, reason: 'unbuildable-terrain' });
    expect(canPlace(0, 0, { map: m, occupied: new Set([cellKey(0, 0)]) })).toEqual({
      ok: false,
      reason: 'occupied',
    });
  });

  it('enforces a territory gate when supplied', () => {
    const mine = (q: number) => q <= 0; // my land is the q<=0 half
    expect(canPlace(-1, 0, { map: m, inTerritory: mine })).toEqual({ ok: true });
    expect(canPlace(2, 0, { map: m, inTerritory: mine })).toEqual({
      ok: false,
      reason: 'outside-territory',
    });
  });
});

describe('buildTerritory', () => {
  it('spreads a disc of `radius` around each anchor (flag + settlements)', () => {
    const inTerritory = buildTerritory({ anchors: [{ q: 0, r: 0 }], radius: 2 });
    expect(inTerritory(0, 0)).toBe(true); // the anchor
    expect(inTerritory(2, 0)).toBe(true); // distance 2 (edge)
    expect(inTerritory(3, 0)).toBe(false); // distance 3 (outside)
  });

  it('unions multiple anchors', () => {
    const inTerritory = buildTerritory({ anchors: [{ q: 0, r: 0 }, { q: 6, r: 0 }], radius: 1 });
    expect(inTerritory(1, 0)).toBe(true); // near the first
    expect(inTerritory(6, 0)).toBe(true); // near the second
    expect(inTerritory(3, 0)).toBe(false); // between, out of range of both
  });

  it('opens a frontier planet (the moon) to everyone', () => {
    const inTerritory = buildTerritory({ anchors: [], radius: 2, frontier: true });
    expect(inTerritory(99, 99)).toBe(true); // anywhere goes on an open planet
  });
});
