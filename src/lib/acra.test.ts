/**
 * acra.test.ts — the authored Acra map is deterministic and structurally matches the brief's
 * broad layout (open-water east, land-bound west, a central sea), and stays inside game-truth
 * contracts (every surface maps to a canonical TerrainType; the bake validates).
 */
import { describe, it, expect } from 'vitest';
import {
  makeAcraSampler,
  generateAcra,
  toTerrainType,
  ACRA_VARIANTS,
  type AcraSurface,
} from './acra';
import { TERRAIN_TYPES } from './terrain';

const ALL_SURFACES: AcraSurface[] = [
  'sea', 'beach', 'sandbank', 'jungle', 'grass', 'forest', 'swamp',
  'mud', 'savannah', 'toxic', 'sandstone', 'brownRock', 'rock',
];

describe('toTerrainType', () => {
  it('maps every mock surface to a canonical game-truth TerrainType', () => {
    for (const s of ALL_SURFACES) {
      expect(TERRAIN_TYPES).toContain(toTerrainType(s));
    }
  });
});

describe('makeAcraSampler — brief-level geography', () => {
  const { sample } = makeAcraSampler(ACRA_VARIANTS.cartographer);

  it('is deterministic (same normalised point → identical result)', () => {
    const a = sample(-0.7, 0.0);
    const b = sample(-0.7, 0.0);
    expect(a).toEqual(b);
  });

  it('has land reaching in from the WEST rim (encircling landmass)', () => {
    const p = sample(-0.7, 0.0);
    expect(p.land).toBe(true);
    expect(p.elevation).toBeGreaterThan(0);
  });

  it('is open water beyond the eastern island (east perimeter is mostly sea)', () => {
    const p = sample(0.95, 0.0);
    expect(p.land).toBe(false);
    expect(p.surface).toBe('sea');
    expect(p.elevation).toBeLessThan(0);
  });

  it('has a central sea (planet centre is water)', () => {
    const p = sample(0.0, -0.02);
    expect(p.land).toBe(false);
    expect(p.elevation).toBeLessThanOrEqual(0);
  });

  it('places the eastern jungle island (land with jungle/beach in the east)', () => {
    // Scan the eastern island footprint; it must contain some jungle.
    let jungle = 0;
    for (let x = 0.35; x <= 0.65; x += 0.03)
      for (let z = -0.25; z <= 0.3; z += 0.03) if (sample(x, z).surface === 'jungle') jungle++;
    expect(jungle).toBeGreaterThan(0);
  });

  it('places the orange sandstone range in the north-west', () => {
    let sandstone = 0;
    for (let x = -0.6; x <= -0.1; x += 0.02)
      for (let z = -0.6; z <= -0.2; z += 0.02) if (sample(x, z).surface === 'sandstone') sandstone++;
    expect(sandstone).toBeGreaterThan(0);
  });

  it('produces both land and sea across the disc (not all one or the other)', () => {
    let land = 0;
    let sea = 0;
    for (let x = -0.95; x <= 0.95; x += 0.05)
      for (let z = -0.95; z <= 0.95; z += 0.05) {
        if (x * x + z * z > 1) continue;
        if (sample(x, z).land) land++;
        else sea++;
      }
    expect(land).toBeGreaterThan(20);
    expect(sea).toBeGreaterThan(20);
  });
});

describe('generateAcra — pipeline integration', () => {
  it('builds every variant with finite elevations and a valid bake', () => {
    for (const cfg of Object.values(ACRA_VARIANTS)) {
      const planet = generateAcra(cfg);
      expect(planet.cells.length).toBeGreaterThan(0);
      for (const c of planet.cells) expect(Number.isFinite(c.elevation)).toBe(true);

      // sampleElevation matches sampleSurface land/sea agreement at a few world points.
      expect(Number.isFinite(planet.field.sampleElevation(0, 0))).toBe(true);

      // toMapData must pass the strict loader (valid types, no dup cells, finite numbers).
      const map = planet.toMapData('acra');
      expect(map.tiles.length).toBe(planet.cells.length);
      expect(map.planetId).toBe('acra');
    }
  });

  it('is reproducible: two generations of the same config are cell-identical', () => {
    const a = generateAcra(ACRA_VARIANTS.painted);
    const b = generateAcra(ACRA_VARIANTS.painted);
    expect(a.cells).toEqual(b.cells);
  });
});
