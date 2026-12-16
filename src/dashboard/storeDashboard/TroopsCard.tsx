import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import { unitName } from '../../lib/pieceNames';
import { ActionStatusLine } from '../militaryDashboard/ActionStatusLine';
import { actionStatus, convertibleWorkers, deliveryBaseOptions, type ActionStatus } from '../militaryDashboard/militaryRoster';

/** What the card costs, written out: no money, one Worker. */
export const TROOPS_TRADE = '1 Worker → 2 Troops';

/** Why the card cannot be used, shown on it (not only to a screen reader). */
export const NO_FREE_WORKER =
  'No Worker is free. Only a Worker that is not working at a facility and has never been placed can become Troops.';

/**
 * The Store's Troops card (founder, 2026-12-16 — R2-8: Troops are a "Store item costing 1 Worker").
 *
 * Troops are not built in a factory: one free Worker becomes two Troops at once, at no other cost,
 * through `convert_worker_to_troops`. A Worker is free when it is not working at a facility and has
 * never been placed (default D9) — the card lets the player pick which one (the first by default),
 * and is disabled, saying why, when none is free. Like any military piece from the Store, the Troops
 * go dormant into a Military Base the player picks, or wait unplaced to be put on the board.
 * `unit_types.is_purchasable` stays false for Troops, so they never show as a factory build.
 *
 * This replaces the Military screen's "Convert Workers to Troops" panel.
 */
export function TroopsCard() {
  const { units, facilities, refresh } = useGameData();
  const id = useId();
  const workers = useMemo(() => convertibleWorkers(units ?? []), [units]);
  const bases = useMemo(() => deliveryBaseOptions(facilities ?? []), [facilities]);
  const free = workers.length > 0;

  const [open, setOpen] = useState(false);
  const [workerId, setWorkerId] = useState('');
  const [baseId, setBaseId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<ActionStatus | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  // The picked Worker, or the first one while none is picked (or the picked one has gone).
  const worker = workers.find((w) => String(w.global_id) === workerId) ?? workers[0] ?? null;
  // A base that has since gone falls back to "place them later" rather than sending a stale id.
  const base = bases.find((b) => String(b.id) === baseId) ?? null;

  const openDialog = () => {
    if (!free) return;
    setWorkerId('');
    setBaseId('');
    setError(null);
    setOpen(true);
  };
  const close = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const convert = async () => {
    if (!worker) return;
    setBusy(true);
    setError(null);
    try {
      // `p_base_id` is optional on the server; it is sent only when a base was picked.
      const args = base ? { p_worker_id: worker.global_id, p_base_id: base.id } : { p_worker_id: worker.global_id };
      const { data, error: rpcError } = await supabase.rpc('convert_worker_to_troops', args);
      const next = actionStatus(
        data,
        rpcError,
        base ? `${unitName(worker)} is now 2 Troops, dormant in ${base.label}.` : `${unitName(worker)} is now 2 Troops, ready to place.`,
      );
      if (next.tone === 'success') {
        setStatus(next);
        setOpen(false);
        await refresh();
      } else {
        // The server's refusal, word for word, inside the window.
        setError(next.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={WRAP_STYLE}>
      {/* Operable from the keyboard as well as the mouse (WCAG 2.1.1), like the Store's other cards.
          Without a free Worker it stays reachable, marked aria-disabled, so its reason can be read. */}
      <div
        className={`purchase-card ${free ? '' : 'disabled'}`}
        style={{ backgroundColor: free ? '#042415' : '#240404' }}
        role="button"
        tabIndex={0}
        aria-disabled={!free}
        aria-haspopup="dialog"
        onClick={openDialog}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          openDialog();
        }}
      >
        <span className="card-name" style={NAME_STYLE}>
          <span>Troops</span>{' '}
          <span style={BADGE_STYLE}>at once</span>
        </span>
        <div style={TRADE_STYLE}>{TROOPS_TRADE}</div>
        <p style={HELP_STYLE}>
          {free
            ? `No money. ${workers.length} free ${workers.length === 1 ? 'Worker' : 'Workers'}.`
            : NO_FREE_WORKER}
        </p>
      </div>
      <ActionStatusLine status={status} onDismiss={() => setStatus(null)} />

      {open && worker && (
        <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
          <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}>
            <h3 id={`${id}-title`}>Convert a Worker to Troops</h3>
            <p>1 Worker becomes 2 Troops, at once. It costs no money.</p>
            <div style={FIELD_STYLE}>
              <label htmlFor={`${id}-worker`} style={LABEL_STYLE}>Worker to convert</label>
              <select
                id={`${id}-worker`}
                className="store-select"
                style={{ width: '100%' }}
                value={String(worker.global_id)}
                onChange={(e) => setWorkerId(e.target.value)}
                disabled={busy}
              >
                {workers.map((w) => (
                  <option key={w.global_id} value={w.global_id}>{unitName(w)}</option>
                ))}
              </select>
            </div>
            <div style={FIELD_STYLE}>
              <label htmlFor={`${id}-dest`} style={LABEL_STYLE}>Where the Troops go</label>
              <select
                id={`${id}-dest`}
                className="store-select"
                style={{ width: '100%' }}
                value={base ? String(base.id) : ''}
                onChange={(e) => setBaseId(e.target.value)}
                disabled={busy}
              >
                <option value="">Place on the board later</option>
                {bases.map((b) => (
                  <option key={b.id} value={b.id}>Send to base: {b.label}</option>
                ))}
              </select>
              <p style={HELP_STYLE}>
                {base
                  ? 'They arrive dormant in the base, off the board. Activate them there to place them next to the base.'
                  : 'They wait, unplaced, for you to put them on the board. Once placed they stay where they are.'}
              </p>
            </div>
            {error && <p role="alert" style={ERROR_STYLE}>{error}</p>}
            <div className="modal-actions">
              <button ref={cancelRef} type="button" className="btn-cancel" onClick={close}>Cancel</button>
              <button type="button" className="btn-confirm" onClick={() => void convert()} disabled={busy}>
                {busy ? 'Converting…' : 'Convert to 2 Troops'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Inline because storeStyles.css is shared; text colours are at least 4.5:1 on the card's dark
// green/red and the window's #1e1e1e (WCAG 1.4.3).
const WRAP_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0 };
const NAME_STYLE: CSSProperties = { display: 'flex', justifyContent: 'space-between' };
const BADGE_STYLE: CSSProperties = { fontSize: '.7rem', border: '1px solid', borderRadius: '7px', paddingInline: '5px', fontWeight: 'normal', marginLeft: '10px', textAlign: 'center' };
const TRADE_STYLE: CSSProperties = { fontSize: '0.85rem', fontWeight: 600, color: '#e0e0e0' };
const HELP_STYLE: CSSProperties = { margin: '6px 0 0', fontSize: '0.8rem', color: '#ccc', lineHeight: 1.4 };
const FIELD_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '6px', margin: '12px 0 0' };
const LABEL_STYLE: CSSProperties = { fontSize: '0.75rem', color: '#bbb', textTransform: 'uppercase', letterSpacing: '0.05em' };
const ERROR_STYLE: CSSProperties = { color: '#ffcdd2', fontSize: '0.85rem', margin: '12px 0 0', background: 'rgba(198,40,40,0.15)', padding: '8px', borderRadius: '4px' };
