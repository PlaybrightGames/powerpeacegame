import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Unit } from '../../types';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import { useLinks } from '../../board/useLinks';
import { LAUNCHER_RIDER_TYPES, sameLinkFrom } from '../../lib/militaryState';
import { unitName } from '../../lib/pieceNames';
import { actionStatus, attachCandidates, needsLinks, type ActionStatus } from './militaryRoster';

/**
 * "Attach…" for a missile, ICBM or radar stored and activated in a Military Base (rules 2 and 4a).
 *
 * Lists what it could attach to from the base: another activated unit in the same base whose type
 * takes it, the base itself for a radar, and a Launcher linked to the base for a missile. A host that
 * cannot take it yet is still listed, disabled, with the reason, so the player knows what to do
 * ("Activate the host first."). The server (`attach_rider` and the `check_unit_hosting` trigger)
 * decides; its refusal is shown here word for word.
 */
export interface AttachDialogProps {
  rider: Unit;
  onClose: () => void;
  /** Called after the server attached it, with what it said. */
  onAttached: (status: ActionStatus) => void | Promise<void>;
}

export function AttachDialog(props: AttachDialogProps) {
  const { facilities, hostingCompat } = useGameData();
  // The trading links are read only when a Launcher is among the choices (path d needs to know
  // whether it is linked to the base). Every other attach is decided from data already loaded.
  return needsLinks(props.rider, facilities ?? [], hostingCompat ?? []) ? (
    <AttachDialogWithLinks {...props} />
  ) : (
    <AttachDialogBody {...props} />
  );
}

function AttachDialogWithLinks(props: AttachDialogProps) {
  const { links } = useLinks();
  const sameLink = useMemo(() => sameLinkFrom(links), [links]);
  return <AttachDialogBody {...props} sameLink={sameLink} />;
}

function AttachDialogBody({
  rider,
  onClose,
  onAttached,
  sameLink,
}: AttachDialogProps & { sameLink?: (a: number, b: number) => boolean }) {
  const { units, facilities, hostingCompat, nationId } = useGameData();
  const id = useId();
  const [choice, setChoice] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const riderLabel = unitName(rider);

  const candidates = useMemo(
    () =>
      attachCandidates(rider, {
        nationId,
        compat: hostingCompat ?? [],
        units: units ?? [],
        facilities: facilities ?? [],
        sameLink,
      }),
    [rider, nationId, hostingCompat, units, facilities, sameLink],
  );
  const picked = candidates.find((c) => c.key === choice && c.check.ok) ?? null;

  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const attach = async () => {
    if (!picked) return;
    setSaving(true);
    setError(null);
    try {
      const { data, error: rpcError } = await supabase.rpc('attach_rider', {
        p_rider_id: rider.global_id,
        p_host_kind: picked.kind,
        p_host_id: picked.id,
      });
      const status = actionStatus(data, rpcError, `${riderLabel} is attached to ${picked.label}.`);
      if (status.tone === 'success') {
        await onAttached(status);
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

  return (
    <div style={s.overlay} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div style={s.dialog} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}>
        <h3 id={`${id}-title`} style={s.title}>
          Attach {riderLabel}
        </h3>
        {candidates.length === 0 ? (
          <p style={s.note}>
            Nothing can take a {rider.unit_type} from this base yet. Store and activate a piece that carries one in
            the same base{LAUNCHER_RIDER_TYPES.includes(rider.unit_type) ? ', link a Launcher to the base,' : ''} or
            place it on the board next to its host.
          </p>
        ) : (
          <fieldset style={s.fieldset}>
            <legend style={s.legend}>Attach it to</legend>
            {candidates.map((c) => {
              const reasonId = `${id}-${c.key}-why`;
              return (
                <div key={c.key} style={s.option}>
                  <label style={{ ...s.optionLabel, opacity: c.check.ok ? 1 : 0.75 }}>
                    <input
                      type="radio"
                      name={`${id}-host`}
                      value={c.key}
                      checked={choice === c.key}
                      disabled={!c.check.ok || saving}
                      aria-describedby={c.check.ok ? undefined : reasonId}
                      onChange={() => setChoice(c.key)}
                    />
                    {c.label}
                  </label>
                  {!c.check.ok && (
                    <span id={reasonId} style={s.reason}>
                      {c.check.reason}
                    </span>
                  )}
                </div>
              );
            })}
          </fieldset>
        )}
        {error && (
          <p role="alert" style={s.error}>
            {error}
          </p>
        )}
        <div style={s.actions}>
          <button ref={cancelRef} type="button" onClick={onClose} style={s.secondary}>
            Cancel
          </button>
          <button type="button" onClick={() => void attach()} disabled={!picked || saving} style={s.primary}>
            {saving ? 'Attaching…' : 'Attach'}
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
  note: { fontSize: '0.85rem', color: '#bbb', lineHeight: 1.45 },
  fieldset: { border: '1px solid #333', borderRadius: '4px', padding: '8px 12px', margin: 0 },
  legend: { fontSize: '0.75rem', color: '#bbb', textTransform: 'uppercase', letterSpacing: '0.05em', padding: '0 4px' },
  option: { padding: '6px 0', borderBottom: '1px solid #2a2a2a' },
  optionLabel: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.9rem', cursor: 'pointer' },
  reason: { display: 'block', marginLeft: '24px', fontSize: '0.75rem', color: '#ffcc80', lineHeight: 1.4 },
  error: { color: '#ffcdd2', fontSize: '0.8rem', margin: '12px 0 0', background: 'rgba(198,40,40,0.15)', padding: '8px', borderRadius: '4px' },
  actions: { display: 'flex', justifyContent: 'flex-end', gap: '12px', marginTop: '18px' },
  secondary: { background: 'transparent', border: '1px solid #555', color: '#ddd', borderRadius: '4px', padding: '6px 14px', cursor: 'pointer' },
  primary: { background: '#2e7d32', border: 'none', color: '#fff', borderRadius: '4px', padding: '6px 16px', cursor: 'pointer', fontWeight: 'bold' },
};
