/**
 * Deterministic, seedable **gradient (Perlin-style) noise** + fractal Brownian
 * motion (fBm).
 *
 * The terrain heightfield (`./heightfield.ts`, `ART_SPEC.md` §3) is **game
 * truth**, so it must be reproducible: the same seed always yields the same
 * planet, on every device and in tests. That rules out `Math.random()`.
 *
 * Gradient noise (random gradient per lattice point, interpolated) is used
 * instead of value noise because value noise leaves visible **axis/diagonal grid
 * artifacts** — which, on a slowly spinning planet, read as moving diagonal
 * streaks. fBm additionally **rotates the domain each octave** so the octaves'
 * grids don't align and reinforce those streaks.
 *
 * Pure: no React, no three.js, no `Date.now()`. Raw noise and fBm are in `[0, 1]`.
 */

/** A 2D noise sampler: `(x, y) → [0, 1]`, deterministic for its seed. */
export type Noise2D = (x: number, y: number) => number;

/** Deterministic 32-bit hash of an integer lattice point + seed. */
function hash2(ix: number, iy: number, seed: number): number {
  let h = (ix | 0) * 374761393 + (iy | 0) * 668265263 + (seed | 0) * 2147483647;
  h = (h ^ (h >>> 13)) | 0;
  h = (h * 1274126177) | 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** Unit gradient vector at a lattice point — angle drawn uniformly from the hash. */
function gradient(ix: number, iy: number, seed: number): [number, number] {
  const angle = (hash2(ix, iy, seed) / 4294967295) * Math.PI * 2;
  return [Math.cos(angle), Math.sin(angle)];
}

/** Quintic smoothstep (Perlin's fade) — C² continuous, no interpolation creases. */
function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Build a gradient-noise sampler for a given seed. Smoothly interpolates the dot
 * of each corner's random gradient with the offset to the sample point, then
 * remaps the roughly `[-1, 1]` result to `[0, 1]`.
 */
export function makeNoise2D(seed = 0): Noise2D {
  return (x, y) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const xf = x - x0;
    const yf = y - y0;
    const u = fade(xf);
    const v = fade(yf);

    const [g00x, g00y] = gradient(x0, y0, seed);
    const [g10x, g10y] = gradient(x0 + 1, y0, seed);
    const [g01x, g01y] = gradient(x0, y0 + 1, seed);
    const [g11x, g11y] = gradient(x0 + 1, y0 + 1, seed);

    const d00 = g00x * xf + g00y * yf;
    const d10 = g10x * (xf - 1) + g10y * yf;
    const d01 = g01x * xf + g01y * (yf - 1);
    const d11 = g11x * (xf - 1) + g11y * (yf - 1);

    const nxy = lerp(lerp(d00, d10, u), lerp(d01, d11, u), v);
    // 2D Perlin peaks near ±1/√2; scale by √2 to fill [-1,1], then to [0,1].
    return clamp01(nxy * Math.SQRT2 * 0.5 + 0.5);
  };
}

/** Tunables for {@link fbm2D}. Sensible defaults give rolling terrain. */
export interface FbmOptions {
  /** Number of noise layers summed (more = more detail). Default 4. */
  octaves?: number;
  /** Frequency multiplier per octave. Default 2. */
  lacunarity?: number;
  /** Amplitude multiplier per octave (persistence). Default 0.5. */
  gain?: number;
  /**
   * Radians to rotate the sample domain per octave, decorrelating the octaves'
   * lattice grids so their artifacts don't line up. Default `0.75`. The first
   * octave is never rotated, so single-octave fBm equals the base noise.
   */
  rotate?: number;
}

/**
 * Fractal Brownian motion: sum several octaves of `noise` at rising frequency
 * and falling amplitude, rotating the domain each octave. Returns `[0, 1]`
 * (normalised by the total amplitude).
 *
 * @param noise a sampler from {@link makeNoise2D}.
 * @param x     sample x (in noise space — scale before calling).
 * @param y     sample y.
 */
export function fbm2D(noise: Noise2D, x: number, y: number, opts: FbmOptions = {}): number {
  const { octaves = 4, lacunarity = 2, gain = 0.5, rotate = 0.75 } = opts;
  let freq = 1;
  let amp = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const angle = rotate * o;
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    // Rotate + per-octave offset so grids neither align nor share an origin.
    const rx = (x * ca - y * sa) * freq + o * 11.7;
    const ry = (x * sa + y * ca) * freq + o * 7.3;
    sum += amp * noise(rx, ry);
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return norm > 0 ? sum / norm : 0;
}
