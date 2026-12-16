import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Unit } from '../../types';
import { supabase } from '../../supabaseClient';
import { unitName } from '../../lib/pieceNames';
import { combinePartners, groupSizeOf, groupSuffix, splitCounts, splitRefusal } from '../../lib/unitGroups';
import { actionStatus, type ActionStatus } from './militaryRoster';

/**
 * "Combine…" and "Split…" for a group of Troops or Space Fighters stored in a Military Base
 * (founder, 2026-12-16 — R2-7: "Troops should be able to combine into a larger troups that can move
 * as one and attack as one … Same with space fighters. Up to four pieces would be a good limit.").
 *
 * Combine lists the other activated units of the same type stored in the same base that would fit
 * (four at most), the first picked by default, and calls `combine_units` — the unit whose row this
 * is keeps its number. Split asks how many come off, and calls `split_group` with no cell: in a base
 * the members split off stay stored there with the group. The counts offered leave the group behind
 * with some health (its wound stays with it). A group splits at most once per interval (founder,
 * 2026-12-16 — R3-1: "they can only split once per interval"); one that already has says so. The
 * server decides; its sentence is shown word for word. On the board both verbs are on the piece's
 * card instead, where the cells are.
 */
export interface GroupDialogProps {
  mode: 'combine' | 'split';
  unit: Unit;
  /** The nation's units — the ones it could combine with are picked from these. */
  units: readonly Unit[];
  /** The type's full health for ONE member: what each member split off takes. */
  typeMaxHealth: number | undefined;
  /** The interval counter now (`game_state.interval`): a group that split in it may not again (R3-1). */
  currentInterval?: number | null;
  onClose: () => void;
  /** Called after the server did it, with what it said. */
  onDone: (status: ActionStatus) => void | Promise<void>;
}

export function GroupDialog({ mode, unit, units, typeMaxHealth, currentInterval, onClose, onDone }: GroupDialogProps) {
  const id = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const label = unitName(unit);
  const size = groupSizeOf(unit);

  // Stored pieces are not moving, so no clock is needed to judge them.
  const partners = useMemo(() => (mode === 'combine' ? combinePartners(unit, units, null) : []), [mode, unit, units]);
  const counts = useMemo(() => (mode === 'split' ? splitCounts(unit, typeMaxHealth) : []), [mode, unit, typeMaxHealth]);
  const refusal = mode === 'split' ? splitRefusal(unit, typeMaxHealth, currentInterval) : null;

  const [partnerId, setPartnerId] = useState<number | null>(partners[0]?.global_id ?? null);
  const [count, setCount] = useState<number>(counts[0] ?? 1);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const partner = partners.find((p) => p.global_id === partnerId) ?? null;
  const ready = mode === 'combine' ? partner !== null : refusal === null && counts.includes(count);

  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async () => {
    if (!ready) return;
    setSaving(true);
    setError(null);
    try {
      const { data, error: rpcError } =
        mode === 'combine' && partner
          ? await supabase.rpc('combine_units', { p_unit_id: unit.global_id, p_other_id: partner.global_id })
          : await supabase.rpc('split_group', { p_unit_id: unit.global_id, p_count: count });
      const fallback =
        mode === 'combine' && partner
          ? `${unitName(partner)} joined ${label}.`
          : `${count} split off from ${label} and stay stored in the base.`;
      const status = actionStatus(data, rpcError, fallback);
      if (status.tone === 'success') {
        await onDone(status);
        onClose();
      } else {
        setError(status.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const title = mode === 'combine' ? `Combine ${label}` : `Split ${label}`;
  const action = mode === 'combine' ? 'Combine' : `Split off ${count}`;

  return (
    <div style={s.overlay} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div style={s.dialog} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}>
        <h3 id={`${id}-title`} style={s.title}>
          {title}
        </h3>

        {mode === 'combine' &&
          (partners.length === 0 ? (
            <p style={s.note}>
              No other activated {unit.unit_type} of yours is stored in this base with room to join it — a group
              holds at most 4.
            </p>
          ) : (
            <fieldset style={s.fieldset}>
              <legend style={s.legend}>Combine it with</legend>
              {partners.map((p) => (
                <label key={p.global_id} style={s.optionLabel}>
                  <input
                    type="radio"
                    name={`${id}-partner`}
                    value={p.global_id}
                    checked={partnerId === p.global_id}
                    disabled={saving}
                    onChange={() => setPartnerId(p.global_id)}
                  />
                  {unitName(p)} — together{groupSuffix(size + groupSizeOf(p))}
                </label>
              ))}
            </fieldset>
          ))}

        {mode === 'split' &&
          (refusal ? (
            <p style={s.note}>{refusal}</p>
          ) : (
            <>
              <div style={s.field}>
                <label htmlFor={`${id}-count`} style={s.fieldLabel}>
                  How many split off
                </label>
                <select
                  id={`${id}-count`}
                  style={s.select}
                  value={count}
                  disabled={saving}
                  onChange={(e) => setCount(Number(e.target.value))}
                >
                  {counts.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <p style={s.note}>
                They stay stored in this base with the group, at full health; any wound stays with the{' '}
                {size - count} left.
              </p>
            </>
          ))}

        {error && (
          <p role="alert" style={s.error}>
            {error}
          </p>
        )}
        <div style={s.actions}>
          <button ref={cancelRef} type="button" onClick={onClose} style={s.secondary}>
            Cancel
          </button>
          <button type="button" onClick={() => void submit()} disabled={!ready || saving} style={s.primary}>
            {saving ? 'Working…' : action}
          </button>
        </div>
      </div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  overlay: { position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.85)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 2000, padding: '12px', boxSizing: 'border-box' },
  dialog: { background: '#1e1e1e', color: '#e0e0e0', padding: '20px', borderRadius: '8px', border: '1px solid #444', width: 'min(360px, 100%)', boxSizing: 'border-box' },
  title: { margin: '0 0 12px', fontSize: '1.05rem' },
  note: { fontSize: '0.85rem', color: '#bbb', lineHeight: 1.45, margin: '8px 0 0' },
  fieldset: { border: '1px solid #333', borderRadius: '4px', padding: '8px 12px', margin: 0 },
  legend: { fontSize: '0.75rem', color: '#bbb', textTransform: 'uppercase', letterSpacing: '0.05em', padding: '0 4px' },
  optionLabel: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.9rem', cursor: 'pointer', padding: '6px 0' },
  field: { display: 'flex', alignItems: 'center', gap: '10px' },
  fieldLabel: { fontSize: '0.85rem', color: '#ccc' },
  select: { background: '#121212', color: '#e0e0e0', border: '1px solid #555', borderRadius: '4px', padding: '4px 8px', minHeight: '28px' },
  error: { color: '#ffcdd2', fontSize: '0.8rem', margin: '12px 0 0', background: 'rgba(198,40,40,0.15)', padding: '8px', borderRadius: '4px' },
  actions: { display: 'flex', justifyContent: 'flex-end', gap: '12px', marginTop: '18px' },
  secondary: { background: 'transparent', border: '1px solid #555', color: '#ddd', borderRadius: '4px', padding: '6px 14px', cursor: 'pointer' },
  primary: { background: '#2e7d32', border: 'none', color: '#fff', borderRadius: '4px', padding: '6px 16px', cursor: 'pointer', fontWeight: 'bold' },
};
