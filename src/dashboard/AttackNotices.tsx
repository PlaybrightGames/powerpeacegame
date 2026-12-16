import React, { useId, useMemo, useState } from 'react';
import { useGameData } from '../GameContext';
import { supabase } from '../supabaseClient';
import { ATTACK_RECORDS_READ, attackNotice, attacksOnNation, type AttackNotice } from './attackRecords';
import { actionStatus, type ActionStatus } from './militaryDashboard/militaryRoster';
import { ActionStatusLine } from './militaryDashboard/ActionStatusLine';

/** How many attacks are listed before "Show all". The newest come first. */
export const ATTACKS_SHOWN = 5;

/**
 * "Attacks on your pieces", in the notification window — where the victim of an attack can
 * DISPUTE it (founder, 2026-12-15, Q2: "damage is done at once, but in the victims notification it
 * can still show a dispute option").
 *
 * This replaces the full-screen Accept/Dispute gate (`CombatAlert`), which held every attack until
 * the victim answered. Damage now lands at once; a dispute flags the attack for the host, who puts
 * it right with the host tools if it was wrong (D25). Nothing is undone by the dispute itself, and
 * the window says so before the player sends one.
 *
 * Lists nothing — not even its heading — while no attack has hit the nation.
 */
export function AttackNotices() {
  const { combat, nationId, units, facilities, settlements, refresh } = useGameData();
  const headingId = useId();
  const [showAll, setShowAll] = useState(false);
  /** Disputed here and not yet re-read: shown as disputed at once. */
  const [disputedHere, setDisputedHere] = useState<Set<number>>(new Set());
  /** The attack whose dispute form is open. */
  const [openId, setOpenId] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  /** The server's answer to the last dispute sent, in its own words. */
  const [result, setResult] = useState<ActionStatus | null>(null);

  const notices = useMemo(
    () =>
      attacksOnNation(combat, nationId).map((record) =>
        attackNotice(record, {
          units: units ?? [],
          facilities: facilities ?? [],
          settlements: settlements ?? [],
        }),
      ),
    [combat, nationId, units, facilities, settlements],
  );

  if (notices.length === 0) return null;
  const shown = showAll ? notices : notices.slice(0, ATTACKS_SHOWN);

  const toggleForm = (id: number) => {
    setOpenId((current) => (current === id ? null : id));
    setReason('');
    setResult(null);
  };

  const sendDispute = async (notice: AttackNotice) => {
    if (busyId !== null) return;
    setBusyId(notice.id);
    setResult(null);
    try {
      const trimmed = reason.trim();
      const { data, error } = await supabase.rpc('dispute_attack', {
        p_exchange_id: notice.id,
        p_reason: trimmed.length > 0 ? trimmed : null,
      });
      const status = actionStatus(data, error, 'Disputed. The host has been told and will look at it.');
      setResult(status);
      if (status.tone !== 'error') {
        setDisputedHere((prev) => new Set(prev).add(notice.id));
        setOpenId(null);
        setReason('');
        await refresh();
      }
    } catch (err) {
      setResult({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section aria-labelledby={headingId} style={s.section}>
      <h2 id={headingId} style={s.heading}>Attacks on your pieces</h2>
      <p style={s.intro}>
        The damage has already been done. If an attack looks wrong, dispute it: the host is told and can put it right.
      </p>
      {/* The server's own sentence for the last dispute sent. Always mounted, so it is announced. */}
      <ActionStatusLine status={result} onDismiss={() => setResult(null)} />
      <ul style={s.list}>
        {shown.map((n) => {
          const disputed = n.disputed || disputedHere.has(n.id);
          const formOpen = openId === n.id && !disputed;
          const formId = `${headingId}-dispute-${n.id}`;
          const reasonId = `${formId}-reason`;
          return (
            <li key={n.id} style={s.item}>
              <div style={s.text}>{n.text}</div>
              {n.at && (
                <time dateTime={n.at} style={s.when}>
                  {formatWhen(n.at)}
                </time>
              )}
              <div style={s.row}>
                {disputed ? (
                  <span style={s.disputedTag}>Disputed — the host has been told.</span>
                ) : (
                  <button
                    type="button"
                    style={s.disputeBtn}
                    aria-label={`Dispute: ${n.text}`}
                    aria-expanded={formOpen}
                    aria-controls={formOpen ? formId : undefined}
                    disabled={busyId !== null}
                    onClick={() => toggleForm(n.id)}
                  >
                    Dispute
                  </button>
                )}
              </div>
              {formOpen && (
                <div id={formId} style={s.form}>
                  <label htmlFor={reasonId} style={s.label}>
                    What was wrong with it? (optional)
                  </label>
                  <textarea
                    id={reasonId}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    rows={2}
                    style={s.textarea}
                  />
                  <div style={s.row}>
                    <button
                      type="button"
                      style={s.sendBtn}
                      disabled={busyId !== null}
                      onClick={() => void sendDispute(n)}
                    >
                      {busyId === n.id ? 'Sending…' : 'Send dispute'}
                    </button>
                    <button type="button" style={s.cancelBtn} disabled={busyId !== null} onClick={() => setOpenId(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {notices.length > ATTACKS_SHOWN && (
        <button type="button" style={s.moreBtn} aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
          {showAll
            ? 'Show only the latest'
            : notices.length >= ATTACK_RECORDS_READ
              ? `Show the latest ${notices.length} attacks`
              : `Show all ${notices.length} attacks`}
        </button>
      )}
    </section>
  );
}

/** "Dec 15, 14:05" in the player's own locale; the raw value when it does not parse. */
function formatWhen(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// Text colours chosen for at least 4.5:1 on the window's #262626 / #333 (WCAG 1.4.3).
const s: Record<string, React.CSSProperties> = {
  section: { marginBottom: '12px', paddingBottom: '4px', borderBottom: '1px solid #444' },
  heading: { margin: '0 0 4px', fontSize: '13px', fontWeight: 'bold', textTransform: 'uppercase', letterSpacing: '0.04em', color: '#ffcdd2' },
  intro: { margin: '0 0 8px', fontSize: '12px', color: '#bbb', lineHeight: 1.4 },
  list: { listStyle: 'none', margin: 0, padding: 0 },
  item: { backgroundColor: '#333', padding: '10px', borderRadius: '4px', marginBottom: '8px', borderLeft: '4px solid #e57373' },
  text: { fontSize: '13px', color: '#fff', lineHeight: 1.4 },
  when: { display: 'block', fontSize: '11px', color: '#aaa', marginTop: '2px' },
  row: { display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center', marginTop: '6px' },
  disputedTag: { fontSize: '11px', color: '#ffe0b2', border: '1px solid #b26a00', borderRadius: '3px', padding: '2px 6px' },
  disputeBtn: { backgroundColor: 'transparent', color: '#ffcdd2', border: '1px solid #e57373', padding: '4px 8px', borderRadius: '3px', cursor: 'pointer', fontSize: '11px' },
  form: { marginTop: '6px' },
  label: { display: 'block', fontSize: '11px', color: '#ccc', marginBottom: '4px' },
  textarea: { width: '100%', boxSizing: 'border-box', background: '#1e1e1e', color: '#fff', border: '1px solid #555', borderRadius: '3px', padding: '6px', font: 'inherit', fontSize: '12px', resize: 'vertical' },
  sendBtn: { backgroundColor: '#c62828', color: '#fff', border: 'none', padding: '4px 10px', borderRadius: '3px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold' },
  cancelBtn: { backgroundColor: 'transparent', color: '#ccc', border: '1px solid #555', padding: '4px 8px', borderRadius: '3px', cursor: 'pointer', fontSize: '11px' },
  moreBtn: { background: 'none', border: '1px solid #555', color: '#ccc', borderRadius: '3px', padding: '4px 8px', cursor: 'pointer', fontSize: '11px', marginBottom: '8px' },
};
