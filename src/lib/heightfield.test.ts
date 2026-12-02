import { describe, it, expect } from 'vitest';
import {
  generateHeightfield,
  groundElevationAt,
  isUnderwater,
  makeElevationSampler,
  hexDiscWorldRadius,
  type HeightfieldParams,
} from './heightfield';
import { hexesInRange, axialToWorld, type Layout } from './hex';

const layout: Layout = { orientation: 'flat', size: 1 };

const params: HeightfieldParams = {
  radius: 6,
  seed: 1234,
  maxElevation: 2,
  seaLevel: 0.25,
  layout,
  noiseScale: 0.15,
  fbm: { octaves: 4 },
  islandFalloff: 0.9,
};

describe('generateHeightfield', () => {
  it('produces one cell per hex in the disc', () => {
    const f = generateHeightfield(params);
    expect(f.cells).toHaveLength(hexesInRange(params.radius).length);
  });

  it('is deterministic for a given seed', () => {
    const a = generateHeightfield(params);
    const b = generateHeightfield(params);
    expect(a.cells).toEqual(b.cells);
  });

  it('changes with the seed', () => {
    const a = generateHeightfield(params);
    const b = generateHeightfield({ ...params, seed: 9999 });
    expect(a.cells).not.toEqual(b.cells);
  });

  it('clamps every elevation to [0, maxElevation]', () => {
    const f = generateHeightfield(params);
    for (const c of f.cells) {
      expect(c.elevation).toBeGreaterThanOrEqual(0);
      expect(c.elevation).toBeLessThanOrEqual(params.maxElevation);
    }
  });

  it('honours the §2 elevation scale (1 heightfield unit = 1 world-Y unit)', () => {
    // get() returns the same world-Y number stored on the cell — no rescaling.
    const f = generateHeightfield(params);
    const c = f.cells.find((c) => c.q !== 0 || c.r !== 0)!;
    expect(f.get(c.q, c.r)).toBe(c.elevation);
  });

  it('island falloff keeps the rim at/below the interior (ocean-ringed tile)', () => {
    const f = generateHeightfield(params);
    const rimMax = Math.max(
      ...f.cells
        .filter((c) => Math.max(Math.abs(c.q), Math.abs(c.r), Math.abs(-c.q - c.r)) === params.radius)
        .map((c) => c.elevation),
    );
    const interiorMax = Math.max(
      ...f.cells
        .filter((c) => Math.max(Math.abs(c.q), Math.abs(c.r), Math.abs(-c.q - c.r)) === 0)
        .map((c) => c.elevation),
    );
    // With strong falloff the rim can't out-rise the very centre.
    expect(rimMax).toBeLessThanOrEqual(interiorMax + 1e-9);
  });
});

describe('continuous sampler conformance (§3: mesh must match the hex grid)', () => {
  it('matches every cell elevation exactly at its hex centre', () => {
    const f = generateHeightfield(params);
    for (const c of f.cells) {
      const p = axialToWorld({ q: c.q, r: c.r }, params.layout);
      // The smooth surface is drapered from this sampler, so at the cell centre
      // it returns precisely the stored (game-truth) elevation — no drift.
      expect(f.sampleElevation(p.x, p.z)).toBe(c.elevation);
    }
  });

  it('is continuous between cell centres (no steps)', () => {
    const f = generateHeightfield(params);
    const a = f.sampleElevation(0, 0);
    const b = f.sampleElevation(0.01, 0.01);
    expect(Math.abs(b - a)).toBeLessThan(0.1);
  });

  it('a standalone sampler equals the field it was built from', () => {
    const f = generateHeightfield(params);
    const s = makeElevationSampler(params);
    expect(s(0.3, -0.7)).toBe(f.sampleElevation(0.3, -0.7));
  });

  it('hexDiscWorldRadius grows with the disc radius', () => {
    expect(hexDiscWorldRadius(6, layout)).toBeGreaterThan(hexDiscWorldRadius(2, layout));
  });
});

describe('groundElevationAt', () => {
  it('returns a cell elevation inside the disc', () => {
    const f = generateHeightfield(params);
    expect(groundElevationAt(f, 0, 0)).toBe(f.get(0, 0));
  });

  it('returns the datum (0) for cells outside the disc', () => {
    const f = generateHeightfield(params);
    expect(groundElevationAt(f, 999, 999)).toBe(0);
    expect(groundElevationAt(f, params.radius + 1, 0)).toBe(0);
  });
});

describe('isUnderwater', () => {
  it('flags cells below sea level and not those above', () => {
    const f = generateHeightfield(params);
    expect(f.seaLevelY).toBeCloseTo(params.maxElevation * params.seaLevel);
    for (const c of f.cells) {
      expect(isUnderwater(f, c.q, c.r)).toBe(c.elevation < f.seaLevelY);
    }
  });
});
