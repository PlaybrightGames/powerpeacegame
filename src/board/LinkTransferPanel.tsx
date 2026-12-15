/**
 * LinkTransferPanel — move resources along a link, with no shipment and no travel time.
 *
 * This is what linking is FOR. The founder's requirement was "no shipment is needed to exchange
 * resources between them"; until this panel existed a link drew a line and did nothing.
 *
 * A transfer may cross nations: since 20261214160000 that is allowed while a trade-link contract is
 * live between the two, and the server re-checks the contract on every move rather than trusting the
 * link row, because nothing deletes a link when its contract ends.
 *
 * A panel rather than more verbs on the piece card: a transfer needs three decisions (where, what,
 * how much) and the cards were already getting busy. It sits in the bottom band for the same
 * load-bearing reason ShipmentPanel does — the dashboard chrome is painted above the board and eats
 * clicks anywhere else — and opts back into pointer events, without which every control here is
 * visible and dead.
 */
import type { Stock } from '../lib/inventory';
import type { PlacementStatus } from './placementModel';

export interface TransferTarget {
  key: string;
  label: string;
}

export function LinkTransferPanel({
  originLabel,
  targets,
  selectedTarget,
  onSelectTarget,
  stock,
  resource,
  onResourceChange,
  amount,
  onAmountChange,
  refusal,
  status,
  busy,
  onSend,
  onClose,
}: {
  originLabel: string;
  targets: readonly TransferTarget[];
  selectedTarget: string | null;
  onSelectTarget: (key: string) => void;
  /** What the origin holds that the chosen target can actually store. */
  stock: readonly Stock[];
  resource: string | null;
  onResourceChange: (resource: string) => void;
  amount: string;
  onAmountChange: (amount: string) => void;
  /** Why Send is disabled, in words. */
  refusal: string | null;
  status: PlacementStatus | null;
  busy: boolean;
  onSend: () => void;
  onClose: () => void;
}) {
  const held = stock.find((s) => s.resource === resource)?.amount ?? 0;
  const canSend = !busy && !refusal && selectedTarget !== null && resource !== null;

  return (
    <section style={WRAP} aria-label="Send resources along a link">
      <header style={HEADER}>
        <h2 style={TITLE}>Send from {originLabel}</h2>
        <button type="button" style={CLOSE} onClick={onClose} aria-label="Close transfer panel">
          ×
        </button>
      </header>

      <div style={BODY}>
        {targets.length === 0 ? (
          // Being IN a link is not the same as having somewhere to send: the other members may
          // have gone from the board since the link was made.
          <p style={NOTE}>Nothing in this link can receive resources from here.</p>
        ) : (
          <>
            <label style={LABEL} htmlFor="link-transfer-target">
              Send to
            </label>
            <select
              id="link-transfer-target"
              style={FIELD}
              value={selectedTarget ?? ''}
              onChange={(e) => onSelectTarget(e.target.value)}
            >
              {targets.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>

            <label style={LABEL} htmlFor="link-transfer-resource">
              Resource
            </label>
            {stock.length === 0 ? (
              <p style={NOTE}>
                Nothing here can go to that piece — either this one is empty, or it holds only things
                that one cannot store.
              </p>
            ) : (
              <select
                id="link-transfer-resource"
                style={FIELD}
                value={resource ?? ''}
                onChange={(e) => onResourceChange(e.target.value)}
              >
                {stock.map((s) => (
                  <option key={s.resource} value={s.resource}>
                    {s.resource} ({s.amount})
                  </option>
                ))}
              </select>
            )}

            {stock.length > 0 && (
              <>
                <label style={LABEL} htmlFor="link-transfer-amount">
                  Amount (of {held})
                </label>
                <div style={ROW}>
                  <input
                    id="link-transfer-amount"
                    style={{ ...FIELD, flex: 1 }}
                    type="number"
                    min={1}
                    max={held}
                    step={1}
                    inputMode="numeric"
                    value={amount}
                    onChange={(e) => onAmountChange(e.target.value)}
                  />
                  <button
                    type="button"
                    style={FIELD}
                    onClick={() => onAmountChange(String(held))}
                    disabled={held <= 0}
                  >
                    All
                  </button>
                </div>
              </>
            )}

            {refusal && (
              <p style={NOTE} role="status">
                {refusal}
              </p>
            )}

            <button type="button" style={{ ...SEND, opacity: canSend ? 1 : 0.5 }} disabled={!canSend} onClick={onSend}>
              {busy ? 'Sending…' : 'Send'}
            </button>
          </>
        )}

        {status && (
          <p style={{ ...NOTE, color: status.tone === 'error' ? '#ff9a9a' : TEXT_DIM }} role="status">
            {status.message}
          </p>
        )}
      </div>
    </section>
  );
}

// ── Styles ───────────────────────────────────────────────────────────────────
// Local palette copy, matching ShipmentPanel/PlacementBar: the board's chrome deliberately stays
// out of the global stylesheet.
const TEXT = '#e7ecf2';
const TEXT_DIM = '#94a1b0';
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", system-ui, sans-serif';

const WRAP: React.CSSProperties = {
  position: 'absolute',
  bottom: 150,
  left: 26,
  width: 300,
  maxHeight: 'max(220px, calc(100vh - 260px))',
  overflowY: 'auto',
  borderRadius: 10,
  background: 'rgba(10,14,20,0.92)',
  border: '1px solid rgba(255,255,255,0.12)',
  backdropFilter: 'blur(6px)',
  fontFamily: FONT,
  color: TEXT,
  // Without this every control here is visible and dead: the board's chrome layer is
  // pointer-events:none and each panel has to opt back in.
  pointerEvents: 'auto',
};

const HEADER: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '10px 12px',
  borderBottom: '1px solid rgba(255,255,255,0.09)',
};

const TITLE: React.CSSProperties = { margin: 0, fontSize: 12.5, fontWeight: 600 };

/** 28px square: WCAG 2.5.8 wants at least 24, and a glyph-sized button reads as broken. */
const CLOSE: React.CSSProperties = {
  background: 'none',
  border: 'none',
  color: TEXT_DIM,
  fontSize: 17,
  lineHeight: 1,
  cursor: 'pointer',
  width: 28,
  height: 28,
};

const BODY: React.CSSProperties = { padding: '10px 12px 12px', display: 'grid', gap: 6 };

const LABEL: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  color: TEXT_DIM,
  letterSpacing: '0.02em',
  textTransform: 'uppercase',
};

const ROW: React.CSSProperties = { display: 'flex', gap: 6 };

const FIELD: React.CSSProperties = {
  background: 'rgba(255,255,255,0.06)',
  border: '1px solid rgba(255,255,255,0.14)',
  borderRadius: 6,
  color: TEXT,
  fontSize: 12.5,
  padding: '5px 7px',
  fontFamily: FONT,
};

const NOTE: React.CSSProperties = { margin: 0, fontSize: 11.5, color: TEXT_DIM, lineHeight: 1.4 };

const SEND: React.CSSProperties = {
  ...FIELD,
  marginTop: 2,
  padding: '7px 9px',
  fontWeight: 600,
  cursor: 'pointer',
  background: 'rgba(127,209,168,0.16)',
  borderColor: 'rgba(127,209,168,0.45)',
};
