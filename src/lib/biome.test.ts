import { describe, it, expect } from 'vitest';
import {
  classifyTerran,
  classifyLunar,
  classifyBiome,
  makeMoistureSampler,
  makeTemperatureSampler,
  type BiomeInput,
} from './biome';

// Terran reference: peak 10, sea at 3 → land span 7. t = (elev-3)/7.
const base = (over: Partial<BiomeInput>): BiomeInput => ({
  elevation: 5,
  seaLevelY: 3,
  maxElevation: 10,
  moisture: 0.5,
  temperature: 0.7,
  ...over,
});

describe('classifyTerran', () => {
  it('is ocean below sea level regardless of moisture', () => {
    expect(classifyTerran(base({ elevation: 2, moisture: 0.1 }))).toBe('ocean');
    expect(classifyTerran(base({ elevation: 0, moisture: 0.9 }))).toBe('ocean');
  });

  it('bands by elevation: hill → mountain → snow', () => {
    expect(classifyTerran(base({ elevation: 6.5 }))).toBe('hill'); // t≈0.5
    expect(classifyTerran(base({ elevation: 7.9 }))).toBe('mountain'); // t≈0.7
    expect(classifyTerran(base({ elevation: 9.3 }))).toBe('snow'); // t≈0.9
  });

  it('splits low/mid ground by moisture: desert / plain / forest', () => {
    expect(classifyTerran(base({ elevation: 4.4, moisture: 0.2 }))).toBe('desert'); // dry, warm
    expect(classifyTerran(base({ elevation: 4.4, moisture: 0.5 }))).toBe('plain'); // middling
    expect(classifyTerran(base({ elevation: 4.4, moisture: 0.85 }))).toBe('forest'); // wet
  });

  it('turns cold highlands to snow earlier than warm ones', () => {
    expect(classifyTerran(base({ elevation: 7.55, temperature: 0.7 }))).toBe('mountain');
    expect(classifyTerran(base({ elevation: 7.55, temperature: 0.2 }))).toBe('snow');
  });

  it('is swamp on very low, very wet flats', () => {
    expect(classifyTerran(base({ elevation: 3.35, moisture: 0.8 }))).toBe('swamp'); // t<0.1, wet
  });

  it('does not put desert on cold ground', () => {
    expect(classifyTerran(base({ elevation: 4.4, moisture: 0.2, temperature: 0.2 }))).not.toBe('desert');
  });
});

describe('classifyLunar', () => {
  it('is barren, elevation-only, and never ocean or vegetation', () => {
    expect(classifyLunar(base({ elevation: 1 }))).toBe('plain'); // dust
    expect(classifyLunar(base({ elevation: 3 }))).toBe('hill');
    expect(classifyLunar(base({ elevation: 6 }))).toBe('mountain');
    expect(classifyLunar(base({ elevation: 9 }))).toBe('snow');
    // even "underwater" elevation on a moon is just low dust, not ocean
    expect(classifyLunar(base({ elevation: 0.5, moisture: 0.9 }))).toBe('plain');
  });
});

describe('classifyBiome dispatch', () => {
  it('routes to the terran or lunar classifier by profile', () => {
    const low = base({ elevation: 1 });
    expect(classifyBiome('terran', low)).toBe('ocean');
    expect(classifyBiome('lunar', low)).toBe('plain');
  });
});

describe('moisture + temperature samplers', () => {
  it('moisture stays within [0,1] and is deterministic for a seed', () => {
    const m = makeMoistureSampler(42, 0.3);
    for (const [x, z] of [[0, 0], [3, -2], [-7, 5], [12, 12]] as const) {
      const v = m(x, z);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(m(3, -2)).toBe(makeMoistureSampler(42, 0.3)(3, -2));
  });

  it('temperature stays in [0,1] and cools with altitude', () => {
    const t = makeTemperatureSampler(42, 0.25, 10);
    const warm = t(4, 4, 0);
    const cold = t(4, 4, 10);
    expect(warm).toBeGreaterThanOrEqual(0);
    expect(warm).toBeLessThanOrEqual(1);
    expect(cold).toBeLessThanOrEqual(warm); // higher ground is never warmer
  });
});
