/**
 * AttackPanel — an ordinary attack by one of your units (founder's rule 11, 2026-12-15), aimed at a
 * CELL (founder, 2026-12-16 — R2-6: "the only time an attack targets the piece rather than the cell
 * is a radar-informed missile shooting an incoming enemy missile").
 *
 * Opened from "Attack…" on an attacker's card. Pick a cell from the list of the nearest cells where
 * rival pieces stand — or click any cell or piece on the board, on any planet or in open space (a
 * piece means the cell it is drawn on) — and the panel says what stands there, whether it is in
 * range, or how many cells closer the unit must come. Every rival piece there is hit; your own are
 * spared. An empty cell may be attacked, but the panel warns first. Out of range, the panel says
 * how many cells closer it must come and offers no button: a unit either moves (plain Move on its
 * card) or attacks (founder, round 3 — R3-3, which removed "Move with attack"). An attack lands at
 * once (Q2); the server checks it all again and its answer is shown word for word.
 *
 * Presentation only: every word comes from `combatBoard.ts` (`attackView`). Sits in the bottom
 * band like every other board panel, opted back into pointer events (`combatPanelStyles.ts`).
 */
import type { PlacementStatus } from './placementModel';
import type { Verdict } from './combatBoard';
import {
  BODY,
  BUTTON_ROW,
  CANCEL,
  CLOSE,
  CONFIRM,
  FIELDSET,
  HEADER,
  LEGEND,
  LINE,
  NOTE,
  OPTION_LABEL,
  OPTION_ROW,
  PANEL,
  RADIO,
  TEXT_DIM,
  TEXT_ERROR,
  TEXT_WARN,
  TITLE,
  verdictColor,
} from './combatPanelStyles';

export interface AttackPanelProps {
  /** "Attack with Tank #4". */
  title: string;
  /** "Reach 3 cells · 15 damage · 1 attack left this interval". */
  subtitle: string;
  /** Why it cannot attack at all right now, or null. */
  blocker: string | null;
  /** The nearest cells where rival pieces stand, in any frame. */
  candidates: readonly { key: string; label: string }[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  /** The chosen cell in words, and what the attack does there — when one is chosen. */
  target: { where: string; hits: string } | null;
  /** "Nothing is standing there now." — shown before an attack on an empty cell (R2-6). */
  warning?: string | null;
  verdict: Verdict | null;
  /** True when the target is in range and an attack is left: Attack appears. */
  canAttack: boolean;
  onAttack: () => void;
  onCancel: () => void;
  /** The outcome of the last call — the server's own sentence. */
  status: PlacementStatus | null;
  busy: boolean;
  paused?: boolean;
  pausedNotice?: string;
}

export function AttackPanel({
  title,
  subtitle,
  blocker,
  candidates,
  selectedKey,
  onSelect,
  target,
  warning = null,
  verdict,
  canAttack,
  onAttack,
  onCancel,
  status,
  busy,
  paused = false,
  pausedNotice,
}: AttackPanelProps) {
  const live = !busy && !paused;
  return (
    <section style={PANEL} aria-label={title}>
      <header style={HEADER}>
        <h2 style={TITLE}>{title}</h2>
        <button type="button" style={CLOSE} onClick={onCancel} aria-label="Cancel and close">
          ×
        </button>
      </header>

      <div style={BODY}>
        {subtitle && <p style={NOTE}>{subtitle}</p>}

        {blocker ? (
          <p style={{ ...NOTE, color: TEXT_ERROR }}>{blocker}</p>
        ) : (
          <p style={NOTE}>
            Pick a cell from the list, or click any cell or piece on the board — on any planet or in open space. Every
            rival piece standing there when you attack is hit; yours are spared.
          </p>
        )}

        {candidates.length > 0 ? (
          <fieldset style={FIELDSET}>
            <legend style={LEGEND}>Nearest cells with rival pieces</legend>
            {candidates.map((option, i) => {
              const id = `attack-target-${i}`;
              return (
                <div key={option.key} style={OPTION_ROW}>
                  <input
                    id={id}
                    type="radio"
                    name="attack-target"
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
        ) : (
          !blocker && <p style={NOTE}>No rival piece is on the board right now. You can still click a cell to aim at it.</p>
        )}

        {target && (
          <>
            <p style={LINE}>Target: {target.where}</p>
            {target.hits && <p style={NOTE}>{target.hits}</p>}
          </>
        )}

        {(verdict || warning) && (
          <div role="status" style={{ display: 'grid', gap: 4 }}>
            {warning && (
              <p style={{ ...LINE, color: TEXT_WARN }}>
                {warning} An attack on it still uses up one of its attacks, and only the cell flashes.
              </p>
            )}
            {verdict && <p style={{ ...LINE, color: verdictColor(verdict.ok) }}>{verdict.text}</p>}
          </div>
        )}

        {paused && pausedNotice && (
          <p style={NOTE} role="status">
            {pausedNotice}
          </p>
        )}

        <div style={BUTTON_ROW}>
          {canAttack && (
            <button type="button" style={{ ...CONFIRM, opacity: live ? 1 : 0.5 }} disabled={!live} onClick={onAttack}>
              {busy ? 'Working…' : 'Attack'}
            </button>
          )}
          <button type="button" style={CANCEL} onClick={onCancel} disabled={busy}>
            {canAttack ? 'Cancel' : 'Close'}
          </button>
        </div>

        {status && (
          <p
            style={{ ...NOTE, color: status.tone === 'error' ? TEXT_ERROR : TEXT_DIM }}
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
