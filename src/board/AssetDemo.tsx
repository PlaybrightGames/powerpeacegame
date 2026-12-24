import { useCallback, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, Html, Stars, useProgress } from '@react-three/drei';
import { usePackManifest } from './AssetModel';
import { ArtPlanet } from './ArtPlanet';
import type { AssetEntry, PackManifest } from '../lib/assetResolver';

/**
 * `/asset-demo` — the **planet lineup**: every planet in the lineup below,
 * side by side at true relative size, loaded purely by `asset_ref` through the
 * active pack manifest (see `ART_SPEC.md` §6 & §8).
 *
 * It exists to answer one question while art is being iterated: *does this
 * `.glb` read as a planet, and does it sit right next to the others?* Nothing
 * here names a file — swap the `.glb`s in `public/packs/base/planets/…` and
 * this same scene shows the new art with no code change.
 *
 * **Size is data, not art.** Each model is scaled at runtime so its measured
 * footprint matches the `datum_diameter` its manifest entry declares (Acra 32,
 * Magister 42, generated worlds 50). That deliberately ignores whatever units
 * the mesh was exported in, so a re-export at any scale still lines up — and it
 * keeps ART_SPEC §0 honest: the pack data says how big a world is, the art
 * doesn't.
 *
 * Standalone on purpose — it does NOT touch the real `/board` scene or bake any
 * placement/terrain (ART_SPEC §0). The lineup transforms are "stand them in a
 * row so you can compare them", not game positions.
 */

/** Manifest `planets[].key`s to show, left to right. Edit to change the lineup. */
const LINEUP = ['acra_test', 'magister', 'quoron', 'zy_test'];

/** Empty space between neighbouring planets, in board units. */
const GAP = 6;

/** Fallback when a manifest entry omits `datum_diameter` (ART_SPEC §2 tile). */
const DEFAULT_DIAMETER = 50;

// ── Manifest reading ─────────────────────────────────────────────────────────
// `datum_diameter` rides along in the manifest's open extra fields, so it
// arrives as `unknown` and is narrowed here rather than trusted.

function planetEntries(manifest: PackManifest | null): AssetEntry[] {
  if (!manifest) return [];
  const byKey = new Map((manifest.planets ?? []).map((e) => [e.key, e]));
  return LINEUP.map((k) => byKey.get(k)).filter((e): e is AssetEntry => Boolean(e));
}

/** Declared footprint diameter in board units — pack data, never measured art. */
function declaredDiameter(entry: AssetEntry): number {
  const d = Number(entry.datum_diameter);
  return Number.isFinite(d) && d > 0 ? d : DEFAULT_DIAMETER;
}

// ── The lineup ───────────────────────────────────────────────────────────────

interface Slot {
  entry: AssetEntry;
  x: number;
  diameter: number;
}

/** Lay the planets out along X, centred on the origin, spaced by `GAP`. */
function layOut(entries: AssetEntry[]): Slot[] {
  let cursor = 0;
  const slots = entries.map((entry) => {
    const diameter = declaredDiameter(entry);
    const slot = { entry, x: cursor + diameter / 2, diameter };
    cursor += diameter + GAP;
    return slot;
  });
  const width = Math.max(cursor - GAP, 0);
  return slots.map((s) => ({ ...s, x: s.x - width / 2 }));
}

function LineupScene() {
  const manifest = usePackManifest('base');
  const slots = useMemo(() => layOut(planetEntries(manifest)), [manifest]);
  // key → the model's own footprint, filled in once each .glb has loaded.
  const [mesh, setMesh] = useState<Record<string, { x: number; z: number }>>({});
  const record = useCallback(
    (key: string) => (m: { x: number; z: number }) => setMesh((prev) => ({ ...prev, [key]: m })),
    [],
  );

  // NOTE: no preloadAssets() here on purpose. The test planets are hundreds of
  // MB each; warming every manifest asset up front would fetch them all before
  // anything appeared. Each <AssetModel> loads its own on demand instead.

  return (
    <>
      <ambientLight intensity={0.7} />
      <directionalLight position={[40, 70, 50]} intensity={1.6} />
      <directionalLight position={[-60, 20, -40]} intensity={0.4} />
      <Stars radius={400} depth={150} count={2000} factor={8} fade speed={0.4} />

      {slots.map((s) => (
        <group key={s.entry.key}>
          <group position={[s.x, 0, 0]}>
            <ArtPlanet
              assetRef={s.entry.asset_ref}
              manifest={manifest}
              worldRadius={s.diameter / 2}
              align="center"
              onMeasure={record(s.entry.key)}
            />
          </group>
          <Html center position={[s.x, s.diameter * 1.2, 0]} pointerEvents="none">
            <div style={LABEL}>
              <div>{String(s.entry.display_name ?? s.entry.key)}</div>
              <div style={LABEL_DIM}>
                shown at ⌀{s.diameter}
                {mesh[s.entry.key] &&
                  ` · mesh ${Math.round(mesh[s.entry.key].x)}×${Math.round(mesh[s.entry.key].z)}u`}
              </div>
            </div>
          </Html>
        </group>
      ))}

      <OrbitControls minDistance={10} maxDistance={400} target={[0, 14, 0]} />
    </>
  );
}

export default function AssetDemo() {
  const { active, progress, item } = useProgress();
  return (
    <div style={ROOT}>
      <Canvas camera={{ position: [0, 78, 100], fov: 50, near: 0.5, far: 5000 }}>
        <LineupScene />
      </Canvas>
      <div style={HUD}>
        <div style={HUD_TITLE}>PLANET LINEUP — loaded by <code>asset_ref</code>, sized by <code>datum_diameter</code></div>
        <div style={HUD_META}>
          each planet is scaled to the diameter its manifest entry declares · &ldquo;mesh&rdquo; is
          the size it was actually exported at, so the two can disagree
        </div>
        <div style={HUD_META}>
          pack <code>base</code> · drop new <code>.glb</code>s in{' '}
          <code>public/packs/base/planets/…</code> and this scene shows them, no code change
        </div>
        {active && (
          <div style={HUD_META}>
            loading {Math.round(progress)}% — <code>{item.split('/').pop()}</code>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Styles ───────────────────────────────────────────────────────────────────
const ROOT: React.CSSProperties = {
  position: 'relative',
  width: '100vw',
  height: '100vh',
  background: 'radial-gradient(circle at 50% 40%, #0b1a2b 0%, #050608 70%)',
  overflow: 'hidden',
};

const LABEL: React.CSSProperties = {
  background: 'rgba(0,0,0,0.6)',
  color: '#dfe7ef',
  padding: '3px 8px',
  borderRadius: 5,
  fontFamily: 'monospace',
  fontSize: 11,
  lineHeight: 1.45,
  textAlign: 'center',
  whiteSpace: 'nowrap',
  border: '1px solid rgba(255,255,255,0.15)',
};

const LABEL_DIM: React.CSSProperties = { color: '#8fa3b8' };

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

const HUD_TITLE: React.CSSProperties = {
  fontSize: 13,
  letterSpacing: 1.5,
  opacity: 0.9,
};

const HUD_META: React.CSSProperties = {
  fontSize: 11,
  opacity: 0.6,
  marginTop: 6,
};
