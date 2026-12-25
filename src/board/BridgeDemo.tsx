/**
 * BridgeDemo — the bridge sections the board builds from the one bridge model, laid out on the piece
 * demo page so they can be looked at without placing any: one section on its own, a 3-section bridge,
 * a 3-section bridge whose middle was destroyed, and a 2-section bridge whose far bank is lower.
 */
import { Html } from '@react-three/drei';
import type { PackManifest } from '../lib/assetResolver';
import type { SectionEnd } from '../lib/bridgeGeometry';
import { DEFAULT_HEX_CELL_SIZE } from '../lib/planetPresets';
import { BridgeSection } from './BridgeSection';
import type { DeckPlacement } from './bridgeBoard';
import { PIECE_WORLD_SCALE } from './pieceScale';

const STEP = Math.sqrt(3) * DEFAULT_HEX_CELL_SIZE;

type Section = { minus: SectionEnd; plus: SectionEnd; dropPlus?: number } | null;

/** Each example: its label and its cells in a row (null = an empty cell, a gap). */
const EXAMPLES: { label: string; cells: Section[] }[] = [
  { label: '1 section', cells: [{ minus: 'ramp', plus: 'ramp' }] },
  {
    label: '3 sections',
    cells: [
      { minus: 'ramp', plus: 'join' },
      { minus: 'join', plus: 'join' },
      { minus: 'join', plus: 'ramp' },
    ],
  },
  {
    label: 'middle section destroyed',
    cells: [{ minus: 'ramp', plus: 'broken' }, null, { minus: 'broken', plus: 'ramp' }],
  },
  {
    label: 'far bank lower',
    cells: [{ minus: 'ramp', plus: 'join' }, { minus: 'join', plus: 'ramp', dropPlus: 0.25 }],
  },
];

function deck(s: NonNullable<Section>): DeckPlacement {
  return {
    base: 0.3,
    scale: PIECE_WORLD_SCALE,
    shape: {
      length: STEP / PIECE_WORLD_SCALE,
      ends: { minus: s.minus, plus: s.plus },
      drop: { minus: 0, plus: (s.dropPlus ?? 0) / PIECE_WORLD_SCALE },
    },
  };
}

const LABEL: React.CSSProperties = {
  color: '#cfe3f7',
  font: '600 12px system-ui, sans-serif',
  whiteSpace: 'nowrap',
  background: 'rgba(10, 20, 30, 0.7)',
  padding: '2px 6px',
  borderRadius: 4,
};

/** Room between two examples. */
const EXAMPLE_GAP = STEP;

/** How wide the row of examples is, in world units — so the page can frame it. */
export const BRIDGE_DEMO_WIDTH =
  EXAMPLES.reduce((n, e) => n + e.cells.length * STEP, 0) + EXAMPLE_GAP * (EXAMPLES.length - 1);

/** The four examples in one row along X, centred on `z`. */
export function BridgeDemoRow({ manifest, z }: { manifest: PackManifest | null; z: number }) {
  const widths = EXAMPLES.map((e) => e.cells.length * STEP);
  let x = -BRIDGE_DEMO_WIDTH / 2;
  return (
    <group position={[0, 0, z]}>
      <Html center position={[0, 1.4, -STEP * 0.8]} pointerEvents="none" style={{ pointerEvents: 'none' }}>
        <div style={LABEL}>Bridge sections — cut from the one bridge model</div>
      </Html>
      {EXAMPLES.map((ex, i) => {
        const start = x;
        x += widths[i] + EXAMPLE_GAP;
        return (
          <group key={ex.label} position={[start + STEP / 2, 0, 0]}>
            <Html center position={[(ex.cells.length - 1) * STEP * 0.5, 0.9, 0]} pointerEvents="none" style={{ pointerEvents: 'none' }}>
              <div style={LABEL}>{ex.label}</div>
            </Html>
            {ex.cells.map((s, k) =>
              s ? (
                <BridgeSection
                  key={k}
                  manifest={manifest}
                  position={[k * STEP, 0.3, 0]}
                  deck={deck(s)}
                  facing={0}
                />
              ) : null,
            )}
            {/* water under them, so "beneath" reads */}
            <mesh position={[(ex.cells.length - 1) * STEP * 0.5, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[ex.cells.length * STEP, DEFAULT_HEX_CELL_SIZE * 1.4]} />
              <meshBasicMaterial color="#1f5f8f" transparent opacity={0.55} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}
