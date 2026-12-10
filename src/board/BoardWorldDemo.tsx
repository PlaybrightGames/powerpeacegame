import { Canvas } from '@react-three/fiber';
import { OrbitControls, Stars } from '@react-three/drei';
import { HeroPlanet } from './HeroPlanet';

/**
 * `/world-demo` — the full **2×2 board** (`ART_SPEC.md` §1) built from four
 * procedural `HeroPlanet`s, so you can see what the whole world reads like:
 * four smooth terrain planets over open ocean/space, each a different seed,
 * each spinning on its own +Y axis.
 *
 * Standalone preview (no game state). The spins are idle here; in the real board
 * they'd bind to the one interval clock (as `Board.tsx` does) so all four tick
 * together. Placement here is just the 2×2 grid — no gameplay wiring.
 */

// 2×2 slots on the ocean plane (row-major: back-left, back-right, front-left, front-right).
const SPREAD = 4.6;
const SLOTS: [number, number, number][] = [
  [-SPREAD / 2, 0, -SPREAD / 2],
  [SPREAD / 2, 0, -SPREAD / 2],
  [-SPREAD / 2, 0, SPREAD / 2],
  [SPREAD / 2, 0, SPREAD / 2],
];

// A distinct seed + seated piece per planet so the four read as different worlds.
// Every ref here must be real art: a missing one draws `AssetModel`'s fallback box rather than
// failing, so a dead ref looks like a deliberately small piece. Two of these were `pieces/mine`
// until that in-house block was deleted (2026-12-10).
const PLANETS = [
  { seed: 20260806, piece: 'pieces/tank' },
  { seed: 71234509, piece: 'pieces/truck' },
  { seed: 44810127, piece: 'pieces/troops' },
  { seed: 99001723, piece: 'pieces/worker' },
];

const PLANET_SCALE = 0.42;

export default function BoardWorldDemo() {
  return (
    <div style={ROOT}>
      <Canvas shadows camera={{ position: [0, 8.5, 9.5], fov: 48 }}>
        <color attach="background" args={['#04060a']} />
        <ambientLight intensity={0.35} />
        <hemisphereLight args={['#9fc4ff', '#20160f', 0.5]} />
        <directionalLight position={[8, 12, 6]} intensity={1.6} castShadow />
        <Stars radius={120} depth={50} count={3500} factor={4} fade speed={0.25} />

        {/* Ocean / open space the tiles sit in. */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.6, 0]}>
          <planeGeometry args={[40, 40]} />
          <meshStandardMaterial color="#071a2b" roughness={0.85} metalness={0.15} />
        </mesh>

        {PLANETS.map((p, i) => (
          <group key={p.seed} position={SLOTS[i]} scale={PLANET_SCALE}>
            <HeroPlanet
              seed={p.seed}
              radius={6}
              pieceRef={p.piece}
              rings={84}
              sectors={140}
              idleSpin={0.08 + i * 0.015}
            />
          </group>
        ))}

        <OrbitControls enablePan={false} minDistance={5} maxDistance={26} />
      </Canvas>

      <div style={HUD}>
        <div style={TITLE}>THE BOARD — four procedural planets, 2×2</div>
        <div style={META}>
          each a different seed · smooth terrain over open ocean · spins bind to the interval clock in the real board
        </div>
      </div>
    </div>
  );
}

const ROOT: React.CSSProperties = {
  position: 'relative',
  width: '100vw',
  height: '100vh',
  background: 'radial-gradient(circle at 50% 40%, #0b1a2b 0%, #03050a 72%)',
  overflow: 'hidden',
};
const HUD: React.CSSProperties = {
  position: 'absolute',
  top: 20,
  left: 0,
  right: 0,
  textAlign: 'center',
  color: '#fff',
  pointerEvents: 'none',
  fontFamily: 'system-ui, sans-serif',
};
const TITLE: React.CSSProperties = {
  fontSize: '0.9rem',
  letterSpacing: '2px',
  color: '#8fb3d9',
  fontWeight: 700,
};
const META: React.CSSProperties = { fontSize: '0.8rem', color: '#8a97a5', marginTop: 4 };
