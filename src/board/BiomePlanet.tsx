/**
 * BiomePlanet.tsx — renders a planet from `generatePlanet` game truth, coloured BY BIOME.
 *
 * Built at its TRUE physical size (datum radius 25, ART_SPEC §2) — NOT scaled to fit a tile. The
 * caller places it at its slot centre in the 150-unit board (see boardGeometry). The hex grid is an
 * independent knob (`cellSize`); changing it re-tiles the same r=25 planet without resizing it.
 *
 * The surface is a smooth draped mesh over the authoritative heightfield, tinted by the terrain TYPE
 * the engine plays on (`sampleType`). Water fills the datum on terran worlds; a lunar world is
 * barren and waterless. Mesh and engine `mapData` share one generator → what's drawn == what's played.
 *
 * This component does NOT spin — the caller's group owns rotation (the interval clock on the board).
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { GeneratedPlanet } from '../lib/generatePlanet';
import {
  planetLayout,
  PLANET_WORLD_RADIUS,
  DEFAULT_HEX_CELL_SIZE,
} from '../lib/planetPresets';
import type { BiomeProfile } from '../lib/biome';
import type { TerrainType } from '../lib/terrain';
import {
  buildSmoothTerrainGeometry,
  makeDetailNormalTexture,
  makeRoughnessTexture,
} from './proceduralPlanet';
import { makeNoise2D, fbm2D } from '../lib/noise';

const col = (r: number, g: number, b: number) => new THREE.Color(r, g, b);

/** Living-world palette — the biomes on the physical boards. */
const TERRAN_PALETTE: Record<TerrainType, THREE.Color> = {
  ocean: col(0.12, 0.3, 0.42),
  plain: col(0.4, 0.62, 0.32),
  forest: col(0.17, 0.4, 0.2),
  desert: col(0.82, 0.72, 0.44),
  hill: col(0.52, 0.5, 0.32),
  mountain: col(0.5, 0.5, 0.53),
  snow: col(0.95, 0.96, 0.98),
  swamp: col(0.34, 0.42, 0.28),
  space: col(0.03, 0.05, 0.08),
};

/** Barren-moon palette — grey dust → rock → ice, no green or blue. */
const LUNAR_PALETTE: Record<TerrainType, THREE.Color> = {
  ocean: col(0.32, 0.32, 0.34),
  plain: col(0.55, 0.54, 0.52),
  forest: col(0.5, 0.49, 0.47),
  desert: col(0.6, 0.58, 0.54),
  hill: col(0.48, 0.47, 0.46),
  mountain: col(0.4, 0.4, 0.41),
  snow: col(0.9, 0.92, 0.96),
  swamp: col(0.45, 0.45, 0.44),
  space: col(0.03, 0.05, 0.08),
};

const ROCK = col(0.36, 0.35, 0.34);

// Fine surface detail is generic (not per-planet) — build ONCE at module load and share across all
// four planets. This is the expensive part; generating it per-planet on mount was blocking paint.
const DETAIL_NORMAL = makeDetailNormalTexture(1, 256, 1.5);
const DETAIL_ROUGH = makeRoughnessTexture(1);

export interface BiomePlanetProps {
  /** The generated planet (owned by the board so placement/trades share the same data). */
  planet: GeneratedPlanet;
  seed: number;
  profile?: BiomeProfile;
  /** Physical radius in world units — defaults to the locked datum radius (25). */
  worldRadius?: number;
  /** Hex grid cell size (world units) — the independent, adjustable grid knob. */
  cellSize?: number;
  rings?: number;
  sectors?: number;
}

export function BiomePlanet({
  planet,
  seed,
  profile = 'terran',
  worldRadius = PLANET_WORLD_RADIUS,
  cellSize = DEFAULT_HEX_CELL_SIZE,
  // Mesh resolution for a crisp silhouette + terrain. Fine surface detail comes from a normal map
  // (cheap), so the vertex count stays moderate while the surface still reads high-quality.
  rings = 112,
  sectors = 190,
}: BiomePlanetProps) {
  const { terrainGeo, terrainMat, waterMat, baseMat, seaLevelY } = useMemo(() => {
    const layout = planetLayout(cellSize);
    const palette = profile === 'lunar' ? LUNAR_PALETTE : TERRAN_PALETTE;
    const micro = makeNoise2D(seed * 5 + 3);

    const colorFn = (x: number, z: number, _y: number, slopeUp: number, out: THREE.Color) => {
      const type = planet.sampleType(x, z);
      out.copy(palette[type]);
      if (type !== 'ocean' && type !== 'snow') {
        const steep = 1 - THREE.MathUtils.smoothstep(slopeUp, 0.5, 0.82); // 0 flat → 1 cliff
        out.lerp(ROCK, steep * 0.6);
      }
      // Fine value mottling so biomes aren't flat poster-paint bands.
      const n = fbm2D(micro, x * 0.55, z * 0.55, { octaves: 3 });
      out.multiplyScalar(0.86 + n * 0.28);
      return out;
    };

    // Build the surface to the fixed physical radius, independent of the hex count.
    const terrainGeo = buildSmoothTerrainGeometry(planet.field, layout, {
      rings,
      sectors,
      uvScale: 0.35,
      colorFn,
      tileRadius: worldRadius,
    });
    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.02,
      roughness: 0.95,
      roughnessMap: DETAIL_ROUGH,
      normalMap: DETAIL_NORMAL,
      normalScale: new THREE.Vector2(0.55, 0.55),
      flatShading: false,
      side: THREE.DoubleSide,
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#1d6fa5'),
      transparent: true,
      opacity: 0.82,
      roughness: 0.15,
      metalness: 0.2,
    });
    const baseMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(profile === 'lunar' ? '#2c2c2e' : '#3a3330'),
      roughness: 0.95,
      metalness: 0.05,
    });

    return { terrainGeo, terrainMat, waterMat, baseMat, seaLevelY: planet.field.seaLevelY };
  }, [planet, seed, profile, worldRadius, cellSize, rings, sectors]);

  useEffect(
    () => () => {
      terrainGeo.dispose();
      terrainMat.dispose(); // shared DETAIL_* textures are module singletons — not disposed here
      waterMat.dispose();
      baseMat.dispose();
    },
    [terrainGeo, terrainMat, waterMat, baseMat],
  );

  const baseDepth = worldRadius * 0.24;

  return (
    <group>
      {/* Round card body — token depth + side walls (ART_SPEC §2). */}
      <mesh position={[0, -baseDepth / 2, 0]} material={baseMat} receiveShadow>
        <cylinderGeometry args={[worldRadius, worldRadius, baseDepth, 128]} />
      </mesh>
      {/* Biome-coloured terrain draped over the heightfield. */}
      <mesh geometry={terrainGeo} material={terrainMat} castShadow receiveShadow />
      {/* Ocean on living worlds only; the moon is dry. */}
      {profile !== 'lunar' && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, seaLevelY, 0]} material={waterMat}>
          <circleGeometry args={[worldRadius * 0.999, 128]} />
        </mesh>
      )}
    </group>
  );
}
