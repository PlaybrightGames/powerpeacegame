/**
 * BoardMock.tsx — `/board-mock`: an ISOLATED hero view of the refined PLANET 0 · ACRA.
 *
 * Kept off the live `/board` route. One large, immersive render of the authored planet
 * (`generateAcra`) on the real draped-mesh pipeline: filmic tone-mapping, a procedural environment
 * for soft water reflections + terrain sheen, warm key light, and a slow idle spin. Not persisted
 * or wired to game state — a visual mock for locking the art direction before the artist delivers.
 */
import { Suspense, useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls, Environment, Lightformer, Stars } from '@react-three/drei';
import * as THREE from 'three';
import { generateAcra, ACRA_REFINED, type GeneratedAcra } from '../lib/acra';
import { PLANET_WORLD_RADIUS } from '../lib/planetPresets';
import { AcraPlanet } from './AcraPlanet';
import { AssetModel, usePackManifest } from './AssetModel';
import { AcraMap, ACRA_FEATURES, type Placement } from './AcraMap';

const NATION_A = '#3f82db';
const NATION_B = '#d84a3a';

/** ONE source of truth for piece placement — the 3D pieces AND the map markers both read this, so a
 * piece's map dot always matches where it actually sits. nx east+, nz south+ (north = −nz). */
const PLACEMENTS: Placement[] = [
  { kind: 'town', nation: 'A', nx: 0.17, nz: 0.23 }, // plateau top
  { kind: 'town', nation: 'A', nx: -0.12, nz: 0.72 }, // southern grassland
  { kind: 'town', nation: 'B', nx: 0.58, nz: 0.12 }, // eastern jungle island
  { kind: 'truck', nation: 'A', nx: 0.05, nz: 0.7 }, // southern plains
  { kind: 'truck', nation: 'A', nx: 0.24, nz: 0.28 }, // plateau
  { kind: 'truck', nation: 'B', nx: -0.55, nz: 0.05 }, // western badland
  { kind: 'barge', nation: 'B', nx: 0.35, nz: 0.22 }, // the gorge
  { kind: 'barge', nation: 'A', nx: 0.02, nz: 0.05 }, // central sea
  { kind: 'barge', nation: 'A', nx: 0.1, nz: -0.08 }, // central sea (north)
];

const PIECE_KIND = {
  town: { ref: 'pieces/town', target: 2.2 },
  truck: { ref: 'pieces/truck', target: 1.7 },
  barge: { ref: 'pieces/barge', target: 2.4 },
} as const;

/**
 * A real pack piece AUTO-FITTED to a cell. `.glb`s ship at wildly different native sizes (and node
 * transforms), so we measure the loaded model's world bounding box once, then scale its footprint to
 * `target` world-units and lift it so its foot rests on the seat point. Runs until the async model
 * has loaded (box non-empty), then locks.
 */
function Piece({
  assetRef,
  manifest,
  position,
  tint,
  target = 2.0,
  rotation = 0,
}: {
  assetRef: string;
  manifest: Parameters<typeof AssetModel>[0]['manifest'];
  position: [number, number, number];
  tint: string;
  target?: number;
  rotation?: number;
}) {
  const inner = useRef<THREE.Group>(null);
  const done = useRef(false);
  useFrame(() => {
    if (done.current || !inner.current) return;
    // Measure at native scale (inner scale is still 1 here).
    inner.current.scale.setScalar(1);
    inner.current.position.y = 0;
    const box = new THREE.Box3().setFromObject(inner.current);
    if (box.isEmpty()) return;
    const size = new THREE.Vector3();
    box.getSize(size);
    const foot = Math.max(size.x, size.z);
    if (foot < 0.2) return; // ignore an incomplete/partly-loaded box → prevents giant mis-scales
    const s = target / foot;
    inner.current.scale.setScalar(s);
    inner.current.position.y = -box.min.y * s; // seat the model's foot at y=0 of the outer group
    done.current = true;
  });
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <group ref={inner}>
        <AssetModel assetRef={assetRef} manifest={manifest} tint={tint} />
      </group>
    </group>
  );
}

/** Seat the REAL pack pieces from the shared PLACEMENTS: towns/trucks on land (their tile height),
 * barges sitting IN the water (hull partly submerged). */
function Pieces({ planet }: { planet: GeneratedAcra }) {
  const manifest = usePackManifest('base');
  const R = PLANET_WORLD_RADIUS;
  if (!manifest) return null;
  return (
    <group>
      {PLACEMENTS.map((p, i) => {
        const k = PIECE_KIND[p.kind];
        const x = p.nx * R;
        const z = p.nz * R;
        const y = p.kind === 'barge' ? -0.35 : planet.field.sampleElevation(x, z);
        return (
          <Piece
            key={i}
            assetRef={k.ref}
            manifest={manifest}
            position={[x, y, z]}
            tint={p.nation === 'A' ? NATION_A : NATION_B}
            target={k.target}
            rotation={(i * 1.3) % (Math.PI * 2)}
          />
        );
      })}
    </group>
  );
}

function SpinningAcra({ planet }: { planet: GeneratedAcra }) {
  const ref = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    if (ref.current) ref.current.rotation.y += dt * 0.06;
  });
  return (
    <group ref={ref}>
      <AcraPlanet planet={planet} />
      <Suspense fallback={null}>
        <Pieces planet={planet} />
      </Suspense>
    </group>
  );
}

const LEGEND: Array<[string, string]> = [
  ['#2f688c', 'Sea'],
  ['#dcc98c', 'Beach / sand'],
  ['#245017', 'Jungle (E island)'],
  ['#6a9a44', 'Grassland (S)'],
  ['#3c5230', 'Swamp (N)'],
  ['#b0a24a', 'Savannah (plateau)'],
  ['#d46e1f', 'Toxic orange (W)'],
  ['#c07338', 'Orange sandstone'],
  ['#725442', 'Brown rock / mud'],
  ['#726f68', 'Rock / cliff'],
];

export default function BoardMock() {
  const planet = useMemo(() => generateAcra(ACRA_REFINED), []);
  return (
    <div style={ROOT}>
      <header style={HEADER}>
        <div style={H_TITLE}>PLANET 0 · ACRA</div>
        <div style={H_SUB}>
          The Small (Verdant) Planet · realistic hero mock — sculpted relief, textured biomes, real
          game pieces (towns, trucks, barges) scaled to a cell. Drag to orbit · scroll to zoom.
        </div>
      </header>

      <div style={STAGE}>
        <Canvas
          shadows
          dpr={[1, 2]}
          camera={{ position: [0, 20, 27], fov: 44 }}
          gl={{ toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.35, antialias: true }}
        >
          <color attach="background" args={['#05070d']} />
          <fog attach="fog" args={['#070b14', 90, 200]} />

          {/* Key sun (warm) + cool sky fill + subtle rim. */}
          <hemisphereLight args={['#dbe8ff', '#4a3826', 1.15]} />
          <directionalLight
            position={[16, 52, 24]}
            intensity={3.0}
            color={'#fff3e2'}
            castShadow
            shadow-mapSize={[2048, 2048]}
            shadow-camera-left={-40}
            shadow-camera-right={40}
            shadow-camera-top={40}
            shadow-camera-bottom={-40}
            shadow-bias={-0.0004}
          />
          {/* Warm west fill so the toxic-orange western quadrant isn't lost to shadow. */}
          <directionalLight position={[-38, 22, -8]} intensity={0.7} color={'#ffd9b4'} />
          <ambientLight intensity={0.25} />

          {/* Procedural environment — soft reflections on water, gentle sheen on land (self-contained). */}
          <Environment resolution={256} frames={1}>
            <color attach="background" args={['#0a1220']} />
            <Lightformer intensity={1.0} position={[0, 20, 6]} scale={[24, 24, 1]} color={'#fff4e2'} />
            <Lightformer intensity={0.5} position={[-18, 6, -14]} scale={[14, 14, 1]} color={'#9fb8ff'} />
            <Lightformer intensity={0.35} position={[18, 4, 12]} scale={[12, 12, 1]} color={'#bfe0ff'} />
          </Environment>

          <Stars radius={150} depth={60} count={1800} factor={4} fade speed={0.15} />

          <SpinningAcra planet={planet} />

          <OrbitControls
            enablePan={false}
            minDistance={30}
            maxDistance={110}
            minPolarAngle={0.1}
            maxPolarAngle={Math.PI / 2.03}
            autoRotate={false}
          />
        </Canvas>

        <div style={LEGEND_ROW}>
          {LEGEND.map(([c, label]) => (
            <span key={label} style={LEGEND_ITEM}>
              <span style={{ ...SWATCH, background: c }} /> {label}
            </span>
          ))}
        </div>
        <div style={COMPASS}>N ↑</div>
      </div>

      {/* ── Builder map: labelled top-down reference to verify the brief against what we built ── */}
      <div style={MAP_PANEL}>
        <div style={MAP_HEAD}>BUILDER MAP — documented features (numbered) &amp; piece placements</div>
        <div style={MAP_BODY}>
          <AcraMap planet={planet} placements={PLACEMENTS} size={440} />
          <div style={CHECKLIST}>
            <div style={CHECK_COL}>
              {ACRA_FEATURES.slice(0, 7).map((f) => (
                <div key={f.n} style={CHECK_ROW}>
                  <span style={CHECK_NUM}>{f.n}</span> {f.name}
                </div>
              ))}
            </div>
            <div style={CHECK_COL}>
              {ACRA_FEATURES.slice(7).map((f) => (
                <div key={f.n} style={CHECK_ROW}>
                  <span style={CHECK_NUM}>{f.n}</span> {f.name}
                </div>
              ))}
            </div>
            <div style={{ ...CHECK_COL, marginTop: 8 }}>
              <div style={{ fontSize: '0.72rem', color: '#9db6d0', marginBottom: 4 }}>Pieces</div>
              <div style={CHECK_ROW}>
                <span style={{ color: '#3f82db' }}>▮ ▪ ◆</span>&nbsp; Nation A
              </div>
              <div style={CHECK_ROW}>
                <span style={{ color: '#d84a3a' }}>▮ ▪ ◆</span>&nbsp; Nation B
              </div>
              <div style={{ ...CHECK_ROW, color: '#8595a5' }}>▮ town · ▪ truck · ◆ barge</div>
            </div>
          </div>
        </div>
      </div>

      <footer style={FOOTER}>
        Mock only — not wired to game state. Surface palette is a visual superset of the 9 game-truth
        terrain types (mapped back via <code>toTerrainType</code>); folding new types into game truth
        is a separate decision.
      </footer>
    </div>
  );
}

// ── styles ───────────────────────────────────────────────────────────────────
const ROOT: React.CSSProperties = {
  minHeight: '100vh',
  background: 'radial-gradient(circle at 50% 0%, #0b1a2b 0%, #04060a 62%)',
  color: '#e6eef7',
  fontFamily: 'system-ui, sans-serif',
  padding: '18px 20px 32px',
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
};
const HEADER: React.CSSProperties = { textAlign: 'center', marginBottom: 14 };
const H_TITLE: React.CSSProperties = { fontSize: '1.15rem', letterSpacing: 4, fontWeight: 700, color: '#a7c8ee' };
const H_SUB: React.CSSProperties = { fontSize: '0.82rem', color: '#8595a5', marginTop: 6, maxWidth: 720, marginInline: 'auto' };
const STAGE: React.CSSProperties = {
  position: 'relative',
  height: '58vh',
  minHeight: 420,
  maxHeight: 620,
  borderRadius: 14,
  overflow: 'hidden',
  border: '1px solid rgba(120,170,220,0.16)',
  background: 'rgba(6,12,22,0.5)',
};
const LEGEND_ROW: React.CSSProperties = {
  position: 'absolute',
  bottom: 10,
  left: 0,
  right: 0,
  display: 'flex',
  flexWrap: 'wrap',
  gap: '5px 14px',
  justifyContent: 'center',
  fontSize: '0.72rem',
  color: '#c1cdd9',
  pointerEvents: 'none',
  textShadow: '0 1px 3px rgba(0,0,0,0.8)',
};
const LEGEND_ITEM: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 5 };
const SWATCH: React.CSSProperties = { width: 12, height: 12, borderRadius: 3, display: 'inline-block', border: '1px solid rgba(255,255,255,0.2)' };
const COMPASS: React.CSSProperties = {
  position: 'absolute',
  top: 12,
  left: 14,
  fontSize: '0.8rem',
  color: 'rgba(190,208,228,0.7)',
  pointerEvents: 'none',
};
const FOOTER: React.CSSProperties = { textAlign: 'center', fontSize: '0.72rem', color: '#6b7886', marginTop: 16, maxWidth: 760, marginInline: 'auto' };
const MAP_PANEL: React.CSSProperties = {
  marginTop: 16,
  borderRadius: 14,
  border: '1px solid rgba(120,170,220,0.16)',
  background: 'rgba(6,12,22,0.5)',
  padding: '12px 16px 18px',
};
const MAP_HEAD: React.CSSProperties = { fontSize: '0.78rem', letterSpacing: 1.5, fontWeight: 700, color: '#9dc0e6', marginBottom: 10, textTransform: 'uppercase' };
const MAP_BODY: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start', justifyContent: 'center' };
const CHECKLIST: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: '4px 22px', maxWidth: 420, fontSize: '0.76rem', color: '#cdd8e4' };
const CHECK_COL: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 170 };
const CHECK_ROW: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 6 };
const CHECK_NUM: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 17,
  height: 17,
  borderRadius: '50%',
  background: 'rgba(10,14,22,0.82)',
  border: '1px solid rgba(200,220,255,0.55)',
  color: '#eaf1fb',
  fontSize: 10,
  fontWeight: 700,
  flex: '0 0 auto',
};
