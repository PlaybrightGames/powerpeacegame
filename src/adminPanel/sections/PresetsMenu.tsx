import { useCallback, useEffect, useId, useState } from 'react';
import { deletePreset, fetchPresets, loadPreset, renamePreset, savePreset } from '../adminApi';
import type { AdminStatus } from '../adminUi';
import {
  LOAD_WORD,
  PRESET_NAME_MAX,
  PRESET_NOTE_MAX,
  cleanPresetName,
  presetNameProblem,
  presetSavedLine,
  presetSummaryLine,
  type GamePreset,
} from '../presets';

/**
 * Game presets (founder, 2026-12-26): save the game's starting setup — every nation's money, income,
 * colour and playing switch, every settlement, facility and unit with where it stands, trade links,
 * auto-transfers and the painted cells — under a name, and load it again later. The server dates
 * each one. Loading replaces every piece for every nation and pauses the game, so it asks for LOAD.
 */
export function PresetsMenu({ refresh, report }: { refresh: () => Promise<void> | void; report: (s: AdminStatus) => void }) {
  const [presets, setPresets] = useState<GamePreset[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [saveProblem, setSaveProblem] = useState('');
  const [busy, setBusy] = useState(false);
  // At most one preset is open for a second step at a time: loading, renaming or deleting it.
  const [open, setOpen] = useState<{ id: number; step: 'load' | 'rename' | 'delete' } | null>(null);
  const [typed, setTyped] = useState('');
  const [editName, setEditName] = useState('');
  const [editNote, setEditNote] = useState('');
  const [stepProblem, setStepProblem] = useState('');
  const ids = useId();

  /** A server answer as the list it should be (anything else reads as empty, never a crash). */
  const take = useCallback((r: Awaited<ReturnType<typeof fetchPresets>>) => {
    if (r.ok) {
      setPresets(Array.isArray(r.value) ? r.value : []);
      setLoadError('');
    } else {
      setLoadError(r.error);
    }
  }, []);
  useEffect(() => {
    let current = true;
    void fetchPresets().then((r) => {
      if (current) take(r);
    });
    return () => {
      current = false;
    };
  }, [take]);
  /** After a save, rename or delete: the list again. */
  const reload = useCallback(async () => take(await fetchPresets()), [take]);

  const list = presets ?? [];

  const openStep = (p: GamePreset, step: 'load' | 'rename' | 'delete') => {
    setOpen({ id: p.id, step });
    setTyped('');
    setStepProblem('');
    setEditName(p.name);
    setEditNote(p.note ?? '');
  };
  const closeStep = () => {
    setOpen(null);
    setStepProblem('');
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = presetNameProblem(name, list);
    if (problem) return setSaveProblem(problem);
    setBusy(true);
    const r = await savePreset(cleanPresetName(name), note.trim());
    setBusy(false);
    if (!r.ok) return setSaveProblem(r.error);
    setName('');
    setNote('');
    setSaveProblem('');
    report({ tone: 'success', message: `Saved the game as the preset "${r.value?.name ?? cleanPresetName(name)}".` });
    await reload();
  };

  const runStep = async (p: GamePreset) => {
    if (!open) return;
    if (open.step === 'load') {
      if (typed.trim() !== LOAD_WORD) return setStepProblem(`Type ${LOAD_WORD} to confirm.`);
      setBusy(true);
      const r = await loadPreset(p.id);
      setBusy(false);
      if (!r.ok) return setStepProblem(r.error);
      closeStep();
      report({ tone: 'success', message: `Loaded the preset "${p.name}". The game is paused.` });
      await refresh();
      return;
    }
    if (open.step === 'rename') {
      const problem = presetNameProblem(editName, list, p.id);
      if (problem) return setStepProblem(problem);
      setBusy(true);
      const r = await renamePreset(p.id, cleanPresetName(editName), editNote.trim());
      setBusy(false);
      if (!r.ok) return setStepProblem(r.error);
      closeStep();
      await reload();
      return;
    }
    setBusy(true);
    const r = await deletePreset(p.id);
    setBusy(false);
    if (!r.ok) return setStepProblem(r.error);
    closeStep();
    report({ tone: 'success', message: `Deleted the preset "${p.name}".` });
    await reload();
  };

  const stepFor = (p: GamePreset) => {
    if (!open || open.id !== p.id) return null;
    const problemId = `${ids}-problem-${p.id}`;
    const problemLine = (
      <span id={problemId} className="ap-preview-bad" aria-live="polite">
        {stepProblem}
      </span>
    );
    const cancel = (
      <button type="button" className="ap-btn" disabled={busy} onClick={closeStep}>
        Cancel
      </button>
    );
    const submit = (e: React.FormEvent) => {
      e.preventDefault();
      void runStep(p);
    };
    if (open.step === 'load') {
      return (
        <form className="ap-row" style={{ marginTop: 8 }} onSubmit={submit}>
          <p className="ap-hint" style={{ width: '100%', margin: 0 }}>
            Loading removes every settlement, facility and unit now in the game, for every nation, and puts this preset's
            back — with each nation's money, income, colour and playing switch, and the painted cells. The game is paused.
            Points, history, contracts and the clock are not touched: use the reset menu for those. This cannot be undone.
          </p>
          <label className="ap-row">
            <span className="ap-muted">Type {LOAD_WORD} to confirm</span>
            <input
              className="ap-input"
              style={{ width: '8em' }}
              value={typed}
              autoComplete="off"
              aria-describedby={problemId}
              aria-invalid={stepProblem !== ''}
              onChange={(e) => {
                setTyped(e.target.value);
                setStepProblem('');
              }}
            />
          </label>
          <button type="submit" className="ap-btn ap-btn-danger" disabled={busy}>
            {busy ? 'Loading…' : `Load "${p.name}"`}
          </button>
          {cancel}
          {problemLine}
        </form>
      );
    }
    if (open.step === 'rename') {
      return (
        <form className="ap-row" style={{ marginTop: 8 }} onSubmit={submit}>
          <label className="ap-field">
            <span className="ap-label">Name</span>
            <input
              className="ap-input"
              value={editName}
              maxLength={PRESET_NAME_MAX}
              aria-describedby={problemId}
              aria-invalid={stepProblem !== ''}
              onChange={(e) => {
                setEditName(e.target.value);
                setStepProblem('');
              }}
            />
          </label>
          <label className="ap-field" style={{ flex: 1, minWidth: '12em' }}>
            <span className="ap-label">Note (optional)</span>
            <input className="ap-input" value={editNote} maxLength={PRESET_NOTE_MAX} onChange={(e) => setEditNote(e.target.value)} />
          </label>
          <button type="submit" className="ap-btn ap-btn-primary" disabled={busy}>
            Save
          </button>
          {cancel}
          {problemLine}
        </form>
      );
    }
    return (
      <form className="ap-row ap-row-center" style={{ marginTop: 8 }} onSubmit={submit}>
        <span>Delete "{p.name}" for good?</span>
        <button type="submit" className="ap-btn ap-btn-danger" disabled={busy}>
          Delete
        </button>
        {cancel}
        {problemLine}
      </form>
    );
  };

  return (
    <div className="ap-card" style={{ marginTop: 12 }}>
      <h3>Presets</h3>
      <p className="ap-hint">
        Save the game as it is now as a starting setup a future host can load: every nation's money, income, colour and
        playing switch, every settlement, facility and unit and where it stands, trade links, auto-transfers and the
        painted cells. Each preset is dated when saved.
      </p>

      <form className="ap-row" onSubmit={save}>
        <label className="ap-field">
          <span className="ap-label">Preset name</span>
          <input
            className="ap-input"
            value={name}
            maxLength={PRESET_NAME_MAX}
            placeholder="e.g. Standard 12 nations"
            aria-describedby={`${ids}-save-problem`}
            aria-invalid={saveProblem !== ''}
            onChange={(e) => {
              setName(e.target.value);
              setSaveProblem('');
            }}
          />
        </label>
        <label className="ap-field" style={{ flex: 1, minWidth: '12em' }}>
          <span className="ap-label">Note (optional)</span>
          <input className="ap-input" value={note} maxLength={PRESET_NOTE_MAX} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="submit" className="ap-btn ap-btn-primary" disabled={busy}>
          {busy && open === null ? 'Saving…' : 'Save game as a preset'}
        </button>
        <span id={`${ids}-save-problem`} className="ap-preview-bad" aria-live="polite">
          {saveProblem}
        </span>
      </form>

      <h4 className="ap-label" style={{ margin: '16px 0 6px' }}>Saved presets</h4>
      {loadError && <p className="ap-preview-bad">{loadError}</p>}
      {presets === null && !loadError ? (
        <p className="ap-empty">Loading…</p>
      ) : list.length === 0 && !loadError ? (
        <p className="ap-empty">No presets saved yet.</p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {list.map((p) => (
            <li key={p.id} className="ap-item">
              <div className="ap-item-head">
                <span>{p.name}</span>
              </div>
              <div className="ap-item-meta">{presetSavedLine(p)}</div>
              {p.summary && <div className="ap-item-meta">{presetSummaryLine(p.summary)}</div>}
              {p.note && <div className="ap-item-meta">{p.note}</div>}
              {open?.id !== p.id && (
                <div className="ap-row" style={{ marginTop: 8 }}>
                  <button type="button" className="ap-btn" disabled={busy} onClick={() => openStep(p, 'load')} aria-label={`Load ${p.name}`}>
                    Load…
                  </button>
                  <button type="button" className="ap-btn" disabled={busy} onClick={() => openStep(p, 'rename')} aria-label={`Rename ${p.name}`}>
                    Rename
                  </button>
                  <button type="button" className="ap-btn" disabled={busy} onClick={() => openStep(p, 'delete')} aria-label={`Delete ${p.name}`}>
                    Delete
                  </button>
                </div>
              )}
              {stepFor(p)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
