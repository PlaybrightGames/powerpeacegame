import { useCallback, useEffect, useId, useState } from 'react';
import { fetchResetCounts, resetGame } from '../adminApi';
import type { AdminStatus } from '../adminUi';
import {
  NO_CHOICES,
  RESET_SHORTCUTS,
  RESET_WORD,
  anyChosen,
  effectiveChoices,
  pointsForcedBy,
  resetOptions,
  resetSummary,
  type ResetChoices,
  type ResetCounts,
  type ResetOption,
} from '../resetChoices';

/**
 * The host's reset menu (founder, 2026-12-26), in place of the old "Restart game" — which only set
 * the clock to 0 and un-paused the game. Tick exactly what to clear; the summary says what goes and
 * what stays; nothing runs until the host types RESET. Settlements, cells and colors always stay,
 * and the game is left paused.
 */
export function ResetMenu({ refresh, report }: { refresh: () => Promise<void> | void; report: (s: AdminStatus) => void }) {
  const [choices, setChoices] = useState<ResetChoices>(NO_CHOICES);
  const [counts, setCounts] = useState<ResetCounts | null>(null);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const errorId = useId();
  const forcedNoteId = useId();

  useEffect(() => {
    let current = true;
    void fetchResetCounts().then((r) => {
      if (current && r.ok) setCounts(r.value);
    });
    return () => {
      current = false;
    };
  }, []);
  /** After a reset: the numbers again. */
  const reloadCounts = useCallback(async () => {
    const r = await fetchResetCounts();
    if (r.ok) setCounts(r.value);
  }, []);

  const effective = effectiveChoices(choices);
  const options = resetOptions(counts);
  const { clears, kept } = resetSummary(choices, counts);

  const set = (next: ResetChoices) => {
    setChoices(next);
    setProblem('');
  };

  const run = async () => {
    if (!anyChosen(choices)) {
      setProblem('Tick at least one thing to reset.');
      return;
    }
    if (typed.trim() !== RESET_WORD) {
      setProblem(`Type ${RESET_WORD} to confirm.`);
      return;
    }
    setBusy(true);
    const r = await resetGame(effective);
    setBusy(false);
    if (!r.ok) {
      report({ tone: 'error', message: r.error });
      return;
    }
    setTyped('');
    setChoices(NO_CHOICES);
    report({ tone: 'success', message: `Game reset: cleared ${(r.value?.cleared ?? clears).join(', ')}. The game is paused.` });
    await Promise.all([refresh(), reloadCounts()]);
  };

  const groups = ['Clock and history', 'Money and materials', 'Pieces'] as const;
  const row = (o: ResetOption) => {
    const forced = o.key === 'points' && pointsForcedBy(choices);
    return (
      <label key={o.key} className="ap-reset-opt">
        <input
          type="checkbox"
          checked={effective[o.key]}
          disabled={forced || busy}
          aria-describedby={forced ? forcedNoteId : undefined}
          onChange={(e) => set({ ...choices, [o.key]: e.target.checked })}
        />
        <span>
          {o.label}
          <span className="ap-reset-sub">{o.detail}</span>
          {forced && (
            <span id={forcedNoteId} className="ap-reset-sub">
              Included: clearing the history clears points.
            </span>
          )}
        </span>
      </label>
    );
  };

  return (
    <div className="ap-card ap-card-danger" style={{ marginTop: 12 }}>
      <h3>Reset the game</h3>
      <p className="ap-hint">
        Tick what to clear. Anything not ticked stays exactly as it is. The reset pauses the game, and it stays paused
        until you start it. This cannot be undone.
      </p>
      <div className="ap-row" style={{ flexWrap: 'wrap' }}>
        {RESET_SHORTCUTS.map((s) => (
          <button key={s.label} type="button" className="ap-btn" disabled={busy} onClick={() => set(s.choices)}>
            {s.label}
          </button>
        ))}
        <button type="button" className="ap-btn" disabled={busy} onClick={() => set(NO_CHOICES)}>
          Untick all
        </button>
      </div>

      {groups.map((g) => (
        <fieldset key={g} className="ap-reset-group">
          <legend className="ap-label">{g}</legend>
          {options.filter((o) => o.group === g).map(row)}
        </fieldset>
      ))}

      <div className="ap-reset-summary">
        <div className="ap-reset-box">
          <h4 className="ap-reset-clears">This reset clears</h4>
          {clears.length === 0 ? (
            <p className="ap-muted" style={{ margin: '4px 0 0' }}>Nothing ticked yet.</p>
          ) : (
            <ul>{clears.map((t) => <li key={t}>{t}</li>)}</ul>
          )}
        </div>
        <div className="ap-reset-box">
          <h4 className="ap-reset-keeps">Stays as it is</h4>
          <ul>{kept.map((t) => <li key={t}>{t}</li>)}</ul>
        </div>
      </div>

      <form
        className="ap-row"
        style={{ marginTop: 12, flexWrap: 'wrap' }}
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label className="ap-row">
          <span className="ap-muted">Type {RESET_WORD} to confirm</span>
          <input
            className="ap-input"
            style={{ width: '8em' }}
            value={typed}
            autoComplete="off"
            aria-describedby={errorId}
            aria-invalid={problem !== ''}
            onChange={(e) => {
              setTyped(e.target.value);
              setProblem('');
            }}
          />
        </label>
        <button type="submit" className="ap-btn ap-btn-danger" disabled={busy}>
          {busy ? 'Resetting…' : 'Reset the game'}
        </button>
        <span id={errorId} className="ap-preview-bad" aria-live="polite">
          {problem}
        </span>
      </form>
    </div>
  );
}
