/**
 * LaunchPanel — launching an attached missile or ICBM at a cell (founder's rules 8, 9, 2026-12-15).
 *
 * Opened from "Launch …" on a host's card. The target is a cell: click one on any planet, or in
 * open space, on the board — or pick a piece from the list, which is what makes the choice
 * keyboard- and screen-reader-operable (the 3D canvas is neither). Before anything is sent the
 * panel says whether the target is in range, or how many cells closer the host must come (rule 8),
 * and what the strike will hit. Nothing is written until Launch; the server checks it all again and
 * its refusal is shown word for word.
 *
 * A host carrying two missiles may fire both at once, for one of its attacks (founder, 2026-12-16:
 * "They should be able to target the same cell or different cells" — R2-3). The panel then offers
 * this missile only, both at the same cell, or both with the second at a cell of its own; in that
 * last mode a radio says which missile the next board click (or list pick) aims.
 *
 * Presentation only: every word comes from `combatBoard.ts` (`launchView`), and every server
 * answer is shown as the server worded it. Sits in the bottom band like every other board panel,
 * opted back into pointer events (`combatPanelStyles.ts`).
 */
import type { PlacementStatus } from './placementModel';
import type { LaunchMode, Verdict } from './combatBoard';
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
  TEXT_ERROR,
  TEXT_DIM,
  TITLE,
  verdictColor,
} from './combatPanelStyles';

/** The "Launch both" controls — present only when the host carries a second missile (R2-3). */
export interface LaunchSalvoProps {
  /** "Cruise Missile #2" — the missile the panel was opened for. */
  firstLabel: string;
  /** "Cruise Missile #7" — the other missile on the same host. */
  partnerLabel: string;
  mode: LaunchMode;
  onMode: (mode: LaunchMode) => void;
  /** Mode 'other': true while a board click or a list pick aims the SECOND missile. */
  aimingSecond: boolean;
  onAimSecond: (second: boolean) => void;
  /** Mode 'other': the second missile's target in words, once picked. */
  secondTarget: { where: string; hits: string } | null;
  /** The second missile's verdict, when it says something the first's does not. */
  secondVerdict: Verdict | null;
  /** What a pair does: one attack; one interceptor stops one missile. Null in mode 'one'. */
  note: string | null;
}

export interface LaunchPanelProps {
  /** "Launch Cruise Missile #2". */
  title: string;
  /** "From Battleship #1 · reaches 24 cells · 25 damage". */
  subtitle: string;
  /** Why it cannot be launched at all right now, or null. */
  blocker: string | null;
  /** Pieces it could be aimed at, nearest first — the keyboard's way to pick a target. */
  suggestions: readonly { key: string; label: string }[];
  /** The suggestion matching the chosen target, if it is one. */
  selectedKey: string | null;
  onSelect: (key: string) => void;
  /** The chosen cell in words, and what the strike does there. */
  target: { where: string; hits: string } | null;
  /** In range or not — "Out of range: … Move 5 cells closer." */
  verdict: Verdict | null;
  /** True when Launch may be pressed (in range, nothing blocking). */
  canLaunch: boolean;
  onLaunch: () => void;
  onCancel: () => void;
  /** The outcome of the last launch — the server's own sentence. */
  status: PlacementStatus | null;
  /** True while the call is in flight. */
  busy: boolean;
  /** True while the game is paused: look, but nothing can be launched. */
  paused?: boolean;
  pausedNotice?: string;
  /** Offered when the host carries a second missile: fire both at once (R2-3). */
  salvo?: LaunchSalvoProps | null;
}

const MODE_LABELS: Record<LaunchMode, (s: LaunchSalvoProps) => string> = {
  one: (s) => `Only ${s.firstLabel}`,
  same: () => 'Both, at the same cell',
  other: () => 'Both, each at its own cell',
};
const MODES: readonly LaunchMode[] = ['one', 'same', 'other'];

export function LaunchPanel({
  title,
  subtitle,
  blocker,
  suggestions,
  selectedKey,
  onSelect,
  target,
  verdict,
  canLaunch,
  onLaunch,
  onCancel,
  status,
  busy,
  paused = false,
  pausedNotice,
  salvo = null,
}: LaunchPanelProps) {
  const ready = canLaunch && !busy && !paused;
  const both = salvo !== null && salvo.mode !== 'one';
  const own = salvo !== null && salvo.mode === 'other';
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
            Click a cell on any planet, or a cell of open space, to aim at it — or pick a piece below.
          </p>
        )}

        {!blocker && salvo && (
          <fieldset style={FIELDSET}>
            <legend style={LEGEND}>Fire</legend>
            {MODES.map((mode) => {
              const id = `launch-mode-${mode}`;
              return (
                <div key={mode} style={OPTION_ROW}>
                  <input
                    id={id}
                    type="radio"
                    name="launch-mode"
                    value={mode}
                    checked={salvo.mode === mode}
                    onChange={() => salvo.onMode(mode)}
                    disabled={busy}
                    style={RADIO}
                  />
                  <label htmlFor={id} style={OPTION_LABEL}>
                    {MODE_LABELS[mode](salvo)}
                  </label>
                </div>
              );
            })}
            {salvo.note && <p style={NOTE}>{salvo.note}</p>}
          </fieldset>
        )}

        {!blocker && salvo && own && (
          <fieldset style={FIELDSET}>
            <legend style={LEGEND}>Aiming</legend>
            {[false, true].map((second) => {
              const id = `launch-aim-${second ? 'second' : 'first'}`;
              return (
                <div key={id} style={OPTION_ROW}>
                  <input
                    id={id}
                    type="radio"
                    name="launch-aim"
                    checked={salvo.aimingSecond === second}
                    onChange={() => salvo.onAimSecond(second)}
                    disabled={busy}
                    style={RADIO}
                  />
                  <label htmlFor={id} style={OPTION_LABEL}>
                    {second ? salvo.partnerLabel : salvo.firstLabel}
                  </label>
                </div>
              );
            })}
          </fieldset>
        )}

        {!blocker && suggestions.length > 0 && (
          <fieldset style={FIELDSET}>
            <legend style={LEGEND}>
              {own && salvo ? `Pieces ${salvo.aimingSecond ? salvo.partnerLabel : salvo.firstLabel} could aim at` : 'Pieces it could aim at'}
            </legend>
            {suggestions.map((option, i) => {
              const id = `launch-target-${i}`;
              return (
                <div key={option.key} style={OPTION_ROW}>
                  <input
                    id={id}
                    type="radio"
                    name="launch-target"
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
        )}

        {own && salvo ? (
          <>
            <ShotLines label={salvo.firstLabel} target={target} verdict={verdict} />
            <ShotLines label={salvo.partnerLabel} target={salvo.secondTarget} verdict={salvo.secondVerdict} />
          </>
        ) : (
          <>
            {target && (
              <div>
                <p style={LINE}>Target: {target.where}</p>
                <p style={NOTE}>{target.hits}</p>
              </div>
            )}

            {verdict && (
              <p style={{ ...LINE, color: verdictColor(verdict.ok) }} role="status">
                {verdict.text}
              </p>
            )}
            {both && salvo?.secondVerdict && (
              <p style={{ ...LINE, color: verdictColor(salvo.secondVerdict.ok) }} role="status">
                {salvo.partnerLabel}: {salvo.secondVerdict.text}
              </p>
            )}
          </>
        )}

        {paused && pausedNotice && (
          <p style={NOTE} role="status">
            {pausedNotice}
          </p>
        )}

        <div style={BUTTON_ROW}>
          <button
            type="button"
            style={{ ...CONFIRM, opacity: ready ? 1 : 0.5 }}
            disabled={!ready}
            onClick={onLaunch}
          >
            {busy ? 'Launching…' : both ? 'Launch both' : 'Launch'}
          </button>
          <button type="button" style={CANCEL} onClick={onCancel} disabled={busy}>
            Cancel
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

/** One missile of a pair aimed at its own cell: where, what it does there, and its verdict. */
function ShotLines({
  label,
  target,
  verdict,
}: {
  label: string;
  target: { where: string; hits: string } | null;
  verdict: Verdict | null;
}) {
  return (
    <div>
      <p style={LINE}>
        {label} → {target ? target.where : 'no target yet'}
      </p>
      {target && <p style={NOTE}>{target.hits}</p>}
      {verdict && (
        <p style={{ ...LINE, color: verdictColor(verdict.ok) }} role="status">
          {verdict.text}
        </p>
      )}
    </div>
  );
}
