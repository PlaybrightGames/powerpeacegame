/**
 * Per-hex elevation heightfield — the planet's **game-truth terrain** (see
 * `ART_SPEC.md` §0 & §3).
 *
 * Terrain is the one place art carries game meaning: elevation affects movement,
 * line-of-sight and buildability, so it lives here as **authoritative data**, not
 * in a mesh. The renderer (and, later, the rules engine) both read *this* — the
 * planet mesh is built to conform to it, so a piece on a mountain genuinely sits
 * higher than one in a valley. One elevation value per hex cell (§3), on the
 * §2 scale: **1 heightfield unit = 1 world-Y unit**, datum (sea level) at 0.
 *
 * Generation is deterministic (seeded fBm, `./noise.ts`) so the same seed gives
 * the same planet everywhere and in tests. Pure: no React, no three.js.
 *
 * TUNABLE / pending game-design (`ART_SPEC.md` §10): grid `radius`, `maxElevation`
 * and how many discrete tiers, and the exact production pipeline. Everything here
 * is a parameter — nothing about the world's final shape is baked in.
 */
import { hexesInRange, axialToWorld, type Layout } from './hex';
import { makeNoise2D, fbm2D, type FbmOptions } from './noise';

/** Inputs that fully determine a heightfield (same params → same terrain). */
export interface HeightfieldParams {
  /** Hex-disc radius in cells (the planet's grid extent). §10-pending. */
  radius: number;
  /** RNG seed — swap it for a different planet. */
  seed: number;
  /** Peak terrain height in world-Y units above the datum (§2 suggests ~2). */
  maxElevation: number;
  /** Sea level as a fraction of `maxElevation`; cells below read as ocean. */
  seaLevel: number;
  /** Hex layout used to place cells in world space for noise sampling. */
  layout: Layout;
  /** Spatial frequency of the noise (higher = smaller, busier features). */
  noiseScale: number;
  /** fBm shaping (octaves/lacunarity/gain). */
  fbm?: FbmOptions;
  /**
   * Island falloff strength (0 = none). Pulls elevation down toward the tile's
   * rim so the planet reads as a self-contained token surrounded by ocean,
   * rather than terrain clipped at a hard edge.
   */
  islandFalloff: number;
  /**
   * Elevation contrast about the mid (default 1 = none). Seeded fBm clusters near 0.5, so a
   * planet reads as a flat pancake; `>1` stretches lowlands and highlands apart for real relief
   * (deeper valleys, taller mountains). Applied before the island falloff and the height clamp.
   */
  reliefContrast?: number;
}

/** One cell's authoritative elevation. */
export interface HexCell {
  q: number;
  r: number;
  /** Ground elevation in world-Y units (≥ 0 at/above datum after clamping). */
  elevation: number;
}

/** A generated heightfield: the cells plus O(1) lookup. */
export interface Heightfield {
  params: HeightfieldParams;
  radius: number;
  cells: HexCell[];
  /** Elevation at cell `(q, r)`; `0` (datum) for cells outside the disc. */
  get(q: number, r: number): number;
  /**
   * The **continuous** elevation at any world `(x, z)` — the same function the
   * per-hex values are sampled from. The renderer drapes a smooth mesh over this
   * (`ART_SPEC.md` §3: sub-cell visual detail is free), and because it's the
   * same function, the mesh height at a hex's centre equals that cell's stored
   * elevation — so a piece seated on the cell rests exactly on the surface.
   */
  sampleElevation(x: number, z: number): number;
  /** Sea level in world-Y units (`maxElevation * seaLevel`). */
  seaLevelY: number;
}

const cellKey = (q: number, r: number): string => `${q},${r}`;

/** Smootherstep-eased radial falloff in `[0, 1]`: 1 at centre → `1-strength` at rim. */
function radialFalloff01(t01: number, strength: number): number {
  if (strength <= 0) return 1;
  const t = Math.min(1, Math.max(0, t01));
  const eased = t * t * t * (t * (t * 6 - 15) + 10); // smootherstep
  return 1 - eased * strength;
}

/** World-space radius (centre → furthest hex centre) of the disc `radius` covers. */
export function hexDiscWorldRadius(radius: number, layout: Layout): number {
  let max = 0;
  for (const hex of hexesInRange(radius)) {
    const p = axialToWorld(hex, layout);
    max = Math.max(max, Math.hypot(p.x, p.z));
  }
  return max;
}

/**
 * The continuous elevation field as a plain sampler `(x, z) → world-Y`.
 *
 * This is the *single source* of terrain height: seeded fBm shaped by a radial
 * island falloff (in world space so it's continuous), scaled to `maxElevation`
 * and clamped to `[0, maxElevation]`. Both the per-hex game truth and the visual
 * mesh read from it, which is what keeps them in agreement (§3).
 */
export function makeElevationSampler(params: HeightfieldParams): (x: number, z: number) => number {
  const { seed, maxElevation, noiseScale, islandFalloff } = params;
  const contrast = params.reliefContrast ?? 1;
  const noise = makeNoise2D(seed);
  const tileR = Math.max(hexDiscWorldRadius(params.radius, params.layout), 1e-6);
  return (x, z) => {
    // Sample fBm in noise space; offset keeps sampling off the exact origin.
    const n = fbm2D(noise, x * noiseScale + 100, z * noiseScale + 100, params.fbm);
    // Contrast: push values away from the mid so the world isn't one flat pancake — seeded fBm
    // clusters near 0.5, giving almost no relief; contrast>1 opens up real lowlands and highlands.
    const nc = Math.min(1, Math.max(0, 0.5 + (n - 0.5) * contrast));
    const shaped = nc * radialFalloff01(Math.hypot(x, z) / tileR, islandFalloff);
    return Math.max(0, Math.min(maxElevation, shaped * maxElevation));
  };
}

/**
 * Generate the planet's heightfield deterministically from `params`.
 *
 * Samples the continuous elevation field ({@link makeElevationSampler}) at each
 * hex centre to get that cell's authoritative elevation, and exposes the sampler
 * itself for the renderer to build a smooth conforming surface.
 */
export function generateHeightfield(params: HeightfieldParams): Heightfield {
  const sample = makeElevationSampler(params);
  const cells: HexCell[] = [];
  const map = new Map<string, number>();

  for (const hex of hexesInRange(params.radius)) {
    const p = axialToWorld(hex, params.layout);
    const elevation = sample(p.x, p.z);
    cells.push({ q: hex.q, r: hex.r, elevation });
    map.set(cellKey(hex.q, hex.r), elevation);
  }

  return {
    params,
    radius: params.radius,
    cells,
    sampleElevation: sample,
    seaLevelY: params.maxElevation * params.seaLevel,
    get: (q, r) => map.get(cellKey(q, r)) ?? 0,
  };
}

/**
 * Ground elevation (world-Y) a piece rests at for cell `(q, r)` — the §3
 * piece-lift value. This is the single function the engine calls to seat a
 * surface piece on the terrain; flyers add their `altitude` on top of it.
 */
export function groundElevationAt(field: Heightfield, q: number, r: number): number {
  return field.get(q, r);
}

/** True when a cell's ground is below sea level (ocean rather than land). */
export function isUnderwater(field: Heightfield, q: number, r: number): boolean {
  return field.get(q, r) < field.seaLevelY;
}
