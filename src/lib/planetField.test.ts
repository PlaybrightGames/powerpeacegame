import { describe, it, expect } from 'vitest';
import { fieldPlanet, loadPlanetField, type PlanetFieldData } from './planetField';
import { bakePlanetField, type HeightColorSampler } from './bake';
import { TERRAIN_TYPES } from './terrain';
import type { RGB } from './terrainDictionary';

const GREEN: RGB = { r: 0, g: 1, b: 0 }; // → plain
const idx = (t: (typeof TERRAIN_TYPES)[number]) => TERRAIN_TYPES.indexOf(t);

/** A 3×3 field: flat at 0 except the centre, which is half a radius up. */
const flatish: PlanetFieldData = {
  planetId: 'test',
  resolution: 3,
  heights: [0, 0, 0, 0, 0.5, 0, 0, 0, 0],
  types: [idx('ocean'), idx('ocean'), idx('ocean'), idx('ocean'), idx('plain'), idx('ocean'), idx('ocean'), idx('ocean'), idx('ocean')],
  seaLevel: 0,
  baseOffset: 0,
};

describe('loadPlanetField', () => {
  it('accepts a well-formed field', () => {
    expect(loadPlanetField(flatish).resolution).toBe(3);
  });

  it('defaults baseOffset to 0 for a field baked before it existed', () => {
    const legacy = { ...flatish } as Partial<PlanetFieldData>;
    delete legacy.baseOffset;
    expect(loadPlanetField(legacy).baseOffset).toBe(0);
  });

  it('reads baseOffset when the bake recorded one', () => {
    expect(loadPlanetField({ ...flatish, baseOffset: 0.0156 }).baseOffset).toBeCloseTo(0.0156);
  });

  it('rejects a present-but-broken baseOffset rather than silently using 0', () => {
    expect(() => loadPlanetField({ ...flatish, baseOffset: 'up a bit' })).toThrow(/baseOffset/);
  });

  it('rejects a raster whose arrays do not match its resolution', () => {
    expect(() => loadPlanetField({ ...flatish, heights: [0, 0] })).toThrow(/expected 9 heights/);
    expect(() => loadPlanetField({ ...flatish, types: [0, 0] })).toThrow(/expected 9 types/);
  });

  it('rejects a terrain index outside the known types', () => {
    expect(() => loadPlanetField({ ...flatish, types: new Array(9).fill(99) })).toThrow(/out of range/);
  });

  it('rejects non-finite data rather than rendering a broken planet', () => {
    expect(() => loadPlanetField({ ...flatish, heights: new Array(9).fill(Number.NaN) })).toThrow(/non-finite/);
  });
});

describe('fieldPlanet', () => {
  const planet = fieldPlanet(flatish, { worldRadius: 10, cellSize: 1.5 });

  it('scales normalised heights by the radius it is rendered at', () => {
    // Centre sample is 0.5 of the radius → 5 world units at radius 10.
    expect(planet.sampleElevation(0, 0)).toBeCloseTo(5);
    expect(fieldPlanet(flatish, { worldRadius: 20 }).sampleElevation(0, 0)).toBeCloseTo(10);
  });

  it('interpolates elevation between samples, so the drape is smooth', () => {
    // Halfway from the rim (0) to the centre (5) — a point read would give one or the other.
    const mid = planet.sampleElevation(-5, 0);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(5);
  });

  it('samples type without interpolating (a label has no in-between)', () => {
    expect(planet.sampleType(0, 0)).toBe('plain');
    expect(planet.sampleType(-10, -10)).toBe('ocean');
    expect(TERRAIN_TYPES).toContain(planet.sampleType(-3, 4));
  });

  it('clamps outside the raster instead of reading out of bounds', () => {
    expect(Number.isFinite(planet.sampleElevation(1e6, -1e6))).toBe(true);
    expect(TERRAIN_TYPES).toContain(planet.sampleType(1e6, -1e6));
  });

  it('exposes the GeneratedPlanet surface the board and rules consume', () => {
    expect(planet.field.sampleElevation(0, 0)).toBeCloseTo(5);
    expect(planet.cells.length).toBeGreaterThan(0);
    const map = planet.toMapData('acra');
    expect(map.planetId).toBe('acra');
    expect(map.tiles.length).toBe(planet.cells.length);
    expect(map.tileAt(0, 0)).toBeDefined();
  });

  it('applies reliefScale to the field, so render and mapData stay in step', () => {
    const flat = fieldPlanet(flatish, { worldRadius: 10 });
    const tall = fieldPlanet(flatish, { worldRadius: 10, reliefScale: 3 });
    expect(tall.sampleElevation(0, 0)).toBeCloseTo(flat.sampleElevation(0, 0) * 3);
    expect(tall.toMapData('x').tileAt(0, 0)!.height).toBeCloseTo(
      flat.toMapData('x').tileAt(0, 0)!.height * 3,
    );
  });
});

describe('bakePlanetField', () => {
  it('normalises heights against the radius, with the datum at the lowest sample', () => {
    // Ground at y=2 everywhere except a dip to y=1 — so the dip becomes 0 and the rest 0.1 of r=10.
    const sampler: HeightColorSampler = (x) => ({ height: x < 0 ? 1 : 2, color: GREEN });
    const field = bakePlanetField({ planetId: 't', resolution: 4, worldRadius: 10 }, sampler);
    expect(Math.min(...field.heights)).toBe(0);
    expect(Math.max(...field.heights)).toBeCloseTo(0.1);
  });

  it('records sea level relative to the shifted datum', () => {
    // The sampler's zero IS sea level; the lowest ground is 5 below it on a radius-10 planet.
    const sampler: HeightColorSampler = () => ({ height: -5, color: GREEN });
    const field = bakePlanetField({ planetId: 't', resolution: 4, worldRadius: 10 }, sampler);
    expect(field.seaLevel).toBeCloseTo(0.5);
  });

  it('fills rays that miss with the datum instead of leaving holes', () => {
    const sampler: HeightColorSampler = (x, z) => (x === 0 && z === 0 ? null : { height: 3, color: GREEN });
    const field = bakePlanetField({ planetId: 't', resolution: 5, worldRadius: 10 }, sampler);
    expect(field.heights).toHaveLength(25);
    expect(field.heights.every(Number.isFinite)).toBe(true);
  });

  it('round-trips through the loader and the adapter', () => {
    const sampler: HeightColorSampler = () => ({ height: 4, color: GREEN, block: 'Green_Terracotta' });
    const field = bakePlanetField({ planetId: 't', resolution: 8, worldRadius: 10 }, sampler);
    const planet = fieldPlanet(loadPlanetField(field), { worldRadius: 10 });
    expect(planet.sampleType(0, 0)).toBe('forest'); // from the block name, not the green colour
  });

  it('refuses a bake where nothing was hit, rather than emitting an empty planet', () => {
    expect(() =>
      bakePlanetField({ planetId: 't', resolution: 4, worldRadius: 10 }, () => null),
    ).toThrow(/every ray missed/);
  });
});
