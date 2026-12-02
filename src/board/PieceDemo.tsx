import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { Canvas } from '@react-three/fiber';
import { Grid, OrbitControls, useProgress } from '@react-three/drei';
import { usePackManifest } from './AssetModel';
import { FittedModel } from './FittedModel';
import { PIECE_WORLD_SCALE } from './pieceScale';
import { lineup, missingArt, type PieceFacts, type TypeKey } from './pieceLineup';
import { MissingPanel, PieceCard, RotateControl, TeamColorPicker, YAW_STEPS } from './PieceDemoPanels';
import { DEFAULT_HEX_CELL_SIZE } from '../lib/planetPresets';
import type { PackManifest } from '../lib/assetResolver';
import { nationColors } from '../styleConstants';
import { supabase } from '../supabaseClient';

/**
 * `/piece-demo` — the **piece lineup**: every distinct piece of art the pack ships, standing on
 * its own hex cell at the size the board would draw it.
 *
 * The planet lineup (`/asset-demo`) answers *does this read as a planet next to the others?*; this
 * answers what decides whether a piece is usable, none of which is visible in a modelling app:
 *
 *   • **does it fit its cell** — every piece is drawn at the one shared art scale
 *     (`pieceScale.ts`), so a piece authored off that scale is too big for its hex or too small to
 *     see, and the card says the percentage outright;
 *   • **does it carry its own colour** — the lineup is drawn in one nation's colour, pickable in
 *     the corner, so the team-coloured regions of the art show (`teamColor.ts`). A piece with no
 *     `#CCCCCC` marker simply shows none, which is itself the thing worth seeing;
 *   • **did we draw it ourselves** — an in-house placeholder is marked as such, and shown ONCE
 *     however many types share it, so the lineup cannot flatter itself;
 *   • **what is not here at all** — the missing panel reads the live `*_types` tables.
 *
 * Nothing here names a file. Pieces come from the manifest, keyed by their DB primary key, so
 * dropping a `.glb` in the pack and naming it in `manifest.json` puts it in this scene — the same
 * "no code change" contract `/asset-demo` gives planets, and the same one `Board.tsx` honours.
 *
 * The hex under each piece is a REAL board cell — flat-top, `DEFAULT_HEX_CELL_SIZE`, the same one
 * `planetLayout` tiles a planet with. Flat-top hexes are 3.00 world units corner to corner and
 * only 2.60 flat to flat, so an eye judging "does this fit" from a screenshot judges the wrong
 * axis half the time.
 *
 * Read-only: it reads the type tables to know what is missing, and writes nothing.
 */

/** Gap between neighbouring cells, in world units. */
const GAP = DEFAULT_HEX_CELL_SIZE * 1.6;

/** Pieces per row before the lineup wraps. A single row of two dozen needs too much zooming. */
const PER_ROW = 6;

interface Slot extends PieceFacts {
  x: number;
  z: number;
}

/** The lineup, in rows of {@link PER_ROW}, centred on the origin. */
function layOut(manifest: PackManifest | null): Slot[] {
  const pieces = lineup(manifest);
  const step = DEFAULT_HEX_CELL_SIZE * 2 + GAP;
  const rowCount = Math.ceil(pieces.length / PER_ROW);
  const depth = Math.max(rowCount - 1, 0) * step;
  return pieces.map((piece, i) => {
    const row = Math.floor(i / PER_ROW);
    const col = i % PER_ROW;
    const inRow = Math.min(PER_ROW, pieces.length - row * PER_ROW);
    const width = Math.max(inRow - 1, 0) * step;
    return { ...piece, x: col * step - width / 2, z: row * step - depth / 2 };
  });
}

/**
 * Every type key the database holds, for the missing-art list.
 *
 * Read live rather than kept in a list here: the three `*_types` tables are the game's own
 * inventory of things that can stand on the board, so a type added to the game shows up as
 * missing art without anyone remembering to update this page.
 */
function useTypeKeys(): { keys: TypeKey[]; error: string | null } {
  const [keys, setKeys] = useState<TypeKey[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([
      supabase.from('unit_types').select('unit_type'),
      supabase.from('facility_types').select('facility_type'),
      supabase.from('settlement_types').select('settlement_type'),
    ])
      .then(([units, facilities, settlements]) => {
        if (!alive) return;
        const failed = [units, facilities, settlements].find((r) => r.error);
        if (failed?.error) {
          setError(failed.error.message);
          return;
        }
        setError(null);
        setKeys([
          ...(units.data ?? []).map((r) => ({ category: 'unit_types' as const, key: r.unit_type })),
          ...(facilities.data ?? []).map((r) => ({
            category: 'facility_types' as const,
            key: r.facility_type,
          })),
          ...(settlements.data ?? []).map((r) => ({
            category: 'settlement_types' as const,
            key: r.settlement_type,
          })),
        ]);
      })
      .catch((err: unknown) => alive && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, []);

  return { keys, error };
}

function LineupScene({
  slots,
  manifest,
  teamColor,
  yawDeg,
  selected,
  onSelect,
  onMeasure,
}: {
  slots: Slot[];
  /** The manifest the slots came from — `FittedModel` resolves the file through it. */
  manifest: PackManifest | null;
  teamColor: string;
  yawDeg: number;
  selected: string | null;
  onSelect: (assetRef: string | null) => void;
  onMeasure: (assetRef: string, mesh: { x: number; z: number }) => void;
}) {
  const yaw = (yawDeg * Math.PI) / 180;

  return (
    <>
      <ambientLight intensity={0.75} />
      <directionalLight position={[8, 14, 10]} intensity={1.5} castShadow />
      <directionalLight position={[-12, 6, -8]} intensity={0.45} />
      <Grid
        args={[200, 200]}
        cellSize={DEFAULT_HEX_CELL_SIZE}
        sectionSize={DEFAULT_HEX_CELL_SIZE * 6}
        cellColor="#1d2b3a"
        sectionColor="#2c4257"
        fadeDistance={90}
        infiniteGrid
      />

      {slots.map((s) => (
        <group key={s.assetRef} position={[s.x, 0, s.z]}>
          {/* One REAL cell: flat-top, so its corners run along X exactly as the board tiles them.
              It is also the click target — a piece can be a thin mast with nothing to hit. */}
          <mesh
            position={[0, 0.01, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(s.assetRef === selected ? null : s.assetRef);
            }}
          >
            <circleGeometry args={[DEFAULT_HEX_CELL_SIZE, 6]} />
            <meshBasicMaterial
              color={s.assetRef === selected ? '#4ea8ff' : '#2a6fb0'}
              transparent
              opacity={s.assetRef === selected ? 0.5 : 0.28}
            />
          </mesh>
          {/* The whole lineup turns together, so a quarter turn compares the same face of every
              piece rather than scrambling the row. */}
          <group rotation={[0, yaw, 0]}>
            <FittedModel
              assetRef={s.assetRef}
              manifest={manifest}
              scale={PIECE_WORLD_SCALE}
              teamColor={teamColor}
              onMeasure={(m) => onMeasure(s.assetRef, m)}
            />
          </group>
        </group>
      ))}

      <OrbitControls minDistance={3} maxDistance={200} target={[0, 1.2, 0]} makeDefault />
    </>
  );
}

export default function PieceDemo() {
  const { active, progress, item } = useProgress();
  const manifest = usePackManifest('base');
  const { keys, error } = useTypeKeys();
  const [nation, setNation] = useState('A');
  const [yawStep, setYawStep] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [mesh, setMesh] = useState<Record<string, { x: number; z: number }>>({});
  const onMeasure = useCallback(
    (ref: string, m: { x: number; z: number }) => setMesh((prev) => ({ ...prev, [ref]: m })),
    [],
  );
  const slots = useMemo(() => layOut(manifest), [manifest]);
  const report = useMemo(() => missingArt(manifest, keys), [manifest, keys]);
  const yawDeg = YAW_STEPS[yawStep % YAW_STEPS.length];
  const open = slots.find((s) => s.assetRef === selected) ?? null;

  return (
    <div style={ROOT}>
      {/* Far enough back for the whole lineup. Clicking empty space clears the open card. */}
      <Canvas
        shadows
        camera={{ position: [0, 26, 30], fov: 50, near: 0.1, far: 500 }}
        onPointerMissed={() => setSelected(null)}
      >
        <LineupScene
          slots={slots}
          manifest={manifest}
          teamColor={nationColors[nation]}
          yawDeg={yawDeg}
          selected={selected}
          onSelect={setSelected}
          onMeasure={onMeasure}
        />
      </Canvas>

      <div style={HUD}>
        <div style={HUD_TITLE}>
          PIECE LINEUP — loaded by <code>asset_ref</code>, drawn at one shared scale (
          <code>pieceScale.ts</code>)
        </div>
        <div style={HUD_META}>
          each piece stands on one REAL board cell (flat-top, 3.00 × 2.60u) at the size the board
          draws it · <strong>click a cell</strong> for its name, date, scale and team colour
        </div>
        <div style={HUD_META}>
          pack <code>base</code> · one model per piece of art, so types that share a placeholder
          appear once · a piece with no material in its <code>.glb</code> renders plain white and
          takes no team colour — that is the export, not the renderer
        </div>
        {active && (
          <div style={HUD_META}>
            loading {Math.round(progress)}% — <code>{item.split('/').pop()}</code>
          </div>
        )}
      </div>

      {/* The card sits in a corner rather than floating over its piece: a label big enough to say
          everything is big enough to hide the model it describes. The selected cell lights up
          instead, which is the link between the two. */}
      {open && (
        <div style={CARD_SLOT}>
          <PieceCard piece={open} authored={mesh[open.assetRef]} onClose={() => setSelected(null)} />
        </div>
      )}

      <div style={CONTROLS}>
        <TeamColorPicker value={nation} onChange={setNation} />
        <RotateControl yawDeg={yawDeg} onRotate={() => setYawStep((s) => s + 1)} />
        <MissingPanel report={report} total={keys.length} error={error} />
      </div>
    </div>
  );
}

// ── Styles ───────────────────────────────────────────────────────────────────
const ROOT: CSSProperties = {
  position: 'relative',
  width: '100vw',
  height: '100vh',
  background: 'radial-gradient(circle at 50% 40%, #0b1a2b 0%, #050608 70%)',
  overflow: 'hidden',
};

const HUD: CSSProperties = {
  position: 'absolute',
  top: 20,
  left: 0,
  right: 0,
  textAlign: 'center',
  // Clear of the controls column on the right, which the heading used to run underneath.
  padding: '0 290px',
  color: '#fff',
  pointerEvents: 'none',
  fontFamily: 'system-ui, sans-serif',
};

const HUD_TITLE: CSSProperties = { fontSize: 13, letterSpacing: 1.5, opacity: 0.9 };

/** Bottom left, clear of the controls and of the lineup itself. */
const CARD_SLOT: CSSProperties = { position: 'absolute', left: 16, bottom: 16 };
const HUD_META: CSSProperties = { fontSize: 11, opacity: 0.6, marginTop: 6 };

/** The corner the founder asked for the colour picker in; rotate and missing stack under it. */
const CONTROLS: CSSProperties = {
  position: 'absolute',
  top: 16,
  right: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  maxWidth: 260,
};
