/**
 * acra.ts — PLANET 0 · ACRA, "The Small (Verdant) Planet", authored to the founder's art brief.
 *
 * WHY THIS EXISTS (and is not just another `generatePlanet` seed):
 *   `generatePlanet`/`heightfield` grow a RANDOM continent from seeded fBm — no seed can ever
 *   reproduce a *designed* world. Acra is designed: a specific central sea, a named peninsular
 *   plateau, an eastern jungle island, a 2-tier mesa, an orange sandstone range, and six specific
 *   islands (see `Planet_Prompts.pdf`). So Acra is authored HERE as explicit geometry — signed
 *   distance shapes for each landform — warped by low-frequency noise so the coastlines read
 *   organic rather than geometric. Deterministic and pure (seeded noise only, no three.js/React).
 *
 * COLOURING IS CONTINUOUS, NOT BANDED. The sampler emits smooth CLIMATE + SURFACE fields
 * (moisture, vegetation, rock, sand, shoreline, toxicity) rather than one hard biome per cell, so
 * the renderer can blend a painterly, satellite-like surface with no poster-paint seams. The
 * discrete `surface` label is kept ONLY for the game-truth type mapping / bake.
 *
 * PIPELINE FIT: `generateAcra()` returns the SAME shape a `GeneratedPlanet` exposes
 * (`field.sampleElevation`, `sampleSurface`, `sampleField`, `cells`, `toMapData`), so it drops into
 * the existing draped-mesh renderer and can bake to `mapData` later — "see == play == bake" holds.
 *
 * ⚠️ VISUAL SURFACE CLASSES (`AcraSurface`) are a SUPERSET of the game-truth `TerrainType` set — the
 * brief needs looks the 9 canonical types don't name yet (toxic-orange, sandstone, savannah, beach,
 * jungle, mud). `toTerrainType()` maps each back to a canonical type so game truth is untouched.
 *
 * COORDINATE CONVENTION (normalised planet space, disc radius 1, matches the render disc):
 *   +x = EAST, −x = WEST, +z = SOUTH, −z = NORTH. World space = normalised × planet radius.
 */
import { axialToWorld, hexesInRange } from './hex';
import { makeNoise2D, fbm2D } from './noise';
import { heightToLayer, type RoundingMode } from './layers';
import { loadPlanetMap, type PlanetMap } from './mapData';
import type { TerrainType } from './terrain';
import type { Heightfield } from './heightfield';
import { planetLayout, PLANET_WORLD_RADIUS, DEFAULT_HEX_CELL_SIZE } from './planetPresets';

/** Extended, MOCK-ONLY surface palette for Acra (superset of game-truth `TerrainType`). */
export type AcraSurface =
  | 'sea'
  | 'beach'
  | 'sandbank'
  | 'jungle'
  | 'grass'
  | 'forest'
  | 'swamp'
  | 'mud'
  | 'savannah'
  | 'toxic'
  | 'sandstone'
  | 'brownRock'
  | 'rock';

/** Which authored landform owns a point — drives elevation profile & climate bias. */
export type AcraRegion =
  | 'sea'
  | 'west'
  | 'north'
  | 'south'
  | 'island'
  | 'plateau'
  | 'mesa'
  | 'archipelago'
  | 'barrier'
  | 'coveIsland';

/** Map a mock surface class back to a canonical game-truth terrain type (game truth stays 9 types). */
export function toTerrainType(s: AcraSurface): TerrainType {
  switch (s) {
    case 'sea':
      return 'ocean';
    case 'beach':
    case 'sandbank':
      return 'desert';
    case 'jungle':
    case 'forest':
      return 'forest';
    case 'grass':
    case 'savannah':
      return 'plain';
    case 'swamp':
      return 'swamp';
    case 'mud':
    case 'brownRock':
    case 'toxic':
      return 'hill';
    case 'sandstone':
    case 'rock':
      return 'mountain';
  }
}

/** Per-variant knobs (geometry + relief). Palette/look lives in the renderer. */
export interface AcraConfig {
  warpSeed: number;
  warpAmp: number;
  warpFreq: number;
  relief: number;
  channelWidth: number;
  plateauScale: number;
}

/** Three earlier interpretations (kept for reference/tests). */
export const ACRA_VARIANTS: Record<'cartographer' | 'painted' | 'dramatic', AcraConfig> = {
  cartographer: { warpSeed: 7, warpAmp: 0.05, warpFreq: 2.1, relief: 1.0, channelWidth: 0.028, plateauScale: 1.0 },
  painted: { warpSeed: 13, warpAmp: 0.075, warpFreq: 2.6, relief: 1.18, channelWidth: 0.036, plateauScale: 1.12 },
  dramatic: { warpSeed: 23, warpAmp: 0.092, warpFreq: 3.0, relief: 1.55, channelWidth: 0.05, plateauScale: 1.05 },
};

/** The chosen, refined Acra — dramatic (C) landforms with the painterly (B) read, calmed & tuned. */
export const ACRA_REFINED: AcraConfig = {
  warpSeed: 23,
  warpAmp: 0.085,
  warpFreq: 2.7,
  relief: 1.15, // moderate base range; drama comes from SCULPTED detail, not uniform vertical stretch
  channelWidth: 0.06, // visible water lanes without over-carving the eastern island
  plateauScale: 1.08,
};

// ── geometry helpers (normalised planet space, disc radius 1) ────────────────────────────────────

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v: number) => clamp(v, 0, 1);
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a || 1e-6));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function ellipse(px: number, pz: number, cx: number, cz: number, rx: number, rz: number): number {
  return Math.hypot((px - cx) / rx, (pz - cz) / rz) - 1;
}
function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const t = clamp01((wx * vx + wz * vz) / (vx * vx + vz * vz || 1e-6));
  return Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
}
function box(px: number, pz: number, cx: number, cz: number, hw: number, hh: number, ang: number): number {
  const dx = px - cx;
  const dz = pz - cz;
  const c = Math.cos(-ang);
  const s = Math.sin(-ang);
  const lx = Math.abs(dx * c - dz * s) - hw;
  const lz = Math.abs(dx * s + dz * c) - hh;
  const ox = Math.max(lx, 0);
  const oz = Math.max(lz, 0);
  return Math.hypot(ox, oz) + Math.min(Math.max(lx, lz), 0);
}

/** Smooth cardinal-direction weights (E,S,W,N) that sum to 1 — used for coast shape AND climate. */
function cardinalWeights(theta: number, p = 2.6) {
  const e = Math.pow(Math.max(0, Math.cos(theta)), p);
  const s = Math.pow(Math.max(0, Math.cos(theta - Math.PI / 2)), p);
  const w = Math.pow(Math.max(0, Math.cos(theta - Math.PI)), p);
  const n = Math.pow(Math.max(0, Math.cos(theta + Math.PI / 2)), p);
  const sum = e + s + w + n || 1e-6;
  return { e: e / sum, s: s / sum, w: w / sum, n: n / sum };
}

/**
 * One evaluated surface point. `elevation` + `surface` are the game-truth pair; the remaining
 * fields are CONTINUOUS art inputs the renderer blends into a painterly surface (no hard bands).
 */
export interface AcraSample {
  land: boolean;
  /** world-Y elevation (datum/sea surface = 0; sea floor negative). */
  elevation: number;
  surface: AcraSurface;
  region: AcraRegion;
  /** 0 arid → 1 wet. West dry, north wettest, south fertile. */
  moisture: number;
  /** 0 barren → 1 lush vegetation cover. */
  veg: number;
  /** 0 soil/veg → 1 exposed mineral rock (arid ranges, scree, cliff bases). */
  rock: number;
  /** 0 → 1 sandy (beaches, banks). */
  sand: number;
  /** 0 inland → 1 right at the waterline (land side) — for wet sand & reed fringes. */
  shore: number;
  /** 0 → 1 toxic-orange badland tint (western quadrant). */
  toxic: number;
}

/** Build a deterministic Acra sampler for a config (captures noise once for the hot path). */
export function makeAcraSampler(cfg: AcraConfig) {
  const warpN = makeNoise2D(cfg.warpSeed * 2 + 1);
  const warpN2 = makeNoise2D(cfg.warpSeed * 7 + 3);
  const moistN = makeNoise2D(cfg.warpSeed * 5 + 9);
  const vegN = makeNoise2D(cfg.warpSeed * 11 + 4);
  const rockN = makeNoise2D(cfg.warpSeed * 17 + 6);
  const detailN = makeNoise2D(cfg.warpSeed * 37 + 5);

  const fn = (n: ReturnType<typeof makeNoise2D>, x: number, z: number, freq: number, oct = 3) =>
    fbm2D(n, x * freq, z * freq, { octaves: oct }); // [0,1]
  /** Ridged noise (0..1) with sharp crest lines — for coherent mountain spines, not random spikes. */
  const ridged = (x: number, z: number, freq: number) => {
    const v = 1 - Math.abs(2 * fn(detailN, x, z, freq, 4) - 1);
    return v * v; // sharpen the ridge
  };

  /** Inner coast radius of the encircling land by direction (open water in the east). */
  const innerCoast = (theta: number): number => {
    const { e, s, w, n } = cardinalWeights(theta, 3);
    return e * 1.18 + s * 0.55 + w * 0.33 + n * 0.4;
  };

  // `needFields=false` is the FAST path for the draped-mesh height sampler (called ~5×/vertex for
  // normals): it skips the climate/vegetation/surface work and returns only a correct elevation.
  const sample = (nx: number, nz: number, needFields = true): AcraSample => {
    const r = Math.hypot(nx, nz);
    if (r > 1.0001)
      return blankSea(-1.6 * cfg.relief);

    // Organic warp (2 octaves) — coastlines wobble coherently, not geometrically.
    const wx = nx + cfg.warpAmp * (fn(warpN, nx, nz, cfg.warpFreq, 2) * 2 - 1);
    const wz = nz + cfg.warpAmp * (fn(warpN2, nx, nz, cfg.warpFreq, 2) * 2 - 1);
    const theta = Math.atan2(wz, wx);
    const rw = Math.hypot(wx, wz);
    const cw = cardinalWeights(theta);

    // ── landform competition: strongest "inside amount" owns the point ──────────────────────────
    let bestInside = 0; // scaled inside of the OWNING landform (>0 → land)
    let nearestInside = -1e9; // max RAW inside across all landforms; for sea, −this = distance to coast
    let region: AcraRegion = 'sea';
    let elevation = 0;
    let sand = 0;
    let rockHint = 0;
    let surfaceHint: AcraSurface | null = null;

    const track = (raw: number) => {
      if (raw > nearestInside) nearestInside = raw;
    };
    const consider = (
      inside: number,
      build: () => { region: AcraRegion; elevation: number; sand?: number; rock?: number; surface?: AcraSurface },
    ) => {
      if (inside > bestInside) {
        bestInside = inside;
        const b = build();
        region = b.region;
        elevation = b.elevation;
        sand = b.sand ?? 0;
        rockHint = b.rock ?? 0;
        surfaceHint = b.surface ?? null;
      }
    };

    // 1) ENCIRCLING RING LAND (W arid / N swamp / S grassland), open in the EAST.
    {
      const inner = innerCoast(theta);
      const ringInside = Math.min(rw - inner, 1.02 - rw);
      track(ringInside);
      if (ringInside > 0) consider(ringInside, () => buildRing(nx, nz, rw, ringInside, cw));
    }
    // 2) EASTERN JUNGLE ISLAND — offshore (west side low beach; N/S/SW cliffs).
    {
      const inside = -ellipse(wx, wz, 0.5, 0.06, 0.25, 0.4);
      track(inside);
      if (inside > 0) consider(inside * 1.4, () => buildIsland(wx, wz, inside));
    }
    // 3) PENINSULAR PLATEAU — juts north & stretches east from the southern landmass.
    {
      const ps = cfg.plateauScale;
      const inside = -box(wx, wz, 0.2, 0.28, 0.22 * ps, 0.12 * ps, -0.35);
      track(inside);
      if (inside > 0) consider(inside * 1.6, () => buildPlateau(wx, wz, inside));
    }
    // 4) 2-TIER MESA — north edge of the eastern quadrant.
    {
      const inside = -ellipse(wx, wz, 0.34, -0.44, 0.12, 0.1);
      track(inside);
      if (inside > 0) consider(inside * 1.5, () => buildMesa(inside));
    }
    // 5) SIX ISLANDS -------------------------------------------------------------------------------
    // (1) western barrier island — slim brown rock, in the central sea ~1 tile off the WEST coast.
    {
      const inside = -(segDist(wx, wz, -0.27, -0.14, -0.24, 0.17) - 0.03);
      track(inside);
      if (inside > 0) consider(inside * 2, () => ({ region: 'barrier', elevation: 0.34 * cfg.relief, rock: 0.7, surface: 'brownRock' }));
    }
    // (2) NW cape barrier island — slim, off the cape's NW coast, in the sea.
    {
      const inside = -(segDist(wx, wz, -0.26, -0.2, -0.16, -0.12) - 0.026);
      track(inside);
      if (inside > 0) consider(inside * 2, () => ({ region: 'barrier', elevation: 0.3 * cfg.relief, rock: 0.7, surface: 'brownRock' }));
    }
    // (3) round tropical island in the southern cove — beaches + grass core.
    {
      const inside = -ellipse(wx, wz, 0.34, 0.55, 0.07, 0.07);
      track(inside);
      if (inside > 0)
        consider(inside * 1.8, () => {
          const core = smoothstep(0, 0.35, inside);
          return {
            region: 'coveIsland' as const,
            elevation: mix(0.06, 0.7, core) * cfg.relief,
            sand: core < 0.4 ? 1 : 0,
            surface: core > 0.45 ? ('grass' as const) : ('beach' as const),
          };
        });
    }
    // (4-6) central archipelago in the sea near the gorge delta — rocky, uneven, little flat space.
    {
      const isles: Array<[number, number, number, number]> = [
        [0.13, 0.11, 0.042, 1.4],
        [0.19, 0.05, 0.032, 2.6],
        [0.07, 0.12, 0.028, 2.0],
      ];
      for (const [cx, cz, rad, h] of isles) {
        const inside = -ellipse(wx, wz, cx, cz, rad, rad);
        track(inside);
        if (inside > 0)
          consider(inside * 2.2, () => ({
            region: 'archipelago' as const,
            elevation: h * (0.4 + inside) * cfg.relief,
            rock: 0.85,
            surface: 'rock' as const,
          }));
      }
    }
    // (extra) swampy peninsula finger reaching in from the north rim.
    {
      const inside = -(segDist(wx, wz, 0.02, -0.86, 0.05, -0.42) - 0.05);
      track(inside);
      if (inside > 0) consider(inside * 1.2, () => ({ region: 'north', elevation: 0.26 * cfg.relief, surface: 'swamp' }));
    }

    // ── tight water channels carved THROUGH land ────────────────────────────────────────────────
    if (bestInside > 0) {
      const c = cfg.channelWidth;
      const gorge = segDist(wx, wz, 0.3, 0.34, 0.4, 0.12) - c * 0.7; // island ↔ plateau gorge (kept off the island)
      const river = segDist(wx, wz, -0.06, -0.82, 0.0, -0.44) - c * 0.8; // winding river W of the peninsula
      const creek = segDist(wx, wz, -0.02, -0.7, 0.04, -0.5) - c * 0.4; // small creek artery
      const covePass = segDist(wx, wz, 0.42, 0.5, 0.48, 0.66) - c * 0.85; // slim passage into the cove
      if (gorge < 0 || river < 0 || creek < 0 || covePass < 0) return blankSea(-1.0 * cfg.relief);
    }

    // ── OPEN SEA: floor depth from distance to the nearest coast → turquoise shallows, deep basins.
    if (bestInside <= 0 || region === 'sea') {
      const shelf = smoothstep(0.12, 0, -nearestInside); // 1 at the shore → 0 offshore
      return blankSea(mix(-2.4, -0.28, shelf) * cfg.relief);
    }

    // ── LAND: derive continuous climate + surface from region + geometry ─────────────────────────
    // Soften sheer coastal walls into steep SLOPES — kills the "melting curtain" edges and reads as a
    // real bluff. NOTE: this is deliberate, layer-legible relief (game truth); pieces seat on it and
    // climb cost follows it, so we keep it SMOOTH — no sub-tile geometry noise that would jitter tiles.
    // Soft, wide coastal taper: land eases down and DIPS just below the datum at the very shore so the
    // water laps over a wet shelf instead of meeting a hard wall (fixes the sharp water/land edge).
    // Small islands (barriers, archipelago, cove) are thin — the deep coastal dip + mountain detail
    // would drown or spike them, so they get a shallow floor and NO carved-mountain detail.
    const smallIsle = region === 'barrier' || region === 'archipelago' || region === 'coveIsland';
    const edge = smoothstep(0, 0.12, bestInside);
    elevation = mix((smallIsle ? 0.05 : -0.18) * cfg.relief, elevation, edge);

    // ── SCULPTED ROCKY DETAIL (visual relief) ────────────────────────────────────────────────────
    // Coherent ridgelines + crags + grain, concentrated on HIGH / ROCKY ground so mountains read
    // carved (not a uniformly stretched blob) while plains stay gentle for piece seating & travel.
    // Clamped so cliff rims can't shoot spikes, faded by edge² so it's gone at clean, soft coasts.
    const highRock = clamp01(rockHint * 1.1 + smoothstep(0.5 * cfg.relief, 2.6 * cfg.relief, elevation) * 0.7);
    let detail = 0;
    if (highRock > 0.02 && !smallIsle) {
      const spine = (ridged(wx, wz, 4.2) - 0.42) * highRock * 1.25; // rounded mountain crest lines
      const crag = (fn(detailN, wx + 5, wz - 4, 8, 4) - 0.5) * highRock * 0.75; // rock facets
      detail += spine + crag;
    }
    detail += (fn(detailN, wx - 3, wz + 6, 13, 3) - 0.5) * (smallIsle ? 0.05 : 0.08 + highRock * 0.35); // fine grain
    detail = clamp(detail, -0.7, 0.65); // hard cap → no runaway spikes
    elevation += detail * edge * edge * cfg.relief;
    elevation = Math.max((smallIsle ? 0.03 : -0.2) * cfg.relief, elevation);

    // Fast path: the mesh height sampler only needs elevation.
    if (!needFields)
      return { land: true, elevation, surface: 'mud', region, moisture: 0, veg: 0, rock: 0, sand, shore: 0, toxic: 0 };
    const shore = 1 - smoothstep(0.0, 0.05, bestInside); // 1 at the waterline → 0 inland
    const peak = 6 * cfg.relief;
    const h01 = clamp01(elevation / peak);

    // Climate: smooth directional bias + fBm. West dry, north wettest, south fertile.
    const climNoise = fn(moistN, wx, wz, 1.6, 3) * 2 - 1; // [-1,1]
    let moisture = clamp01(0.5 + 0.18 * climNoise + cw.n * 0.5 + cw.s * 0.22 - cw.w * 0.62);
    let toxic = clamp01((cw.w * 1.5 - 0.15) * (0.6 + 0.4 * fn(rockN, wx, wz, 2.2, 3)));

    // Region climate overrides for the hand-authored biomes.
    if (region === 'island') moisture = clamp01(moisture * 0.5 + 0.62); // tropical
    if (region === 'plateau') moisture = clamp01(moisture * 0.5 + 0.34); // dry savannah top
    if (region === 'coveIsland') moisture = clamp01(moisture * 0.4 + 0.55);
    if (region === 'north') moisture = clamp01(moisture * 0.4 + 0.55); // swampy, wet
    if (region === 'west') toxic = clamp01(toxic * 0.4 + 0.62); // ensure the badland reads orange
    if (region === 'barrier' || region === 'archipelago' || region === 'mesa') toxic = 0;

    // Rock exposure: region hint, plus scree that grows with altitude on arid ground.
    const scree = smoothstep(0.45, 0.95, h01) * (0.4 + 0.6 * (1 - moisture));
    const rock = clamp01(Math.max(rockHint, scree, toxic > 0.55 && h01 > 0.4 ? 0.5 : 0));

    // Vegetation: wet, low-rock ground is lush; add clumpiness for "occasional trees / small forests".
    const clump = fn(vegN, wx, wz, 3.4, 4);
    let veg = clamp01((moisture * 1.15 - 0.1) * (1 - rock) * (1 - toxic * 0.8));
    veg = clamp01(veg * (0.7 + 0.5 * clump));
    if (region === 'plateau') veg = clamp01(veg * 0.75 + (elevationIsTop(elevation, cfg) ? 0.25 : 0));
    if (sand > 0) veg = clamp01(veg * (1 - sand));

    // Discrete surface for the type map / bake.
    let surface: AcraSurface;
    if (surfaceHint) surface = surfaceHint;
    else if (sand > 0.5) surface = 'beach';
    else if (region === 'west' && toxic > 0.45) surface = h01 > 0.5 ? 'sandstone' : 'toxic';
    else if (region === 'north' && moisture > 0.55 && h01 < 0.35) surface = 'swamp';
    else if (rock > 0.55) surface = 'rock';
    else if (veg > 0.62) surface = region === 'island' ? 'jungle' : 'forest';
    else if (veg > 0.3) surface = 'grass';
    else surface = 'mud';

    return { land: true, elevation, surface, region, moisture, veg, rock, sand, shore, toxic };
  };

  // ── region builders ────────────────────────────────────────────────────────────────────────
  function buildRing(
    nx: number,
    nz: number,
    rw: number,
    inside: number,
    cw: { e: number; s: number; w: number; n: number },
  ) {
    // Low-frequency undulation (0..1) — smooth, NOT abs() creases, so the ground rolls, not spikes.
    const undA = fn(rockN, nx, nz, 2.4, 3);
    const undB = fn(rockN, nx + 12, nz - 7, 4.2, 3);
    const rough = undA * 0.7 + undB * 0.3; // [0,1]
    // Orange sandstone range: along the NW arc, the N end of the west quadrant.
    const rangeD = segDist(nx, nz, -0.5, -0.34, -0.16, -0.5);
    const rangeBand = smoothstep(0.14, 0.0, rangeD);
    const inRange = rangeBand > 0.32 && cw.w + cw.n > 0.5;

    let elevation: number;
    let region: AcraRegion;
    let sand = 0;
    let rock = 0;
    if (inRange) {
      // A real range — the tallest feature — with rolling crest, not needles.
      elevation = (mix(1.2, 4.4, rangeBand) + (rough - 0.5) * 0.8) * cfg.relief;
      region = 'west';
      rock = 0.6;
    } else if (cw.w >= cw.s && cw.w >= cw.n * 0.8) {
      // West: toxic-orange badland; high & uneven but rolling.
      elevation = (0.55 + rough * 1.5) * cfg.relief;
      region = 'west';
      rock = 0.35;
    } else if (cw.n >= cw.s) {
      // North: flat swampland rising to a loose rocky ridge ~2 tiles from the rim.
      const ridge = smoothstep(0.3, 0.06, 1.02 - rw);
      elevation = (0.2 + ridge * 1.5 + rough * 0.4) * cfg.relief;
      region = 'north';
      rock = ridge * 0.6;
    } else {
      // South: vast grassland, gentle rolling hills + fertile valleys; thin sandy west coast.
      const hills = fn(vegN, nx, nz, 2.4, 3);
      elevation = (0.35 + hills * 1.05) * cfg.relief;
      region = 'south';
    }

    // Sandy beach on the mild south/east coasts (rough west/north coasts stay rocky).
    const coast = smoothstep(0, 0.045, inside);
    if (coast < 1) {
      const beachy = cw.s > 0.35 && cw.w < 0.45;
      if (beachy) {
        elevation = mix(0.05 * cfg.relief, elevation, coast);
        if (coast < 0.5) sand = 1 - coast * 1.4;
      } else {
        elevation = mix(Math.min(elevation, 0.6 * cfg.relief), elevation, coast);
        rock = Math.max(rock, (1 - coast) * 0.5);
      }
    }
    return { region, elevation, sand: clamp01(sand), rock };
  }

  function buildIsland(wx: number, wz: number, inside: number) {
    const localX = wx - 0.5;
    const localZ = wz - 0.06;
    const interior = smoothstep(0, 0.32, inside);
    const hills = fn(vegN, wx, wz, 3, 3); // [0,1] gentle jungle hills
    let elevation = (0.45 + interior * 1.4 + hills * 0.6) * cfg.relief;
    let sand = 0;
    let rock = 0;

    const westCoast = clamp01(-localX / 0.24) * (1 - interior);
    const endCliff = smoothstep(0.24, 0.36, Math.abs(localZ)) + smoothstep(-0.1, -0.28, localX + localZ);
    if (endCliff > 0.4) {
      elevation = Math.max(elevation, 1.5 * cfg.relief); // N/S/SW cliffs stay tall
      rock = 0.5;
    } else {
      elevation = mix(elevation, 0.05 * cfg.relief, westCoast); // long western beach
      if (westCoast > 0.5) sand = westCoast;
    }
    // NE beach just south of the mesa channel.
    if (localX > 0.05 && localZ < -0.24) sand = Math.max(sand, 0.8);
    return { region: 'island' as const, elevation, sand: clamp01(sand), rock };
  }

  function buildPlateau(wx: number, wz: number, inside: number) {
    const top = 3.6 * cfg.plateauScale * cfg.relief;
    const interior = smoothstep(0, 0.16, inside);
    const rampNW = smoothstep(0, 0.16, 0.16 - Math.hypot(wx - 0.02, wz - 0.14));
    const rampSE = smoothstep(0, 0.16, 0.16 - Math.hypot(wx - 0.4, wz - 0.42));
    const ramp = Math.max(rampNW, rampSE);
    const eastLedge = wx > 0.32 && wx < 0.42 && Math.abs(wz - 0.24) < 0.14;

    let elevation = mix(0.4 * cfg.relief, top, interior);
    let sand = 0;
    let rock = 0;
    if (ramp > 0.2) {
      elevation = mix(0.1 * cfg.relief, top, clamp01(1 - ramp) * 0.4 + interior * 0.6);
      rock = 0.4; // brown rock/mud ramp
    } else if (eastLedge) {
      elevation = top - 1.2 * cfg.relief;
      rock = 0.4;
    }
    // Sand banks at the west/SW foot.
    if (inside < 0.045 && wx < 0.14) {
      elevation = 0.08 * cfg.relief;
      sand = 1;
    }
    return { region: 'plateau' as const, elevation, sand, rock };
  }

  function buildMesa(inside: number) {
    const core = smoothstep(0.05, 0.14, inside);
    const elevation = mix(0.6, 1.9, core) * cfg.relief;
    return {
      region: 'mesa' as const,
      elevation,
      sand: inside < 0.05 ? 0.8 : 0,
      surface: (core > 0.5 ? 'grass' : inside < 0.05 ? 'beach' : 'swamp') as AcraSurface,
    };
  }

  return { sample, config: cfg };
}

/** Rough check: is this plateau elevation near the flat top (savannah tier)? */
function elevationIsTop(elevation: number, cfg: AcraConfig): boolean {
  return elevation > 2.8 * cfg.plateauScale * cfg.relief;
}

function blankSea(elevation: number): AcraSample {
  return { land: false, elevation, surface: 'sea', region: 'sea', moisture: 1, veg: 0, rock: 0, sand: 0, shore: 0, toxic: 0 };
}

// ── public generator ─────────────────────────────────────────────────────────────────────────

export interface GeneratedAcra {
  config: AcraConfig;
  radius: number;
  worldRadius: number;
  cells: Array<{ q: number; r: number; elevation: number; surface: AcraSurface }>;
  field: Heightfield;
  sampleField(x: number, z: number): AcraSample;
  sampleSurface(x: number, z: number): AcraSurface;
  sampleTerrain(x: number, z: number): TerrainType;
  toMapData(planetId: string, layerSize?: number, rounding?: RoundingMode): PlanetMap;
}

const cellKey = (q: number, r: number) => `${q},${r}`;

export function generateAcra(
  config: AcraConfig = ACRA_REFINED,
  cellSize: number = DEFAULT_HEX_CELL_SIZE,
  worldRadius: number = PLANET_WORLD_RADIUS,
): GeneratedAcra {
  const { sample } = makeAcraSampler(config);
  const layout = planetLayout(cellSize);
  const toN = (x: number, z: number) => [x / worldRadius, z / worldRadius] as const;

  const sampleField = (x: number, z: number): AcraSample => {
    const [nx, nz] = toN(x, z);
    return sample(nx, nz, true);
  };
  // Mesh height sampler uses the FAST path (no climate/surface work) — big win on the ~5×/vertex
  // normal-gradient sampling. Piece seating reads this same elevation, so what you climb == what you see.
  const sampleElevation = (x: number, z: number): number => {
    const [nx, nz] = toN(x, z);
    return sample(nx, nz, false).elevation;
  };
  const sampleSurface = (x: number, z: number): AcraSurface => sampleField(x, z).surface;

  const radius = Math.max(2, Math.round(worldRadius / (1.5 * cellSize)));

  const cells: GeneratedAcra['cells'] = [];
  const elevMap = new Map<string, number>();
  for (const hex of hexesInRange(radius)) {
    const p = axialToWorld({ q: hex.q, r: hex.r }, layout);
    const s = sampleField(p.x, p.z);
    cells.push({ q: hex.q, r: hex.r, elevation: s.elevation, surface: s.surface });
    elevMap.set(cellKey(hex.q, hex.r), s.elevation);
  }

  const field: Heightfield = {
    params: {
      radius,
      seed: config.warpSeed,
      maxElevation: 6 * config.relief,
      seaLevel: 0,
      layout,
      noiseScale: config.warpFreq,
      islandFalloff: 0,
    },
    radius,
    cells: cells.map((c) => ({ q: c.q, r: c.r, elevation: c.elevation })),
    get: (q, r) => elevMap.get(cellKey(q, r)) ?? 0,
    sampleElevation,
    seaLevelY: 0,
  };

  return {
    config,
    radius,
    worldRadius,
    cells,
    field,
    sampleField,
    sampleSurface,
    sampleTerrain: (x, z) => toTerrainType(sampleSurface(x, z)),
    toMapData: (planetId, layerSize = 1, rounding: RoundingMode = 'round') =>
      loadPlanetMap({
        planetId,
        tiles: cells.map((c) => ({
          q: c.q,
          r: c.r,
          height: c.elevation,
          layer: heightToLayer(c.elevation, layerSize, rounding),
          type: toTerrainType(c.surface),
        })),
      }),
  };
}
