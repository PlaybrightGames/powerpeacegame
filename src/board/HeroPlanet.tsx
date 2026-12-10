import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { generateHeightfield, type HeightfieldParams } from '../lib/heightfield';
import { axialToWorld, type Layout } from '../lib/hex';
import { DEFAULT_SPIN_DIRECTION, planetRotationAngle, toThreeRotationY } from '../lib/rotation';
import { intervalProgress, resolveIntervalMs } from '../lib/interval';
import {
  buildSmoothTerrainGeometry,
  makeRoughnessTexture,
  planetWorldRadius,
} from './proceduralPlanet';
import { AssetModel, usePackManifest } from './AssetModel';
import { pieceScaleForCellSize } from './pieceScale';

/**
 * A single fully-realised "hero" planet — the vertical slice proving the
 * generative-world pipeline end to end (`ART_SPEC.md` §0–§4).
 *
 * Data → art: a seeded per-hex **heightfield** (game truth, `src/lib`) drives a
 * terraced hex-terrain mesh that conforms to it, so the demo piece seated at its
 * cell's `groundElevationAt` genuinely rests on the mountain. Ocean fills the
 * datum plane; a fresnel shell gives atmosphere; the tile spins on its +Y axis.
 *
 * Nothing here bakes placement or rules — elevation is read from the field, the
 * spin is a function of the clock, and the piece loads by `asset_ref`. Swap the
 * seed for a new planet; swap the `.glb` for new art. No code change either way.
 */

export interface HeroPlanetProps {
  seed?: number;
  /** Hex-disc radius (cells). Pending §10 — a tunable, not a hardcoded truth. */
  radius?: number;
  /**
   * Optional live-clock binding; omit for a gentle idle spin.
   * `intervalLengthMs` is the host setting (`game_state.interval_length_ms`); omit it
   * and the default cadence is used.
   */
  clock?: { interval: number; nextIntervalTime: string; isActive: boolean; intervalLengthMs?: number | null } | null;
  /** Which `asset_ref` piece to seat on the highest cell (demonstrates §3 lift). */
  pieceRef?: string;
  /** Terrain mesh resolution — lower for many planets on the board. */
  rings?: number;
  sectors?: number;
  /** Seconds per idle rotation-radian; scales the ambient spin. */
  idleSpin?: number;
}

/**
 * The hex layout these demo planets tile. Its `size` is well under the board's
 * `DEFAULT_HEX_CELL_SIZE`, so the seated piece is scaled against it rather than drawn at the raw
 * board constant — see `pieceScaleForCellSize`. Module-level so the terrain and the piece cannot
 * drift onto different cell sizes.
 */
const LAYOUT: Layout = { orientation: 'flat', size: 0.4 };

export function HeroPlanet({
  seed = 20260806,
  radius = 6,
  clock = null,
  pieceRef = 'pieces/tank',
  rings = 150,
  sectors = 256,
  idleSpin = 0.12,
}: HeroPlanetProps) {
  const manifest = usePackManifest('base');
  const spinRef = useRef<THREE.Group>(null);

  // ── Data + generated appearance (rebuilt only when the seed/radius changes) ──
  const { field, terrainGeo, terrainMat, waterR, baseDepth, peak } = useMemo(() => {
    const layout: Layout = LAYOUT;
    const params: HeightfieldParams = {
      radius,
      seed,
      maxElevation: 2.6,
      seaLevel: 0.32,
      layout,
      // Mid frequency + 5 octaves = broad landforms with mountain/valley relief.
      noiseScale: 0.45,
      fbm: { octaves: 5, lacunarity: 2.0, gain: 0.5 },
      // Gentle falloff: land reaches most of the tile (seas, not one island),
      // with just a coastal ring of ocean at the rim.
      islandFalloff: 0.5,
    };
    const field = generateHeightfield(params);

    // Smooth, high-res draped surface (Google-Earth-style), not blocky steps.
    const terrainGeo = buildSmoothTerrainGeometry(field, layout, { rings, sectors, uvScale: 1.6 });
    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.02,
      roughness: 0.98,
      // No tiled detail normal map — it read as diagonal hatching on the slowly
      // spinning surface. Relief comes from the geometry; a mottled roughness map
      // still breaks up specular highlights without adding directional streaks.
      roughnessMap: makeRoughnessTexture(seed),
      flatShading: false, // smooth shading — the whole point
      side: THREE.DoubleSide,
    });

    // Seat the piece on the highest cell so the elevation lift is unmistakable.
    const highest = field.cells.reduce((a, b) => (b.elevation > a.elevation ? b : a));
    const pw = axialToWorld({ q: highest.q, r: highest.r }, layout);
    const peak = { x: pw.x, y: highest.elevation, z: pw.z };

    return { field, terrainGeo, terrainMat, waterR: planetWorldRadius(field, layout), baseDepth: 0.9, peak };
  }, [seed, radius]);

  // Atmosphere: fresnel rim glow on the back of an enveloping shell.
  const atmosphereMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        // Front-side so the fresnel peaks at the silhouette (a rim halo) and
        // fades to nothing facing the camera — not a full-screen additive wash.
        side: THREE.FrontSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uColor: { value: new THREE.Color('#5fa8ff') },
          uPower: { value: 3.5 },
          uIntensity: { value: 0.65 },
        },
        vertexShader: /* glsl */ `
          varying vec3 vN; varying vec3 vView;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vN = normalize(mat3(modelMatrix) * normal);
            vView = normalize(cameraPosition - wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }`,
        fragmentShader: /* glsl */ `
          varying vec3 vN; varying vec3 vView;
          uniform vec3 uColor; uniform float uPower; uniform float uIntensity;
          void main() {
            // Rim intensity: 0 facing the camera, →1 at grazing angles.
            float f = pow(1.0 - max(dot(vN, vView), 0.0), uPower);
            gl_FragColor = vec4(uColor, f * uIntensity);
          }`,
      }),
    [],
  );

  const waterMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color('#1d6fa5'),
        transparent: true,
        opacity: 0.8,
        roughness: 0.12,
        metalness: 0.2,
      }),
    [],
  );

  // The tile body: a clean round card giving the token real depth + side walls
  // (ART_SPEC §2), the terrain surface resting on its top face at the datum.
  const baseMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color('#3a3330'),
        roughness: 0.95,
        metalness: 0.05,
      }),
    [],
  );

  // Free GPU resources when the terrain is regenerated (new seed/radius) or the
  // planet unmounts. Without this, each regenerate leaks a geometry + material +
  // texture, and enough regenerations exhaust the GPU and lose the WebGL context.
  useEffect(
    () => () => {
      terrainGeo.dispose();
      terrainMat.roughnessMap?.dispose();
      terrainMat.dispose();
    },
    [terrainGeo, terrainMat],
  );
  useEffect(() => () => atmosphereMat.dispose(), [atmosphereMat]);
  useEffect(() => () => waterMat.dispose(), [waterMat]);
  useEffect(() => () => baseMat.dispose(), [baseMat]);

  // Spin: clock-locked when a clock is supplied, else a gentle idle turn so the
  // slice is visibly alive on its own.
  useFrame((_, delta) => {
    const g = spinRef.current;
    if (!g) return;
    if (clock && clock.isActive) {
      const progress = intervalProgress(
        clock.nextIntervalTime,
        Date.now(),
        resolveIntervalMs(clock.intervalLengthMs),
      );
      g.rotation.y = toThreeRotationY(planetRotationAngle(clock.interval, progress, DEFAULT_SPIN_DIRECTION));
    } else if (!clock) {
      g.rotation.y += delta * idleSpin;
    }
  });

  return (
    <group>
      {/* Everything in here rotates together — terrain + ocean + seated piece. */}
      <group ref={spinRef}>
        {/* Round card body — top face at the datum (Y=0), extends −Y (§2). */}
        <mesh position={[0, -baseDepth / 2, 0]} material={baseMat} receiveShadow>
          <cylinderGeometry args={[waterR, waterR, baseDepth, 96]} />
        </mesh>
        {/* Smooth terrain surface draped over the heightfield. */}
        <mesh geometry={terrainGeo} material={terrainMat} castShadow receiveShadow />
        {/* Ocean fills the datum/sea-level plane. */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, field.seaLevelY, 0]} material={waterMat}>
          <circleGeometry args={[waterR * 0.999, 96]} />
        </mesh>
        {/* Piece seated on the highest cell — proves the §3 elevation lift. */}
        <AssetModel
          assetRef={pieceRef}
          manifest={manifest}
          position={[peak.x, peak.y, peak.z]}
          scale={pieceScaleForCellSize(LAYOUT.size)}
        />
      </group>

      {/* Atmosphere shell sits outside the spin group (it shouldn't rotate). */}
      <mesh material={atmosphereMat}>
        <sphereGeometry args={[waterR * 1.16, 48, 48]} />
      </mesh>
    </group>
  );
}
