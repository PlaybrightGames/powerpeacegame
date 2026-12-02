import { describe, it, expect } from 'vitest';
import { generatePlanet, type PlanetParams } from './generatePlanet';
import type { Layout } from './hex';

const layout: Layout = { orientation: 'flat', size: 0.5 };

const terran = (over: Partial<PlanetParams> = {}): PlanetParams => ({
  radius: 8,
  seed: 20260810,
  maxElevation: 2.6,
  seaLevel: 0.32,
  layout,
  noiseScale: 0.45,
  fbm: { octaves: 5 },
  islandFalloff: 0.5,
  ...over,
});

describe('generatePlanet', () => {
  it('produces one typed cell per heightfield cell', () => {
    const p = generatePlanet(terran());
    expect(p.cells.length).toBe(p.field.cells.length);
    expect(p.cells.every((c) => typeof c.type === 'string')).toBe(true);
  });

  it('a terran world has ocean at the rim and land inside', () => {
    const p = generatePlanet(terran());
    const types = new Set(p.cells.map((c) => c.type));
    expect(types.has('ocean')).toBe(true);
    // at least some dry land biome exists
    expect([...types].some((t) => t !== 'ocean')).toBe(true);
  });

  it('a lunar world has NO ocean (barren, waterless)', () => {
    const p = generatePlanet(terran({ profile: 'lunar', seed: 7 }));
    expect(p.cells.some((c) => c.type === 'ocean')).toBe(false);
    expect(p.profile).toBe('lunar');
  });

  it('typeAt(q,r) agrees with the cell list and is undefined off-disc', () => {
    const p = generatePlanet(terran());
    const c = p.cells[0];
    expect(p.typeAt(c.q, c.r)).toBe(c.type);
    expect(p.typeAt(9999, 9999)).toBeUndefined();
  });

  it('is deterministic: same params → identical types', () => {
    const a = generatePlanet(terran());
    const b = generatePlanet(terran());
    expect(a.cells.map((c) => c.type)).toEqual(b.cells.map((c) => c.type));
  });

  it('toMapData emits a valid PlanetMap matching the cells', () => {
    const p = generatePlanet(terran());
    const map = p.toMapData('p0');
    expect(map.planetId).toBe('p0');
    expect(map.tiles.length).toBe(p.cells.length);
    const c = p.cells[0];
    expect(map.tileAt(c.q, c.r)!.type).toBe(c.type);
    expect(Number.isInteger(map.tileAt(c.q, c.r)!.layer)).toBe(true);
  });
});
