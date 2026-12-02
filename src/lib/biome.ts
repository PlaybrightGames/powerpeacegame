/**
 * biome.ts — the game-truth **terrain-type** layer, sitting on top of elevation.
 *
 * `heightfield.ts` gives each cell a height; this decides *what kind* of ground that height is
 * (ocean / grassland / forest / desert / hill / mountain / snow), from elevation + a moisture
 * field + temperature. That pairing is what produces the biomes on the physical boards: green
 * lowlands, tan deserts, grey mountains, white peaks, open water — and a barren, waterless moon.
 *
 * Terrain type is **authoritative game data** (it drives passability and movement cost via
 * `cost.ts`/`tuning.ts`), NOT a render tint. The renderer colours *by this type* and the bake
 * writes *this type* into `mapData`, so what you see equals what the engine plays on. The colour
 * a vertex is painted (`terrainDictionary.ts`) is just the transport for this type through a mesh.
 *
 * Pure: seeded noise only, no three.js, no React. Same seed → same biomes, in-app and in tests.
 */
import type { TerrainType } from './terrain';
import { makeNoise2D, fbm2D, type FbmOptions } from './noise';

/** Which world a planet is: a living `terran` world, or a barren `lunar` body (the moon). */
export type BiomeProfile = 'terran' | 'lunar';

/** Everything the classifier needs at one point on the surface. */
export interface BiomeInput {
  /** Ground elevation in world-Y (datum = 0). */
  elevation: number;
  /** Sea level in world-Y; ground below this is ocean (terran only). */
  seaLevelY: number;
  /** Peak elevation in world-Y — normalises the elevation bands. */
  maxElevation: number;
  /** Moisture 0 (arid) .. 1 (wet) — separates desert / grass / forest. */
  moisture: number;
  /** Temperature 0 (frigid) .. 1 (hot) — pulls cold highlands to snow. */
  temperature: number;
}

/** Normalised height above sea in [0,1]: 0 at the coast, 1 at the peak. */
function landT(i: BiomeInput): number {
  const span = Math.max(1e-6, i.maxElevation - i.seaLevelY);
  return Math.min(1, Math.max(0, (i.elevation - i.seaLevelY) / span));
}

/**
 * Terran biomes — the green/blue/tan worlds. Ocean below sea level; above it, elevation sets the
 * broad band (coast → hill → mountain → snow) and moisture splits the low/mid ground into desert
 * (dry), forest (wet) or plain (in between). Cold high ground snows early; very wet flats are swamp.
 */
export function classifyTerran(i: BiomeInput): TerrainType {
  if (i.elevation < i.seaLevelY) return 'ocean';
  const t = landT(i);
  const cold = i.temperature < 0.35;
  // Snow caps the very highest ground, or high ground that is genuinely frigid — so most peaks
  // read as grey mountain rock, with snow reserved for the tops.
  if (t > 0.85 || (t > 0.6 && i.temperature < 0.3)) return 'snow';
  if (t > 0.62) return 'mountain';
  if (t > 0.44) return 'hill';
  // Low / mid ground: moisture decides.
  if (t < 0.1 && i.moisture > 0.72) return 'swamp';
  if (i.moisture < 0.35 && !cold) return 'desert';
  if (i.moisture > 0.6) return 'forest';
  return 'plain';
}

/**
 * Lunar / barren body — no seas, no vegetation. Type is elevation-only: dust plains → hills →
 * rock → icy caps (the moon in the board photo has real relief but no green or water). The grey
 * render palette is applied at draw time; `plain` here means "low dust", not grassland.
 */
export function classifyLunar(i: BiomeInput): TerrainType {
  const span = Math.max(1e-6, i.maxElevation);
  const t = Math.min(1, Math.max(0, i.elevation / span));
  if (t > 0.8) return 'snow';
  if (t > 0.5) return 'mountain';
  if (t > 0.25) return 'hill';
  return 'plain';
}

/** Classify one surface point into a terrain type for the given world profile. */
export function classifyBiome(profile: BiomeProfile, i: BiomeInput): TerrainType {
  return profile === 'lunar' ? classifyLunar(i) : classifyTerran(i);
}

/**
 * A continuous moisture field `(x, z) → [0,1]` from seeded fBm, independent of the height seed so
 * wet/dry regions don't line up with the mountains. Broad, low-frequency by default.
 */
export function makeMoistureSampler(
  seed: number,
  scale: number,
  fbm: FbmOptions = { octaves: 3 },
): (x: number, z: number) => number {
  const noise = makeNoise2D(seed * 2 + 1);
  return (x, z) => fbm2D(noise, x * scale + 40, z * scale + 40, fbm);
}

/**
 * A continuous temperature field `(x, z, elevation) → [0,1]`: a low-frequency climate noise, made
 * colder with altitude so peaks turn to snow. `lapse` is how much a full-height climb chills it.
 */
export function makeTemperatureSampler(
  seed: number,
  scale: number,
  maxElevation: number,
  lapse = 0.55,
  fbm: FbmOptions = { octaves: 2 },
): (x: number, z: number, elevation: number) => number {
  const noise = makeNoise2D(seed * 3 + 7);
  return (x, z, elevation) => {
    const base = fbm2D(noise, x * scale - 25, z * scale - 25, fbm);
    const chill = maxElevation > 0 ? (elevation / maxElevation) * lapse : 0;
    return Math.min(1, Math.max(0, base - chill));
  };
}
