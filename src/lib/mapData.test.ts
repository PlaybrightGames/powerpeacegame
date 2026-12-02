import { describe, it, expect } from 'vitest';
import { loadPlanetMap, type RawPlanetMap } from './mapData';

const raw: RawPlanetMap = {
  planetId: 'terra',
  tiles: [
    { q: 0, r: 0, height: 0.1, layer: 0, type: 'plain' },
    { q: 1, r: 0, height: 2.4, layer: 2, type: 'mountain' },
    { q: 0, r: 1, height: -0.3, layer: 0, type: 'ocean' },
  ],
};

describe('loadPlanetMap', () => {
  it('builds a map with all tiles and O(1) lookup', () => {
    const map = loadPlanetMap(raw);
    expect(map.planetId).toBe('terra');
    expect(map.tiles).toHaveLength(3);
    expect(map.tileAt(1, 0)?.type).toBe('mountain');
    expect(map.tileAt(0, 0)?.layer).toBe(0);
  });

  it('returns undefined outside the baked extent', () => {
    const map = loadPlanetMap(raw);
    expect(map.tileAt(9, 9)).toBeUndefined();
  });

  it('rejects an unknown terrain type (guards a bad dictionary)', () => {
    const bad: RawPlanetMap = {
      planetId: 'terra',
      tiles: [{ q: 0, r: 0, height: 0, layer: 0, type: 'lava' }],
    };
    expect(() => loadPlanetMap(bad)).toThrow(/unknown type/);
  });

  it('rejects a non-integer layer', () => {
    const bad: RawPlanetMap = {
      planetId: 'terra',
      tiles: [{ q: 0, r: 0, height: 0, layer: 1.5, type: 'plain' }],
    };
    expect(() => loadPlanetMap(bad)).toThrow(/layer must be an integer/);
  });

  it('rejects a non-finite height', () => {
    const bad: RawPlanetMap = {
      planetId: 'terra',
      tiles: [{ q: 0, r: 0, height: Number.NaN, layer: 0, type: 'plain' }],
    };
    expect(() => loadPlanetMap(bad)).toThrow(/non-finite height/);
  });

  it('rejects duplicate cells', () => {
    const bad: RawPlanetMap = {
      planetId: 'terra',
      tiles: [
        { q: 0, r: 0, height: 0, layer: 0, type: 'plain' },
        { q: 0, r: 0, height: 1, layer: 1, type: 'forest' },
      ],
    };
    expect(() => loadPlanetMap(bad)).toThrow(/duplicate cell/);
  });

  it('rejects an empty planetId', () => {
    expect(() => loadPlanetMap({ planetId: '', tiles: [] })).toThrow(/planetId/);
  });
});
