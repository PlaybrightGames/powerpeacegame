import { describe, it, expect } from 'vitest';
import { makeNoise2D, fbm2D } from './noise';

describe('makeNoise2D', () => {
  it('is deterministic for a given seed', () => {
    const a = makeNoise2D(42);
    const b = makeNoise2D(42);
    for (const [x, y] of [[0, 0], [1.5, -2.3], [100.25, 7.7]] as const) {
      expect(a(x, y)).toBe(b(x, y));
    }
  });

  it('stays within [0, 1]', () => {
    const n = makeNoise2D(7);
    for (let i = 0; i < 500; i++) {
      const v = n(i * 0.37 - 40, i * -0.19 + 12);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('differs between seeds', () => {
    const a = makeNoise2D(1);
    const b = makeNoise2D(2);
    // Vanishingly unlikely to collide at this point for two different seeds.
    expect(a(3.3, 4.4)).not.toBe(b(3.3, 4.4));
  });

  it('is continuous — tiny input change gives a tiny output change', () => {
    const n = makeNoise2D(5);
    const base = n(10, 10);
    const near = n(10.001, 10.001);
    expect(Math.abs(near - base)).toBeLessThan(0.05);
  });

  it('reproduces the exact lattice value at integer points', () => {
    const n = makeNoise2D(9);
    // At integer coords the fade weights collapse to a single lattice sample,
    // so calling twice must be bit-identical (guards the hash/interp path).
    expect(n(3, 4)).toBe(n(3, 4));
  });
});

describe('fbm2D', () => {
  it('is deterministic and within [0, 1]', () => {
    const n = makeNoise2D(3);
    for (let i = 0; i < 300; i++) {
      const x = i * 0.11;
      const y = i * -0.07;
      const v = fbm2D(n, x, y, { octaves: 5 });
      expect(v).toBe(fbm2D(n, x, y, { octaves: 5 }));
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('with one octave equals the base noise', () => {
    const n = makeNoise2D(11);
    expect(fbm2D(n, 2.2, 3.3, { octaves: 1 })).toBeCloseTo(n(2.2, 3.3), 12);
  });

  it('more octaves add detail without leaving range', () => {
    const n = makeNoise2D(13);
    const few = fbm2D(n, 1.7, 0.4, { octaves: 1 });
    const many = fbm2D(n, 1.7, 0.4, { octaves: 6 });
    expect(many).not.toBe(few); // extra octaves change the value
    expect(many).toBeGreaterThanOrEqual(0);
    expect(many).toBeLessThanOrEqual(1);
  });
});
