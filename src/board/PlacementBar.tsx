import type { PlaceablePiece, PlacementStatus } from './placementModel';
import { TONE_LABEL } from './placementModel';
import { type PieceKind } from './livePieces';

/**
 * PlacementBar — the `/board` control bar for putting a REAL piece on the board.
 *
 * Placement is a database write (`place_piece()`), so this bar is deliberately explicit:
 * you pick one of your own unplaced pieces, then click a cell. Everything it needs is a
 * prop — it holds no state, does no I/O and knows nothing about three.js, so it can be
 * rendered and asserted on in jsdom.
 *
 * It lives as a CORNER BUTTON beside the display-settings one, not as a bar across the bottom.
 * `/board` is a shared screen — often a TV — and its whole job is showing the planets, so a
 * control that is only wanted while someone is actually placing something has no business
 * covering them. Open state is a viewer preference and persists per device; the component itself
 * stays presentational and takes it as a prop.
 *
 * Accessibility:
 *   - the piece list is a real `<select>` with a real `<label>`, so it is keyboard- and
 *     screen-reader-operable; the modes are buttons carrying `aria-pressed`;
 *   - the toggle is a real button carrying `aria-expanded` and `aria-controls`; the panel keeps
 *     its id while closed (so `aria-controls` stays valid) but is `display: none`, which takes it
 *     out of both the view and the accessibility tree — matching `SettingsMenu`;
 *   - outcomes are announced: benign ones politely via `role="status"`, genuine failures
 *     assertively via `role="alert"`;
 *   - every state word ("Placed", "Not placed", "Placement failed") is TEXT, so colour is
 *     never the only thing distinguishing one outcome from another.
 */

/** Neither `ship` nor `move` has a button here: both start from a piece's card. */
export type BoardMode = 'place' | 'ship' | 'move';

const PANEL_ID = 'board-placement-panel';

export interface PlacementBarProps {
  /** What the board is doing: placing, or a move / shipment started from a piece's card. */
  mode: BoardMode;
  /** The player's own pieces with no board position yet. */
  pieces: readonly PlaceablePiece[];
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  /** Outcome of the last placement attempt (client refusal or server answer). */
  status: PlacementStatus | null;
  /** True while an RPC is in flight — the board ignores clicks until it settles. */
  busy: boolean;
  /** False when nobody is signed in: `/board` renders, but placement needs a nation. */
  signedIn: boolean;
  /** True while the game context is still fetching. */
  loading: boolean;
  /** Collapsed to a single button, so the bar stops covering the board. */
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
}

/** Kind order matches the live legend and the draw order: structures first, units last. */
const KIND_ORDER: PieceKind[] = ['settlement', 'facility', 'unit'];

const KIND_GROUP_LABEL: Record<PieceKind, string> = {
  settlement: 'Settlements',
  facility: 'Facilities',
  unit: 'Units',
};

function placeHint(signedIn: boolean, loading: boolean, hasPieces: boolean, hasSelection: boolean) {
  // `loading` covers BOTH "still fetching" and "nobody is signed in" — the game context
  // never leaves the loading state without a session — so this line has to be true of both
  // (the live legend words its own waiting state the same way for the same reason).
  if (loading) return 'Waiting for game data — placing a piece needs a signed-in nation.';
  if (!signedIn) return 'Sign in to place your pieces on the board.';
  if (!hasPieces) return 'Every piece you own is already on the board.';
  if (!hasSelection) return 'Pick one of your pieces, then click a cell to place it.';
  return 'Click land on a planet to place the selected piece.';
}

export function PlacementBar({
  mode,
  pieces,
  selectedKey,
  onSelect,
  status,
  busy,
  signedIn,
  loading,
  collapsed,
  onCollapsedChange,
}: PlacementBarProps) {
  const hasPieces = pieces.length > 0;
  const selected = pieces.find((p) => p.key === selectedKey) ?? null;

  // Only place mode has a hint of its own; ship and move carry their instructions in their status
  // line. (A shared hint once showed the demo trade route's text under Ship cargo.)
  const hint = placeHint(signedIn, loading, hasPieces, !!selected);

  const open = !collapsed;

  return (
    <div style={WRAP_STYLE}>
      {/* Always in the DOM so `aria-controls` stays valid; `display: none` removes it from view
          and from the accessibility tree when closed. Same contract as SettingsMenu. */}
      <div
        id={PANEL_ID}
        role="group"
        aria-label="Board placement controls"
        style={{ ...PANEL_STYLE, display: open ? 'block' : 'none' }}
      >
        <div style={HEADER_STYLE}>Pieces</div>
        <div style={BODY_STYLE}>
          {mode === 'move' ? (
            <p style={{ ...STATUS_STYLE, color: TEXT_DIM }} role="status" aria-live="polite">
              Moving the unit you chose — click where it should go, or close the panel to stop. A unit
              already on its way is re-routed from wherever it has got to. Start a move from any of
              your units’ cards.
            </p>
          ) : mode === 'ship' ? (
            <p style={{ ...STATUS_STYLE, color: TEXT_DIM }} role="status" aria-live="polite">
              Shipping from the building you chose — click where it should go, or close the panel to
              stop. Start a shipment from any of your buildings’ cards.
            </p>
          ) : (
            <div style={FIELD_STYLE}>
              <label htmlFor="pnp-piece-select" style={LABEL_STYLE}>
                Piece to place
              </label>
              <select
                id="pnp-piece-select"
                style={SELECT_STYLE}
                value={selectedKey ?? ''}
                disabled={!hasPieces || busy}
                onChange={(e) => onSelect(e.target.value === '' ? null : e.target.value)}
              >
                <option value="">{hasPieces ? 'Choose a piece…' : 'Nothing to place'}</option>
                {KIND_ORDER.map((kind) => {
                  const group = pieces.filter((p) => p.kind === kind);
                  if (group.length === 0) return null;
                  return (
                    <optgroup key={kind} label={KIND_GROUP_LABEL[kind]}>
                      {group.map((p) => (
                        <option key={p.key} value={p.key}>
                          {p.label}
                        </option>
                      ))}
                    </optgroup>
                  );
                })}
              </select>
              <span style={COUNT_STYLE}>{pieces.length} unplaced</span>
            </div>
          )}

          {mode === 'place' && <p style={HINT_STYLE}>{hint}</p>}

          {busy && (
            <p style={{ ...STATUS_STYLE, color: TEXT_DIM }} role="status" aria-live="polite">
              Placing…
            </p>
          )}

          {!busy && status && (
            <p
              style={{ ...STATUS_STYLE, color: TONE_COLOR[status.tone] }}
              role={status.tone === 'error' ? 'alert' : 'status'}
              aria-live={status.tone === 'error' ? 'assertive' : 'polite'}
            >
              <strong style={TONE_LABEL_STYLE}>{TONE_LABEL[status.tone]}:</strong> {status.message}
            </p>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={() => onCollapsedChange(open)}
        aria-expanded={open}
        aria-controls={PANEL_ID}
        aria-label="Pieces"
        style={TOGGLE_STYLE}
      >
        <PieceIcon />
      </button>
    </div>
  );
}

/** A stack of blocks — "pieces on the board", distinct from the settings sliders next to it. */
function PieceIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="13" width="8" height="8" rx="1" />
      <rect x="13" y="13" width="8" height="8" rx="1" />
      <rect x="8" y="3" width="8" height="8" rx="1" />
    </svg>
  );
}

// ── Styles ───────────────────────────────────────────────────────────────────
// Local palette copies, matching the convention used by SettingsMenu/LivePieceLegend
// (the board's chrome deliberately stays out of the global stylesheet).
const TEXT = '#e7ecf2';
const TEXT_DIM = '#94a1b0'; // >4.5:1 on the panel surface
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", system-ui, sans-serif';

/** Tone colours are the board's existing signal palette (all ≥4.5:1 on the panel). */
const TONE_COLOR = {
  success: '#4fbfa6',
  notice: '#d6a65c',
  error: '#e0685f',
} as const;

/**
 * Anchored bottom-right, immediately left of the display-settings button, so the two board
 * controls read as a pair and neither one sits over the planets.
 */
const WRAP_STYLE: React.CSSProperties = {
  position: 'absolute',
  bottom: 20,
  right: 68, // clears the 38px settings button + its 20px gutter
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-end',
  gap: 9,
  pointerEvents: 'auto',
  fontFamily: FONT,
};

const PANEL_STYLE: React.CSSProperties = {
  width: 300,
  background: 'rgba(13, 17, 23, 0.94)',
  border: '1px solid rgba(255,255,255,0.1)',
  borderRadius: 5,
  boxShadow: '0 14px 34px rgba(0,0,0,0.55)',
  overflow: 'hidden',
};

const HEADER_STYLE: React.CSSProperties = {
  padding: '10px 14px 9px',
  borderBottom: '1px solid rgba(255,255,255,0.1)',
  color: TEXT,
  fontSize: 12.5,
  fontWeight: 600,
  letterSpacing: '0.01em',
};

const BODY_STYLE: React.CSSProperties = {
  padding: '13px 14px 14px',
  display: 'flex',
  flexDirection: 'column',
  gap: 11,
};

const TOGGLE_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 38,
  height: 38,
  color: TEXT_DIM,
  background: 'rgba(13, 17, 23, 0.94)',
  border: '1px solid rgba(255,255,255,0.1)',
  borderRadius: 4,
  cursor: 'pointer',
  boxShadow: '0 6px 18px rgba(0,0,0,0.45)',
};

/** One labelled control and its readout, stacked to fit the panel's width. */
const FIELD_STYLE: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: 6,
};


const LABEL_STYLE: React.CSSProperties = {
  fontSize: 12.5,
  fontWeight: 600,
  color: TEXT,
};

const SELECT_STYLE: React.CSSProperties = {
  width: '100%',
  padding: '7px 9px',
  borderRadius: 8,
  border: '1px solid rgba(255,255,255,0.18)',
  background: '#12181f',
  color: TEXT,
  font: '500 13px system-ui, sans-serif',
};

const COUNT_STYLE: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 500,
  color: TEXT_DIM,
};

const HINT_STYLE: React.CSSProperties = {
  margin: 0,
  fontSize: 12,
  fontWeight: 500,
  color: TEXT_DIM,
};

const STATUS_STYLE: React.CSSProperties = {
  margin: 0,
  fontSize: 12.5,
  fontWeight: 500,
  maxWidth: 640,
};

const TONE_LABEL_STYLE: React.CSSProperties = {
  fontWeight: 700,
};
