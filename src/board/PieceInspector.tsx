import type { PieceReport, ReportTone } from './pieceReport';

/** Something the player can do to the piece from its card — e.g. Create shipment, Enable. */
export interface InspectorAction {
  key: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

export interface PieceInspectorProps {
  report: PieceReport | null;
  onClose: () => void;
  /**
   * Actions on this piece, right in the card — the founder did not want to go back and forth to the
   * Economy tab to enable a factory or start a shipment.
   */
  actions?: readonly InspectorAction[];
  /** Outcome of the last action, announced like every other board outcome. */
  actionStatus?: { tone: 'success' | 'notice' | 'error'; message: string } | null;
  /** True while an action is in flight: buttons wait. */
  busy?: boolean;
  /**
   * A piece's own Storage section, shown first in place of the plain resource list — a Military
   * Base's pieces and resources in one place (founder, 2026-12-17).
   */
  storage?: React.ReactNode;
  /** Extra sections for this piece, under its facts. */
  children?: React.ReactNode;
}

/**
 * PieceInspector — the card that names a clicked piece and says what it is doing.
 *
 * Presentation only; every word comes from `pieceReport.ts`. It sits top-right, under the interval
 * clock and clear of the dashboard chrome (the same `--pnp-board-inset-*` variables the clock
 * honours), because bottom-left belongs to the shipment panel and bottom-right to the piece bar.
 *
 * Accessibility: a labelled region with a real heading; the status is TEXT (colour only echoes it)
 * and is announced politely when it changes; facts are a definition list; the close button is a
 * real button with a name.
 */
export function PieceInspector({ report, onClose, actions = [], actionStatus = null, busy = false, storage, children }: PieceInspectorProps) {
  if (!report) return null;
  return (
    <section aria-label={`${report.title} details`} style={WRAP}>
      <div style={HEADER}>
        <h2 style={TITLE}>{report.title}</h2>
        <button type="button" style={CLOSE} onClick={onClose} aria-label="Close piece details">
          ×
        </button>
      </div>
      <div style={BODY}>
        <p style={SUB}>{report.subtitle}</p>
        {report.status && (
          <p style={{ ...STATUS, color: TONE[report.status.tone] }} role="status" aria-live="polite">
            {report.status.label}
          </p>
        )}
        {/* Storage first, where it is seen (founder, 2026-12-17: "list first instead of hiding it at the bottom"). */}
        {storage ?? (report.stockLabel && (
          <>
            <h3 style={H3}>{report.stockLabel}</h3>
            {report.stock.length > 0 ? (
              <ul style={UL}>
                {report.stock.map((s) => (
                  <li key={s.resource} style={ROW}>
                    <span style={DT}>{s.resource}</span>
                    <span style={DD}>{s.amount.toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p style={NOTE}>Nothing</p>
            )}
          </>
        ))}
        {actions.length > 0 && (
          <div role="group" aria-label="Actions" style={ACTIONS}>
            {actions.map((a) => (
              <button key={a.key} type="button" style={busy || a.disabled ? ACTION_DISABLED : ACTION} onClick={a.onClick} disabled={busy || a.disabled}>
                {a.label}
              </button>
            ))}
          </div>
        )}
        {actionStatus && (
          <p
            style={{ ...NOTE, color: actionStatus.tone === 'error' ? '#ff9a9a' : TEXT_DIM }}
            role={actionStatus.tone === 'error' ? 'alert' : 'status'}
            aria-live={actionStatus.tone === 'error' ? 'assertive' : 'polite'}
          >
            {actionStatus.message}
          </p>
        )}
        {report.facts.length > 0 && (
          <dl style={DL}>
            {report.facts.map((f) => (
              <div key={f.label} style={ROW}>
                <dt style={DT}>{f.label}</dt>
                <dd style={DD}>{f.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {report.note && <p style={NOTE}>{report.note}</p>}
        {children}
      </div>
    </section>
  );
}

// ── Styles (the board's chrome palette; every colour ≥ 4.5:1 on the panel) ──────────────────
const TEXT = '#e7ecf2';
const TEXT_DIM = '#94a1b0';
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", system-ui, sans-serif';

const TONE: Record<ReportTone, string> = {
  active: '#4fbfa6',
  moving: '#8fb8ff',
  idle: TEXT,
  waiting: '#d6a65c',
  inactive: '#e0685f',
  neutral: TEXT_DIM,
};

const WRAP: React.CSSProperties = {
  position: 'absolute',
  top: 'calc(150px + var(--pnp-board-inset-top, 0px))',
  right: 'calc(18px + var(--pnp-board-inset-right, 0px))',
  width: 260,
  maxHeight: 'calc(100vh - 170px - var(--pnp-board-inset-top, 0px))',
  overflowY: 'auto',
  background: 'rgba(13, 17, 23, 0.94)',
  border: '1px solid rgba(255,255,255,0.1)',
  borderRadius: 5,
  boxShadow: '0 14px 34px rgba(0,0,0,0.55)',
  color: TEXT,
  fontFamily: FONT,
  pointerEvents: 'auto',
};
const HEADER: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
  padding: '10px 12px 9px', borderBottom: '1px solid rgba(255,255,255,0.1)',
};
const TITLE: React.CSSProperties = { margin: 0, fontSize: 13.5, fontWeight: 600 };
const CLOSE: React.CSSProperties = {
  width: 28, height: 28, flex: '0 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'center',
  background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.16)', borderRadius: 6,
  color: TEXT, fontSize: 16, lineHeight: 1, cursor: 'pointer',
};
const BODY: React.CSSProperties = { padding: '10px 12px 12px', display: 'grid', gap: 8 };
const SUB: React.CSSProperties = { margin: 0, fontSize: 12, color: TEXT_DIM };
const STATUS: React.CSSProperties = { margin: 0, fontSize: 13, fontWeight: 600 };
const DL: React.CSSProperties = { margin: 0, display: 'grid', gap: 4 };
const UL: React.CSSProperties = { margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 4 };
const ROW: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 12.5 };
const DT: React.CSSProperties = { color: TEXT_DIM };
const DD: React.CSSProperties = { margin: 0, color: TEXT, fontVariantNumeric: 'tabular-nums', textAlign: 'right' };
const H3: React.CSSProperties = {
  margin: '4px 0 0', fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: TEXT_DIM,
};
const NOTE: React.CSSProperties = { margin: 0, fontSize: 12, color: TEXT_DIM };
const ACTIONS: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 6 };
const ACTION: React.CSSProperties = {
  flex: '1 1 auto', padding: '7px 10px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.18)',
  background: 'rgba(255,255,255,0.06)', color: TEXT, font: '600 12px system-ui, sans-serif', cursor: 'pointer',
};
/** A verb that cannot be used right now: greyed out, and the cursor says so. */
const ACTION_DISABLED: React.CSSProperties = {
  ...ACTION, color: '#8a8a8a', background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.08)', cursor: 'not-allowed',
};
