/**
 * AcraPlanet.tsx — renders an authored Acra (`lib/acra.ts`) as a smooth, REALISTIC surface.
 *
 * Design goals from founder feedback: (1) NO fake repeating sheen — the terrain is a matte material,
 * no normal/roughness map, no env reflection on land; all surface life comes from per-vertex colour.
 * (2) Biomes must read DISTINCT and varied, each with its own texture: dense mottled jungle canopy,
 * open grassland, golden savannah, murky swamp, striated orange badland, depth-graded sea — not one
 * brown mush. (3) Water lanes (the gorge, river, passages) read clearly. Does not self-spin.
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { GeneratedAcra, AcraSample } from '../lib/acra';
import { PLANET_WORLD_RADIUS, DEFAULT_HEX_CELL_SIZE, planetLayout } from '../lib/planetPresets';
import { buildSmoothTerrainGeometry } from './proceduralPlanet';
import { makeNoise2D, fbm2D } from '../lib/noise';

const C = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
const smooth = THREE.MathUtils.smoothstep;
const clamp01 = (v: number) => THREE.MathUtils.clamp(v, 0, 1);

// Distinct, natural biome anchors (varied — NOT muted into one brown).
const PAL = {
  deepSoil: C(0.29, 0.23, 0.15),
  drySoil: C(0.55, 0.45, 0.29),
  grass: C(0.43, 0.57, 0.21), // fresh grassland
  grassDry: C(0.64, 0.62, 0.31), // khaki/savannah dry grass
  jungle: C(0.12, 0.37, 0.11), // vivid jungle green
  jungleDark: C(0.05, 0.21, 0.07), // canopy shadow
  jungleLite: C(0.3, 0.48, 0.19), // sunlit canopy
  swamp: C(0.3, 0.37, 0.19), // murky olive
  swampMud: C(0.36, 0.31, 0.19),
  sandDry: C(0.85, 0.76, 0.55),
  sandWet: C(0.55, 0.5, 0.37),
  toxic: C(0.92, 0.41, 0.06), // vivid toxic orange
  toxicDeep: C(0.66, 0.26, 0.07), // rust in the hollows
  sandstone: C(0.86, 0.53, 0.2),
  brownRock: C(0.48, 0.35, 0.24),
  rockGrey: C(0.46, 0.43, 0.4),
  cliff: C(0.3, 0.27, 0.25),
  seaShallow: C(0.26, 0.55, 0.57),
  seaMid: C(0.07, 0.3, 0.45),
  seaDeep: C(0.02, 0.08, 0.19),
};

export interface AcraPlanetProps {
  planet: GeneratedAcra;
  worldRadius?: number;
  cellSize?: number;
  rings?: number;
  sectors?: number;
}

export function AcraPlanet({
  planet,
  worldRadius = PLANET_WORLD_RADIUS,
  cellSize = DEFAULT_HEX_CELL_SIZE,
  rings = 150,
  sectors = 288,
}: AcraPlanetProps) {
  const { terrainGeo, terrainMat, waterMat, baseMat } = useMemo(() => {
    const layout = planetLayout(cellSize);
    const peak = planet.field.params.maxElevation;
    const maxDepth = 2.4 * planet.config.relief;
    // Independent noise fields, each driving a DIFFERENT biome's texture (so regions don't share one look).
    const canopyN = makeNoise2D(planet.config.warpSeed * 5 + 3);
    const striaN = makeNoise2D(planet.config.warpSeed * 19 + 8);
    const patchN = makeNoise2D(planet.config.warpSeed * 23 + 7);
    const fineN = makeNoise2D(planet.config.warpSeed * 31 + 2);

    const veg = new THREE.Color();
    const soil = new THREE.Color();
    const arid = new THREE.Color();
    const rockCol = new THREE.Color();
    const sandCol = new THREE.Color();

    const colorFn = (x: number, z: number, y: number, slopeUp: number, out: THREE.Color) => {
      const s: AcraSample = planet.sampleField(x, z);

      // ── SEA: distinct blue depth gradient (shallows → basin). ──
      if (!s.land) {
        const d = clamp01(-y / maxDepth);
        out.copy(PAL.seaShallow).lerp(PAL.seaMid, smooth(d, 0, 0.4)).lerp(PAL.seaDeep, smooth(d, 0.4, 1));
        return out;
      }
      const h01 = clamp01(y / (peak || 1));
      const wet = s.moisture;

      // ── vegetation: dry khaki → fresh grass → jungle, by moisture. ──
      veg.copy(PAL.grassDry).lerp(PAL.grass, smooth(wet, 0.3, 0.6)).lerp(PAL.jungle, smooth(wet, 0.6, 0.9));
      soil.copy(PAL.drySoil).lerp(PAL.deepSoil, wet);
      out.copy(soil).lerp(veg, smooth(s.veg, 0.05, 0.6));

      // ── JUNGLE canopy texture (only where lush) — multi-scale dark/sunlit greens = dense forest. ──
      if (s.veg > 0.4 && wet > 0.45) {
        const big = fbm2D(canopyN, x * 0.6, z * 0.6, { octaves: 2 });
        const mid = fbm2D(canopyN, x * 1.4 + 12, z * 1.4 + 12, { octaves: 2 });
        const fine = fbm2D(canopyN, x * 3.1 + 25, z * 3.1 + 25, { octaves: 3 });
        const dens = smooth(s.veg, 0.4, 0.8) * smooth(wet, 0.45, 0.85);
        out.lerp(PAL.jungleDark, dens * smooth(big, 0.4, 0.82) * 0.85); // deep canopy shadow clumps
        out.lerp(PAL.jungle, dens * 0.3);
        out.lerp(PAL.jungleLite, dens * smooth(fine, 0.55, 0.92) * 0.5); // sunlit crowns
        out.multiplyScalar(1 + (mid - 0.5) * 0.2); // dappled canopy light
      }

      // ── SWAMP (north): murky olive + mud patches. ──
      if (s.region === 'north') {
        const swampy = smooth(wet, 0.5, 0.9) * (1 - smooth(h01, 0.2, 0.45));
        out.lerp(PAL.swamp, swampy * 0.7);
        const mud = fbm2D(patchN, x * 1.3, z * 1.3, { octaves: 2 });
        out.lerp(PAL.swampMud, swampy * smooth(mud, 0.6, 0.85) * 0.5);
      }

      // ── BADLAND west: vivid toxic-orange, rust in hollows, with horizontal rock STRIATION. ──
      const toxAmt = clamp01(s.toxic * 1.5) * (1 - s.veg * 0.5);
      if (toxAmt > 0.02) {
        const stria = fbm2D(striaN, x * 0.3, z * 1.6, { octaves: 3 }); // stretched z → banding
        // stay vivid orange; only lightly deepen to rust in the banded hollows.
        arid.copy(PAL.toxic).lerp(PAL.toxicDeep, smooth(stria, 0.5, 0.85) * 0.55);
        arid.lerp(PAL.sandstone, smooth(h01, 0.5, 0.9) * 0.8);
        out.lerp(arid, toxAmt);
      }

      // ── exposed ROCK on steep faces & rock regions — layered strata banding (light/dark). ──
      const steep = 1 - smooth(slopeUp, 0.38, 0.76);
      const striaA = fbm2D(striaN, x * 0.3, z * 1.4, { octaves: 3 }); // broad rock hue bands
      const striaB = fbm2D(striaN, x * 0.9 + 8, z * 3.2 + 8, { octaves: 2 }); // fine strata lines
      rockCol.copy(PAL.rockGrey).lerp(PAL.cliff, striaA).lerp(PAL.brownRock, 0.45);
      if (s.toxic > 0.25) rockCol.lerp(PAL.sandstone, s.toxic * 0.85);
      rockCol.multiplyScalar(0.78 + striaB * 0.44); // stratified light/shadow layering
      out.lerp(rockCol, clamp01(Math.max(s.rock * 0.75, steep * 0.72)) * (1 - s.sand));

      // ── sand: wet at the waterline → dry inland. ──
      sandCol.copy(PAL.sandWet).lerp(PAL.sandDry, 1 - s.shore);
      out.lerp(sandCol, s.sand);
      if (s.shore > 0 && s.sand < 0.5) out.multiplyScalar(1 - s.shore * 0.14);

      // ── shaping: altitude/valley shading for depth (NO uniform grain, NO sheen). ──
      out.multiplyScalar(0.86 + 0.28 * h01); // valleys darker, highs brighter → real relief read
      // one subtle broad blotch only, biome-agnostic and low — breaks flatness without a "pattern".
      const blotch = fbm2D(fineN, x * 0.4, z * 0.4, { octaves: 2 }) - 0.5;
      out.multiplyScalar(1 + blotch * 0.1);
      return out;
    };

    const terrainGeo = buildSmoothTerrainGeometry(planet.field, layout, {
      rings,
      sectors,
      uvScale: 1,
      colorFn,
      tileRadius: worldRadius,
    });
    // Matte land material — NO normal/roughness map, NO env reflection → kills the fake sheen.
    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.0,
      roughness: 1.0,
      envMapIntensity: 0.0,
      flatShading: false,
      side: THREE.DoubleSide,
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: C(0.05, 0.22, 0.38),
      transparent: true,
      opacity: 0.62,
      roughness: 0.08, // wet, glossy sheet like the painted boards
      metalness: 0.35,
      envMapIntensity: 1.0,
    });
    const baseMat = new THREE.MeshStandardMaterial({ color: C(0.18, 0.15, 0.13), roughness: 1, metalness: 0 });
    return { terrainGeo, terrainMat, waterMat, baseMat };
  }, [planet, worldRadius, cellSize, rings, sectors]);

  useEffect(
    () => () => {
      terrainGeo.dispose();
      terrainMat.dispose();
      waterMat.dispose();
      baseMat.dispose();
    },
    [terrainGeo, terrainMat, waterMat, baseMat],
  );

  const baseDepth = worldRadius * 0.24;
  const cardTop = -(2.4 * planet.config.relief + 0.4);

  return (
    <group>
      <mesh position={[0, cardTop - baseDepth / 2, 0]} material={baseMat} receiveShadow>
        <cylinderGeometry args={[worldRadius, worldRadius, baseDepth, 128]} />
      </mesh>
      <mesh geometry={terrainGeo} material={terrainMat} castShadow receiveShadow />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} material={waterMat}>
        <circleGeometry args={[worldRadius * 0.999, 128]} />
      </mesh>
    </group>
  );
}
