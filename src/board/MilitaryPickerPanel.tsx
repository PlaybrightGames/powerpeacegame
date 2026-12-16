/**
 * MilitaryPickerPanel — the choosing half of attach, load, detach and unload (founder's rules 3-5,
 * 2026-12-15), and of combining and splitting a group of Troops or Space Fighters (R2-7,
 * 2026-12-16). A split also asks HOW MANY split off, chosen here above the cells.
 *
 * Each starts from a verb on a piece's card ("Attach to…", "Load onto carrier…", "Detach …",
 * "Unload …") and needs one decision: which host, which carrier, which cell, which base. The
 * options are listed here AND glow on the board, where clicking one picks it too; nothing is
 * written until Confirm. The list is what makes the choice keyboard- and screen-reader-operable —
 * the board's 3D canvas is neither.
 *
 * Presentation only: every option, word and refusal comes from `militaryBoard.ts`, and every
 * server answer is shown as the server worded it.
 *
 * It sits in the bottom band, where ShipmentPanel does and for the same load-bearing reason: the
 * dashboard chrome is painted above the board and eats clicks anywhere else. It opts back into
 * pointer events, without which every control here would be visible and dead.
 */
import { useId } from 'react';
import type { PlacementStatus } from './placementModel';

export interface PickerOptionView {
  key: string;
  label: string;
}

export interface MilitaryPickerPanelProps {
  /** "Attach Cruise Missile #3". */
  title: string;
  /** One line on how to choose. */
  instructions: string;
  /** The options under their headings ("Hosts in touching cells", "Store it in a Military Base"…). */
  groups: readonly { label: string; options: readonly PickerOptionView[] }[];
  /** Why there is nothing to pick; shown instead of the list. */
  empty: string | null;
  selectedKey: string | null;
  onSelect: (key: string) => void;
  /** What Confirm says for the chosen option: "Attach it", "Put it down", "Store it"… */
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** The outcome of the last confirm — the server's own sentence. */
  status: PlacementStatus | null;
  /** True while the call is in flight. */
  busy: boolean;
  /** True while the game is paused: look, but nothing can be confirmed. */
  paused?: boolean;
  /** Said instead of confirming while the game is paused. */
  pausedNotice?: string;
  /**
   * Split only: how many members split off — "How many split off", the counts on offer, the one
   * chosen. Every option's call carries the chosen count, so changing it re-labels Confirm.
   */
  count?: { label: string; value: number; choices: readonly number[]; onChange: (count: number) => void };
}

export function MilitaryPickerPanel({
  title,
  instructions,
  groups,
  empty,
  selectedKey,
  onSelect,
  confirmLabel,
  onConfirm,
  onCancel,
  status,
  busy,
  paused = false,
  pausedNotice,
  count,
}: MilitaryPickerPanelProps) {
  const countId = useId();
  const hasOptions = groups.some((g) => g.options.length > 0);
  const canConfirm = hasOptions && selectedKey !== null && !busy && !paused;

  return (
    <section style={WRAP} aria-label={title}>
      <header style={HEADER}>
        <h2 style={TITLE}>{title}</h2>
        <button type="button" style={CLOSE} onClick={onCancel} aria-label="Cancel and close">
          ×
        </button>
      </header>

      <div style={BODY}>
        {!hasOptions ? (
          <p style={NOTE}>{empty ?? 'There is nothing to choose from here.'}</p>
        ) : (
          <>
            <p style={NOTE}>{instructions}</p>
            {count && count.choices.length > 0 && (
              <div style={COUNT_ROW}>
                <label htmlFor={countId} style={COUNT_LABEL}>
                  {count.label}
                </label>
                <select
                  id={countId}
                  value={String(count.value)}
                  onChange={(e) => count.onChange(Number(e.target.value))}
                  disabled={busy}
                  style={SELECT}
                >
                  {count.choices.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {groups.map((group, gi) =>
              group.options.length === 0 ? null : (
                <fieldset key={group.label} style={FIELDSET}>
                  <legend style={LEGEND}>{group.label}</legend>
                  {group.options.map((option) => {
                    const id = `military-pick-${gi}-${option.key}`;
                    return (
                      <div key={option.key} style={OPTION_ROW}>
                        <input
                          id={id}
                          type="radio"
                          name="military-pick"
                          value={option.key}
                          checked={selectedKey === option.key}
                          onChange={() => onSelect(option.key)}
                          disabled={busy}
                          style={RADIO}
                        />
                        <label htmlFor={id} style={OPTION_LABEL}>
                          {option.label}
                        </label>
                      </div>
                    );
                  })}
                </fieldset>
              ),
            )}
          </>
        )}

        {paused && pausedNotice && (
          <p style={NOTE} role="status">
            {pausedNotice}
          </p>
        )}

        <div style={BUTTON_ROW}>
          {hasOptions && (
            <button
              type="button"
              style={{ ...CONFIRM, opacity: canConfirm ? 1 : 0.5 }}
              disabled={!canConfirm}
              onClick={onConfirm}
            >
              {busy ? 'Working…' : confirmLabel}
            </button>
          )}
          <button type="button" style={CANCEL} onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        </div>

        {status && (
          <p
            style={{ ...NOTE, color: status.tone === 'error' ? '#ff9a9a' : TEXT_DIM }}
            role={status.tone === 'error' ? 'alert' : 'status'}
            aria-live={status.tone === 'error' ? 'assertive' : 'polite'}
          >
            {status.message}
          </p>
        )}
      </div>
    </section>
  );
}

// ── Styles ───────────────────────────────────────────────────────────────────
// Local palette copy, matching ShipmentPanel/LinkTransferPanel: the board's chrome deliberately
// stays out of the global stylesheet. Every colour is ≥ 4.5:1 on the panel.
const TEXT = '#e7ecf2';
const TEXT_DIM = '#94a1b0';
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", system-ui, sans-serif';

const WRAP: React.CSSProperties = {
  position: 'absolute',
  bottom: 150,
  left: 26,
  width: 300,
  // Floored: on a short viewport `calc(100vh - 260px)` collapses the panel to nothing.
  maxHeight: 'max(220px, calc(100vh - 260px))',
  overflowY: 'auto',
  borderRadius: 10,
  background: 'rgba(10,14,20,0.92)',
  border: '1px solid rgba(255,255,255,0.12)',
  backdropFilter: 'blur(6px)',
  fontFamily: FONT,
  color: TEXT,
  pointerEvents: 'auto',
};

const HEADER: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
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
  flex: '0 0 auto',
};

const BODY: React.CSSProperties = { padding: '10px 12px 12px', display: 'grid', gap: 8 };

const NOTE: React.CSSProperties = { margin: 0, fontSize: 11.5, color: TEXT_DIM, lineHeight: 1.4 };

const FIELDSET: React.CSSProperties = {
  margin: 0,
  padding: '6px 8px 8px',
  border: '1px solid rgba(255,255,255,0.1)',
  borderRadius: 6,
  display: 'grid',
  gap: 4,
};

const LEGEND: React.CSSProperties = {
  padding: '0 4px',
  fontSize: 11,
  fontWeight: 600,
  color: TEXT_DIM,
  letterSpacing: '0.02em',
  textTransform: 'uppercase',
};

/** A whole row at least 24px tall, so the radio is an easy target (WCAG 2.5.8). */
const OPTION_ROW: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, minHeight: 26 };

const RADIO: React.CSSProperties = { margin: 0, width: 16, height: 16, flex: '0 0 auto' };

const OPTION_LABEL: React.CSSProperties = { fontSize: 12.5, color: TEXT, cursor: 'pointer' };

const BUTTON_ROW: React.CSSProperties = { display: 'flex', gap: 8 };

const COUNT_ROW: React.CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 };

const COUNT_LABEL: React.CSSProperties = { fontSize: 12.5, color: TEXT };

/** 28px tall (WCAG 2.5.8 wants at least 24); the panel's own colours, ≥ 4.5:1. */
const SELECT: React.CSSProperties = {
  minWidth: 64,
  minHeight: 28,
  padding: '3px 6px',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.25)',
  background: '#0d131b',
  color: TEXT,
  fontFamily: FONT,
  fontSize: 12.5,
};

const BUTTON: React.CSSProperties = {
  padding: '7px 10px',
  borderRadius: 6,
  fontFamily: FONT,
  fontSize: 12.5,
  cursor: 'pointer',
};

/** The one control here that writes anything, so it is the one that looks like it. */
const CONFIRM: React.CSSProperties = {
  ...BUTTON,
  flex: 2,
  fontWeight: 600,
  color: '#07121d',
  background: '#5ec2ff',
  border: '1px solid #5ec2ff',
};

const CANCEL: React.CSSProperties = {
  ...BUTTON,
  flex: 1,
  color: TEXT_DIM,
  background: 'rgba(255,255,255,0.06)',
  border: '1px solid rgba(255,255,255,0.18)',
};
