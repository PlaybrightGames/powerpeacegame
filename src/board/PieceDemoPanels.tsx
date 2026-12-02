import { useId, useState } from 'react';
import type { CSSProperties } from 'react';
import { cellFill, cellSpan, PIECE_WORLD_SCALE } from './pieceScale';
import type { MissingReport, PieceFacts, TypeKey } from './pieceLineup';
import type { AssetCategory } from '../lib/assetResolver';
import { nationColors } from '../styleConstants';

/**
 * PieceDemoPanels — the flat-DOM parts of the piece lineup (`/piece-demo`): the card that names a
 * piece, the team-colour picker, the rotate control, and the list of pieces the pack still owes.
 *
 * Separate from `PieceDemo.tsx` because that file is a `<Canvas>` — WebGL, untestable in jsdom —
 * and these are the bits a person actually reads and clicks, so they get a real accessibility test
 * (`PieceDemoPanels.test.tsx`, jest-axe). Keeping them here is what makes that possible.
 *
 * Every piece of information here answers a question the founder asked of the art (2026-12-02):
 * what is this, **did we make it ourselves** ("we MUST note that in the label so artists know what
 * they still have to do"), **when did it arrive** (so a stale file is visible rather than guessed
 * at), **can it take a nation's colour**, and **what has no art at all**.
 */

/** Short category tag — `facility_types` reads as noise under a name. */
const TAG: Readonly<Record<AssetCategory, string>> = {
  unit_types: 'unit',
  facility_types: 'facility',
  settlement_types: 'settlement',
  planets: 'planet',
};

// ── Piece card (shown on click, inside the canvas as an Html overlay) ────────

/**
 * Everything known about one piece, shown only while it is selected.
 *
 * Labels used to be on every piece at once: "right now all labels are on top of each other and
 * kinda useless" (founder, 2026-12-02). One at a time means each can say everything instead of
 * fighting its neighbours for room.
 */
export function PieceCard({
  piece,
  authored,
  onClose,
}: {
  piece: PieceFacts;
  /** The model's own footprint, once it has loaded; omitted until then. */
  authored?: { x: number; z: number };
  onClose?: () => void;
}) {
  const fill = authored ? cellFill(authored) : null;
  const span = cellSpan();
  const over = fill ? fill.worst > 1 : false;
  return (
    <div style={CARD} role="group" aria-label={`${piece.label} details`}>
      <div style={CARD_HEAD}>
        <span style={CARD_TITLE}>{piece.label}</span>
        {onClose && (
          <button type="button" onClick={onClose} style={CARD_CLOSE} aria-label="Close details">
            ×
          </button>
        )}
      </div>

      <div style={DIM}>
        {TAG[piece.category]} · <code>{piece.assetRef}</code>
      </div>

      {/* Who drew it. An in-house placeholder is work the artist still has to do, so it is said
          plainly rather than left to be inferred from a name. */}
      {piece.source === 'in_house' ? (
        <div style={WARN}>MADE IN-HOUSE — placeholder, real art still needed</div>
      ) : (
        <div style={OK}>artist art</div>
      )}

      <div style={DIM}>date added: {piece.added ?? 'not recorded'}</div>

      {piece.teamColor ? (
        <div style={OK}>
          takes team colour{piece.teamColorNote ? ` — ${piece.teamColorNote}` : ''}
        </div>
      ) : (
        <div style={WARN}>
          no team colour{piece.teamColorNote ? ` — ${piece.teamColorNote}` : ''}
        </div>
      )}

      {piece.sharedWith.length > 0 && (
        <div style={WARN}>
          one shared model, also drawn for: {piece.sharedWith.join(', ')}
        </div>
      )}

      {fill && authored && (
        <>
          <div style={over ? OVER : FILL}>
            fills {Math.round(fill.worst * 100)}% of its cell
            {over ? ' — OVERHANGS' : ''} ({fill.x >= fill.z ? 'across' : 'deep'})
          </div>
          <div style={DIM}>
            {(authored.x * PIECE_WORLD_SCALE).toFixed(2)} ×{' '}
            {(authored.z * PIECE_WORLD_SCALE).toFixed(2)}u on {span.x.toFixed(2)} ×{' '}
            {span.z.toFixed(2)}u · authored {Math.round(authored.x)}×{Math.round(authored.z)}u
          </div>
        </>
      )}
    </div>
  );
}

// ── Team colour ──────────────────────────────────────────────────────────────

/** Nation letters, in order, as the colour table holds them. */
export const TEAM_CHOICES = Object.keys(nationColors);

/**
 * Pick the nation whose colour the whole lineup is drawn in.
 *
 * Teams have not been assigned colours yet — this is how the art is checked against the range they
 * might get ("Make a team color selection option in the corner of the page so that we can see how
 * it looks/changes for the different colors", founder 2026-12-02). A `<select>` rather than 26
 * swatches, so it is one tab stop and reads out by name.
 */
export function TeamColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (nation: string) => void;
}) {
  const id = useId();
  return (
    <div style={PANEL}>
      <label htmlFor={id} style={PANEL_TITLE}>
        Team colour
      </label>
      <div style={ROW}>
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          style={SELECT}
        >
          {TEAM_CHOICES.map((n) => (
            <option key={n} value={n}>
              Nation {n} — {nationColors[n]}
            </option>
          ))}
        </select>
        {/* Decorative: the colour is already named in the option text above. */}
        <span style={{ ...SWATCH, background: nationColors[value] }} aria-hidden="true" />
      </div>
      <div style={DIM}>
        applied only where the art is marked <code>#CCCCCC</code>
      </div>
    </div>
  );
}

// ── Rotate ───────────────────────────────────────────────────────────────────

/** The four quarter turns, in degrees. */
export const YAW_STEPS = [0, 90, 180, 270] as const;

/**
 * Turn every piece a quarter turn, so each side of a model can be seen.
 *
 * A piece on the board faces one way and the demo is read from one side, so a face the artist put
 * on the back is invisible until the whole lineup turns: "make a cell be able to rotate 90 degrees
 * so we can see each piece from each direction easily" (founder, 2026-12-02).
 */
export function RotateControl({
  yawDeg,
  onRotate,
}: {
  yawDeg: number;
  onRotate: () => void;
}) {
  return (
    <div style={PANEL}>
      <div style={PANEL_TITLE}>Facing</div>
      <button type="button" onClick={onRotate} style={BTN}>
        Rotate 90° — now {yawDeg}°
      </button>
    </div>
  );
}

// ── Missing art ──────────────────────────────────────────────────────────────

function MissingList({ title, keys, tone }: { title: string; keys: TypeKey[]; tone: CSSProperties }) {
  return (
    <>
      <div style={{ ...tone, marginTop: 8, fontWeight: 700 }}>
        {title} ({keys.length})
      </div>
      {keys.length === 0 ? (
        <div style={DIM}>none</div>
      ) : (
        <ul style={LIST}>
          {keys.map((k) => (
            <li key={`${k.category}:${k.key}`}>
              {k.key} <span style={DIM}>· {TAG[k.category]}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * Every type in the database that the pack cannot draw properly yet, in two tiers.
 *
 * It reads the live `*_types` tables rather than a list kept by hand, so adding a type to the game
 * adds it here — the list cannot quietly go stale, which is the only way a list like this is worth
 * showing an artist.
 */
export function MissingPanel({
  report,
  total,
  error,
}: {
  report: MissingReport;
  /** How many type rows were read, so an empty list is distinguishable from an empty table. */
  total: number;
  /** Set when the type tables could not be read — the list would otherwise look complete. */
  error?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const count = report.none.length + report.placeholder.length;
  return (
    <div style={PANEL}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        style={BTN}
      >
        {open ? 'Hide' : 'Show'} pieces we don&rsquo;t have ({count})
      </button>
      {open && (
        <div style={SCROLL}>
          {error ? (
            <div style={WARN}>could not read the type tables: {error}</div>
          ) : (
            <>
              <div style={DIM}>{total} types in the database</div>
              <MissingList title="No art at all" keys={report.none} tone={OVER} />
              <MissingList
                title="Placeholder only (made in-house)"
                keys={report.placeholder}
                tone={WARN}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ── Styles ───────────────────────────────────────────────────────────────────
const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';

const PANEL: CSSProperties = {
  background: 'rgba(6,12,20,0.88)',
  border: '1px solid rgba(255,255,255,0.18)',
  borderRadius: 8,
  padding: '8px 10px',
  color: '#dfe7ef',
  fontFamily: MONO,
  fontSize: 12,
  lineHeight: 1.5,
  minWidth: 210,
};

const PANEL_TITLE: CSSProperties = {
  display: 'block',
  fontSize: 11,
  letterSpacing: 1,
  color: '#9fb4ca',
  marginBottom: 4,
  textTransform: 'uppercase',
};

const ROW: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8 };

const SELECT: CSSProperties = {
  flex: 1,
  background: '#0d1724',
  color: '#e8f0f8',
  border: '1px solid rgba(255,255,255,0.25)',
  borderRadius: 5,
  padding: '3px 5px',
  fontFamily: MONO,
  fontSize: 12,
};

const SWATCH: CSSProperties = {
  width: 18,
  height: 18,
  borderRadius: 4,
  border: '1px solid rgba(255,255,255,0.4)',
  flex: '0 0 auto',
};

const BTN: CSSProperties = {
  width: '100%',
  background: '#14283c',
  color: '#e8f0f8',
  border: '1px solid rgba(255,255,255,0.28)',
  borderRadius: 5,
  padding: '5px 8px',
  fontFamily: MONO,
  fontSize: 12,
  cursor: 'pointer',
  textAlign: 'left',
};

const SCROLL: CSSProperties = { maxHeight: '46vh', overflowY: 'auto', marginTop: 6 };

const LIST: CSSProperties = { margin: '2px 0 0', paddingLeft: 16 };

const CARD: CSSProperties = {
  background: 'rgba(3,8,14,0.92)',
  border: '1px solid rgba(255,255,255,0.3)',
  borderRadius: 7,
  padding: '6px 9px',
  color: '#dfe7ef',
  fontFamily: MONO,
  fontSize: 11.5,
  lineHeight: 1.5,
  textAlign: 'left',
  width: 260,
};

const CARD_HEAD: CSSProperties = {
  display: 'flex',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: 6,
};

const CARD_TITLE: CSSProperties = { fontSize: 13, fontWeight: 700 };

const CARD_CLOSE: CSSProperties = {
  background: 'transparent',
  border: 0,
  color: '#9fb4ca',
  fontSize: 15,
  lineHeight: 1,
  cursor: 'pointer',
  padding: '0 2px',
};

const DIM: CSSProperties = { color: '#8fa3b8' };
/** Good news — and never colour alone: the text says it too. */
const OK: CSSProperties = { color: '#7fd4bd' };
/** Something an artist has to act on. */
const WARN: CSSProperties = { color: '#f2c879' };
/** Over one cell, or no art at all. */
const OVER: CSSProperties = { color: '#ff9a8a', fontWeight: 700 };
/** The fill percentage — the number the lineup exists to show. */
const FILL: CSSProperties = { color: '#7fd4bd', marginTop: 2 };
