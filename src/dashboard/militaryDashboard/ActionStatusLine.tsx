import type React from 'react';
import type { ActionStatus } from './militaryRoster';

/**
 * The one status line under a military panel: what the last action did, in the server's own words.
 *
 * Errors are announced assertively (`role="alert"`); successes and notices politely, so a run of
 * confirmations never interrupts. With nothing to say it still renders an empty polite region, so
 * the first message is announced (a live region has to exist before its content arrives). The tone
 * is also written out ("Error: …") so it never rests on colour alone (WCAG 1.4.1).
 */
export function ActionStatusLine({ status, onDismiss }: { status: ActionStatus | null; onDismiss: () => void }) {
  if (!status) return <div role="status" aria-live="polite" />;
  return (
    <div role={status.tone === 'error' ? 'alert' : 'status'} style={{ ...st.line, ...TONE[status.tone] }}>
      <span>
        {status.tone === 'error' && <strong>Error: </strong>}
        {status.tone === 'notice' && <strong>Note: </strong>}
        {status.message}
      </span>
      <button type="button" onClick={onDismiss} style={st.dismiss}>
        Dismiss
      </button>
    </div>
  );
}

// Text colours chosen for at least 4.5:1 on the panels' #121212 (WCAG 1.4.3).
const TONE: Record<ActionStatus['tone'], React.CSSProperties> = {
  success: { color: '#a5e8bd', borderColor: '#2e7d32', background: 'rgba(46,125,50,0.15)' },
  notice: { color: '#ffe0b2', borderColor: '#b26a00', background: 'rgba(255,179,0,0.10)' },
  error: { color: '#ffcdd2', borderColor: '#c62828', background: 'rgba(198,40,40,0.15)' },
};

const st: Record<string, React.CSSProperties> = {
  line: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '8px',
    margin: '0 0 12px',
    padding: '8px 10px',
    border: '1px solid',
    borderRadius: '4px',
    fontSize: '0.85rem',
    lineHeight: 1.4,
  },
  dismiss: {
    background: 'transparent',
    border: '1px solid currentColor',
    color: 'inherit',
    borderRadius: '4px',
    padding: '2px 8px',
    cursor: 'pointer',
    font: 'inherit',
    fontSize: '0.75rem',
  },
};
