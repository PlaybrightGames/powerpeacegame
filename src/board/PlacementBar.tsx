import type { PlaceablePiece, PlacementStatus } from './placementModel';
import { TONE_LABEL } from './placementModel';
import { type PieceKind } from './livePieces';
import { isMilitaryVerb, type MilitaryVerb } from './militaryBoard';
import { isCombatVerb, type CombatVerb } from './combatBoard';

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
/**
 * `adminMove` is the HOST re-placing any nation's piece: the next cell click moves it there.
 * Separate from `move`, which routes a UNIT along a journey — this one writes a position
 * directly through place_piece() and applies to structures too.
 */
// 'link' is the chooser: clicks pick which adjacent pieces go in one trading link, up to three.
/**
 * The military pickers (founder's rules 3-5, 2026-12-15), each started from a piece's card: clicks
 * pick the host to attach a rider to (`attach`), the carrier to load a piece onto (`load`), where a
 * detached rider goes (`detach`), or where a piece aboard a carrier goes (`unload`). The choice is
 * made in the picker panel or on the board, and confirmed in the panel.
 */
export type BoardMode = 'place' | 'ship' | 'move' | 'adminMove' | 'link' | MilitaryVerb | CombatVerb;

/** What the bar says while a picker is open — the choosing itself happens in the picker panel. */
const MILITARY_MODE_TEXT: Record<MilitaryVerb, string> = {
  attach: 'Attaching the piece you chose — pick its host in the panel on the left, or click a glowing piece.',
  load: 'Loading the piece you chose — pick the carrier in the panel on the left, or click a glowing piece.',
  detach: 'Detaching a rider — pick where it goes in the panel on the left, or click a glowing cell.',
  unload: 'Unloading a piece — pick where it goes in the panel on the left, or click a glowing spot.',
  combine: 'Combining — pick the unit to join it in the panel on the left, or click it on the board.',
  split: 'Splitting a group — choose how many and where they stand in the panel on the left, or click a glowing cell.',
};

/** What the bar says while a launch or an attack is being aimed (rules 8, 9, 11). */
const COMBAT_MODE_TEXT: Record<CombatVerb, string> = {
  launch: 'Aiming a missile — click a cell on any planet or in open space, or pick a piece in the panel on the left.',
  attack: 'Choosing a target — click a rival piece, or pick one in the panel on the left.',
};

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
  /** Quarter-turn the next structure will be placed at, in degrees (0/90/180/270). */
  facing: number;
  /**
   * The 3D preview of the selected piece at `facing`, supplied by the board.
   *
   * A SLOT rather than a `<PiecePreview>` rendered here, because this bar deliberately knows
   * nothing about three.js (see the note above) — that is what lets its tests run in jsdom. The
   * board owns the canvas; the bar only decides where it sits and when it is shown.
   */
  preview?: React.ReactNode;
  /** Step to the next facing. */
  onRotate: () => void;
  /**
   * How far one press turns the piece, in degrees: 90 for buildings, 60 for a bridge section, which
   * faces any of the six hex directions (`lib/bridges.ts`). Default 90.
   */
  rotateStep?: number;
  /**
   * True once the player has put the piece on a cell but not yet confirmed it.
   *
   * The bar is told WHETHER something is pending, not what or where: the piece itself is on the
   * board, which is the whole point of the step (`pendingPlacement.ts`). All this changes here is
   * which controls are on offer.
   */
  pendingPlacement?: boolean;
  /** Commit the pending placement — the one write in the flow. */
  onConfirmPlacement?: () => void;
  /** Take it back off the board without writing anything. */
  onCancelPlacement?: () => void;
  /** Said above "Place it here" when the host's pending piece is off that nation's land. */
  pendingWarning?: string | null;
}

/**
 * Kind order matches the live legend and the draw order: structures first, units last. Units
 * stored in a Military Base get a group of their own, because they follow a different rule —
 * they may only go on a cell touching their base (rule 2).
 */
type PieceGroup = PieceKind | 'from-base';
const GROUP_ORDER: PieceGroup[] = ['settlement', 'facility', 'unit', 'from-base'];

const GROUP_LABEL: Record<PieceGroup, string> = {
  settlement: 'Settlements',
  facility: 'Facilities',
  unit: 'Units',
  'from-base': 'In a base',
};

const groupOf = (p: PlaceablePiece): PieceGroup => (p.base ? 'from-base' : p.kind);

function placeHint(
  signedIn: boolean,
  loading: boolean,
  hasPieces: boolean,
  hasSelection: boolean,
  fromBase: boolean,
) {
  // `loading` covers BOTH "still fetching" and "nobody is signed in" — the game context
  // never leaves the loading state without a session — so this line has to be true of both
  // (the live legend words its own waiting state the same way for the same reason).
  if (loading) return 'Waiting for game data — placing a piece needs a signed-in nation.';
  if (!signedIn) return 'Sign in to place your pieces on the board.';
  if (!hasPieces) return 'Every piece you own is already on the board.';
  if (!hasSelection) return 'Pick one of your pieces, then click a cell to place it.';
  // Rule 2: a piece leaving a base may only go right next to it, so say so before the first click.
  if (fromBase) return 'Click a glowing cell touching its Military Base to place it there.';
  return 'Click land on a planet to place the selected piece.';
}

/**
 * What to say once the piece is standing on the board waiting to be confirmed.
 *
 * It names the move gesture because there is no control for it: clicking another cell moves the
 * piece, and a gesture nobody mentions is a gesture nobody finds.
 */
function pendingHint(canRotate: boolean): string {
  return canRotate
    ? 'Look it over. Click another cell to move it, rotate it, then place it.'
    : 'Look it over. Click another cell to move it, then place it.';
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
  facing,
  onRotate,
  rotateStep = 90,
  preview,
  pendingPlacement = false,
  onConfirmPlacement,
  onCancelPlacement,
  pendingWarning,
}: PlacementBarProps) {
  const hasPieces = pieces.length > 0;
  const selected = pieces.find((p) => p.key === selectedKey) ?? null;

  // Only place mode has a hint of its own; ship and move carry their instructions in their status
  // line. (A shared hint once showed the demo trade route's text under Ship cargo.)
  const canRotate = !!selected && selected.kind !== 'unit';
  const hint = pendingPlacement
    ? pendingHint(canRotate)
    : placeHint(signedIn, loading, hasPieces, !!selected, !!selected?.base);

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
          {isMilitaryVerb(mode) ? (
            <p style={{ ...STATUS_STYLE, color: TEXT_DIM }} role="status" aria-live="polite">
              {MILITARY_MODE_TEXT[mode]}
            </p>
          ) : isCombatVerb(mode) ? (
            <p style={{ ...STATUS_STYLE, color: TEXT_DIM }} role="status" aria-live="polite">
              {COMBAT_MODE_TEXT[mode]}
            </p>
          ) : mode === 'adminMove' ? (
            <p style={{ ...STATUS_STYLE, color: TEXT_DIM }} role="status" aria-live="polite">
              Host: moving the piece you chose — click the cell to put it on. It keeps the facing
              it already has; rotate it from its card afterwards. Close the panel to stop.
            </p>
          ) : mode === 'move' ? (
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
                {GROUP_ORDER.map((kind) => {
                  const group = pieces.filter((p) => groupOf(p) === kind);
                  if (group.length === 0) return null;
                  return (
                    <optgroup key={kind} label={GROUP_LABEL[kind]}>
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
              {/* EVERY piece gets a preview, units included (founder, 2026-12-12): seeing what you
                  are about to put on the board is worth as much for a truck as for a factory. The
                  board previews a unit at 0° — see the `preview` slot it passes in. */}
              {selected && preview}
              {/* ROTATE is structures only. A unit's heading comes from its route, so offering to
                  turn one would promise something the board does not keep. Hidden rather than
                  disabled: a control that can never apply to the chosen piece is noise, not
                  feedback. It sits under the preview so the turn and its result read as one thing. */}
              {selected && selected.kind !== 'unit' && (
                <button
                  type="button"
                  onClick={onRotate}
                  disabled={busy}
                  style={ROTATE_STYLE}
                  aria-label={`Rotate the piece before placing it. Currently facing ${facing} degrees.`}
                >
                  Rotate {rotateStep}° — facing {facing}°
                </button>
              )}
              {/* CONFIRM PLACEMENT. Shown only once the piece is standing on a cell, because until
                  then there is nothing to confirm — and hidden again the moment it is written, so
                  the panel never offers to place a piece that is already placed. The board owns
                  both verbs; this bar only decides when they are on offer. */}
              {pendingPlacement && pendingWarning && (
                <p style={{ ...STATUS_STYLE, color: '#ffcc80' }} role="alert">
                  {pendingWarning} Place it here anyway?
                </p>
              )}
              {pendingPlacement && (
                <div style={CONFIRM_ROW_STYLE}>
                  <button
                    type="button"
                    onClick={onConfirmPlacement}
                    disabled={busy}
                    style={CONFIRM_STYLE}
                  >
                    Place it here
                  </button>
                  <button
                    type="button"
                    onClick={onCancelPlacement}
                    disabled={busy}
                    style={CANCEL_STYLE}
                    aria-label="Cancel this placement and take the piece back off the board"
                  >
                    Cancel
                  </button>
                </div>
              )}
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

const CONFIRM_ROW_STYLE: React.CSSProperties = {
  marginTop: 8,
  display: 'flex',
  gap: 8,
};

/**
 * The one button in this panel that writes anything, so it is the one that looks like it.
 *
 * Deliberately louder than `ROTATE_STYLE`: rotating and moving are free and reversible, placing is
 * neither — a nation cannot move or turn its own piece once it is down (founder, 2026-12-11), which
 * is the whole reason this step exists.
 */
const CONFIRM_STYLE: React.CSSProperties = {
  flex: 2,
  padding: '7px 10px',
  font: 'inherit',
  fontWeight: 600,
  color: '#07121d',
  background: '#5ec2ff',
  border: '1px solid #5ec2ff',
  borderRadius: 4,
  cursor: 'pointer',
};

const CANCEL_STYLE: React.CSSProperties = {
  flex: 1,
  padding: '7px 10px',
  font: 'inherit',
  color: TEXT_DIM,
  background: 'rgba(255,255,255,0.06)',
  border: '1px solid rgba(255,255,255,0.18)',
  borderRadius: 4,
  cursor: 'pointer',
};

const ROTATE_STYLE: React.CSSProperties = {
  marginTop: 8,
  width: '100%',
  padding: '6px 10px',
  font: 'inherit',
  color: TEXT_DIM,
  background: 'rgba(255,255,255,0.06)',
  border: '1px solid rgba(255,255,255,0.18)',
  borderRadius: 4,
  cursor: 'pointer',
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
