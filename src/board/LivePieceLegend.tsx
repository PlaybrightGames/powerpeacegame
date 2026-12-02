import type { PieceKind } from './livePieces';

/**
 * The live-layer readout for `/board`: what the DB-driven pieces on the board are, and
 * how many of each are currently drawn.
 *
 * It exists because the live layer is legitimately empty most of the time — the position
 * columns are nullable and almost nothing has been placed yet — so a blank board would
 * otherwise be indistinguishable from a broken one. Three states:
 *   - **waiting**: game data hasn't arrived (still loading, or nobody is signed in);
 *   - **empty**: data is in, but no row carries a board position yet;
 *   - **populated**: a per-kind count.
 *
 * It also reports how many placed pieces are NOT drawn. Since the board stopped drawing
 * stand-in geometry for types the pack has no art for, a placed row can be genuinely
 * invisible — and a count that says 7 facilities beside a planet showing 3 would be a lie.
 * This is the line that keeps it honest, and it doubles as the art backlog.
 *
 * The glyphs are a per-kind key (square = settlement, circle = facility, triangle = unit).
 *
 * Accessibility: a polite live region, so the count is announced when realtime updates it
 * without stealing focus. The glyphs are decorative (`aria-hidden`) — every one of them is
 * paired with its own text label, and colour is never the only carrier of meaning.
 */

/** Glyph mirroring each 3D marker's silhouette. Decorative — the text label carries it. */
function KindGlyph({ kind }: { kind: PieceKind }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false" style={GLYPH_STYLE}>
      {kind === 'settlement' && <rect x="2.5" y="2.5" width="9" height="9" rx="1" fill={GLYPH_FILL} />}
      {kind === 'facility' && <circle cx="7" cy="7" r="4.8" fill={GLYPH_FILL} />}
      {kind === 'unit' && <path d="M7 2 L12 12 H2 Z" fill={GLYPH_FILL} />}
    </svg>
  );
}

export interface LivePieceLegendProps {
  /** True while the game context is still fetching (or nobody is signed in). */
  loading: boolean;
  /** How many of each kind are placed on the board right now. */
  counts: Record<PieceKind, number>;
  /** Of those, how many the pack has no art for — placed, but not drawn. */
  undrawn?: number;
}

/** Rows are listed in draw order: the fixed structures first, mobile units last. */
const KIND_ROWS: { kind: PieceKind; label: string }[] = [
  { kind: 'settlement', label: 'Settlements' },
  { kind: 'facility', label: 'Facilities' },
  { kind: 'unit', label: 'Units' },
];

export function LivePieceLegend({ loading, counts, undrawn = 0 }: LivePieceLegendProps) {
  const total = counts.settlement + counts.facility + counts.unit;

  return (
    <div style={WRAP_STYLE} role="status" aria-live="polite">
      <h2 style={TITLE_STYLE}>Live board pieces</h2>
      {loading ? (
        <p style={NOTE_STYLE}>Waiting for live game data…</p>
      ) : total === 0 ? (
        <p style={NOTE_STYLE}>No pieces are placed on the board yet.</p>
      ) : (
        <ul style={LIST_STYLE}>
          {KIND_ROWS.map(({ kind, label }) => (
            <li key={kind} style={ROW_STYLE}>
              <KindGlyph kind={kind} />
              <span style={LABEL_STYLE}>{label}</span>
              <span style={COUNT_STYLE}>{counts[kind]}</span>
            </li>
          ))}
        </ul>
      )}
      {!loading && undrawn > 0 && (
        <p style={UNDRAWN_STYLE}>
          {undrawn} placed {undrawn === 1 ? 'piece has' : 'pieces have'} no art in the pack yet, so{' '}
          {undrawn === 1 ? 'it is' : 'they are'} not drawn.
        </p>
      )}
    </div>
  );
}

// ── Styles ───────────────────────────────────────────────────────────────────
// Local palette copies, matching the convention already used by SettingsMenu.tsx
// (the board's chrome deliberately stays out of the global stylesheet).
const TEXT = '#e7ecf2';
const TEXT_DIM = '#94a1b0'; // >4.5:1 on the panel surface
const FONT =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", system-ui, sans-serif';
const MONO = 'ui-monospace, "SF Mono", "JetBrains Mono", "Roboto Mono", Menlo, monospace';
const GLYPH_FILL = '#94a1b0';

const WRAP_STYLE: React.CSSProperties = {
  position: 'absolute',
  bottom: 24,
  left: 26,
  minWidth: 168,
  padding: '10px 14px 11px',
  borderRadius: 10,
  background: 'rgba(10,14,20,0.82)',
  border: '1px solid rgba(255,255,255,0.1)',
  backdropFilter: 'blur(6px)',
  fontFamily: FONT,
  pointerEvents: 'none',
};

const TITLE_STYLE: React.CSSProperties = {
  margin: '0 0 7px',
  fontSize: 12,
  fontWeight: 600,
  color: TEXT,
  letterSpacing: '0.01em',
};

const NOTE_STYLE: React.CSSProperties = {
  margin: 0,
  fontSize: 12,
  fontWeight: 500,
  color: TEXT_DIM,
  maxWidth: 220,
};

const LIST_STYLE: React.CSSProperties = {
  margin: 0,
  padding: 0,
  listStyle: 'none',
  display: 'flex',
  flexDirection: 'column',
  gap: 5,
};

const ROW_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
};

const GLYPH_STYLE: React.CSSProperties = {
  display: 'block',
  flex: '0 0 auto',
};

const LABEL_STYLE: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 500,
  color: TEXT_DIM,
};

const UNDRAWN_STYLE: React.CSSProperties = {
  margin: '8px 0 0',
  paddingTop: 7,
  borderTop: '1px solid rgba(255,255,255,0.09)',
  fontSize: 11.5,
  fontWeight: 500,
  color: TEXT_DIM,
  maxWidth: 220,
  lineHeight: 1.35,
};

const COUNT_STYLE: React.CSSProperties = {
  marginLeft: 'auto',
  fontFamily: MONO,
  fontSize: 12.5,
  fontWeight: 600,
  color: TEXT,
  fontVariantNumeric: 'tabular-nums',
};
