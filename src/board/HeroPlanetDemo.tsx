import { useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, Stars } from '@react-three/drei';
import { HeroPlanet } from './HeroPlanet';

/**
 * `/planet-demo` — the hero-planet vertical slice (see `HeroPlanet.tsx`).
 *
 * A single procedurally-generated, textured planet: seeded hex heightfield
 * terrain (mountains/valleys), ocean at the datum, atmosphere, a piece seated on
 * the peak, spinning idly. "New seed" regenerates a whole new planet from the
 * same code — the point of a generative world. Standalone (no game state); the
 * spin can be bound to the live interval clock exactly as `Board.tsx` does.
 */
export default function HeroPlanetDemo() {
  const [seed, setSeed] = useState(20260806);

  return (
    <div style={ROOT}>
      <Canvas shadows camera={{ position: [0, 3.6, 6.2], fov: 50 }}>
        <color attach="background" args={['#05070d']} />
        <ambientLight intensity={0.35} />
        <hemisphereLight args={['#9fc4ff', '#20160f', 0.5]} />
        <directionalLight position={[6, 8, 4]} intensity={1.6} castShadow />
        <Stars radius={90} depth={40} count={2500} factor={4} fade speed={0.3} />
        <HeroPlanet key={seed} seed={seed} radius={6} />
        <OrbitControls enablePan={false} minDistance={3} maxDistance={16} autoRotate={false} />
      </Canvas>

      <div style={HUD}>
        <div style={TITLE}>HERO PLANET — procedural, textured, heightfield-driven</div>
        <div style={META}>
          seed <code>{seed}</code> · terrain conforms to the per-hex heightfield · piece seated on the peak
        </div>
      </div>

      <button style={BTN} onClick={() => setSeed((s) => (s * 1103515245 + 12345) & 0x7fffffff)}>
        ↻ New seed
      </button>
    </div>
  );
}

const ROOT: React.CSSProperties = {
  position: 'relative',
  width: '100vw',
  height: '100vh',
  background: 'radial-gradient(circle at 50% 35%, #0b1a2b 0%, #04060a 70%)',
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

const BTN: React.CSSProperties = {
  position: 'absolute',
  bottom: 24,
  left: '50%',
  transform: 'translateX(-50%)',
  padding: '8px 18px',
  background: 'rgba(20,40,66,0.85)',
  color: '#cfe3ff',
  border: '1px solid rgba(120,170,220,0.4)',
  borderRadius: 8,
  fontFamily: 'system-ui, sans-serif',
  fontSize: 14,
  cursor: 'pointer',
};
