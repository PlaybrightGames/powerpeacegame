import { useState } from 'react';
import { supabase } from '../../supabaseClient';
import { describeClause, type ClauseRow } from '../../lib/contractClauses';
import {
  counterparty, paymentTimeline, termProgress, intervalsLeft, overdueToMe, rateSummary,
  canCloseAsFulfilled, treasuryOwedByMe, hasRecurringPayments, oneTimePayments, type DueState,
} from '../../lib/contractView';
import type { Contract, ContractDue } from '../../types';

/**
 * ContractCard — the expanded detail of one active contract: what was agreed, how each interval's
 * payment went, and the three things either nation can do about it. Opened from a row in Active.
 *
 * This is the artifact two nations argue over, so a late payment stays visible to both sides for as
 * long as it is unpaid, and the creditor — not a timer — decides what to do about it.
 *
 * Ending a contract takes BOTH nations (20261213120000). One side asks, stating whether outstanding
 * payments are forgiven or still stand, and the other answers that offer. The card used to show a
 * "Cancel contract" button wired to contract_cancel, which could never succeed on a running contract:
 * it returned a message the UI rendered as success. That button is gone.
 *
 * Breach is separate and still one-sided: contract_declare_breach only FLAGS, the contract stays
 * active, and the debtor can make it good. Taking a loaned facility back is a further, separate press
 * of contract_repossess, which is what actually closes the contract.
 */

/** Visually hidden but read aloud. Inline because this codebase has no .sr-only utility. */
const SR_ONLY: React.CSSProperties = {
  position: 'absolute', width: 1, height: 1, padding: 0, margin: -1,
  overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0,
};

const STATE_STYLE: Record<DueState, { bg: string; label: string }> = {
  paid: { bg: '#1e6b4f', label: 'paid' },
  waived: { bg: '#4a5568', label: 'forgiven' },
  overdue: { bg: '#a33a2d', label: 'overdue' },
  due: { bg: '#8a6d1f', label: 'due now' },
  future: { bg: '#2d3340', label: 'not yet due' },
};
/** Only the states a player needs explained; 'not yet due' is self-evident from position. */
const LEGEND: DueState[] = ['paid', 'overdue', 'due', 'waived'];

const TILE: React.CSSProperties = { background: '#202020', borderRadius: 4, padding: '0.55rem 0.7rem', flex: '1 1 110px' };
const BTN: React.CSSProperties = {
  background: 'none', border: '1px solid #3a3a3a', color: '#c5c5c5',
  borderRadius: 4, padding: '0.35rem 0.7rem', fontSize: '0.8rem', cursor: 'pointer',
};
const BTN_WARN: React.CSSProperties = { ...BTN, border: '1px solid #6b3a30', color: '#d98b78' };
const BTN_PRIMARY: React.CSSProperties = { ...BTN, background: '#3b7dd8', borderColor: '#3b7dd8', color: '#fff' };
const PILL: React.CSSProperties = { borderRadius: 4, padding: '3px 10px', fontSize: '0.78rem', color: '#fff', height: 'fit-content' };

interface Props {
  contract: Contract;
  clauses: ClauseRow[];
  dues: ContractDue[];
  nationId: string | null;
  nowInterval: number;
  onChanged: () => void;
  /** Switch the panel to Payments, focused on this contract. Omitted in tests that don't need it. */
  onGoToPayments?: () => void;
}

export default function ContractCard({ contract, clauses, dues, nationId, nowInterval, onChanged, onGoToPayments }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [forgives, setForgives] = useState(false);

  const other = counterparty(contract, nationId);
  // The interval strip only for a contract that bills by the interval; one-off payments are listed.
  const recurring = hasRecurringPayments(clauses);
  const cells = recurring ? paymentTimeline(dues, contract.start_interval, contract.end_interval, nowInterval) : [];
  const oneOffs = recurring ? [] : oneTimePayments(dues, nationId, nowInterval);
  const left = intervalsLeft(contract, nowInterval);
  const progress = termProgress(contract, nowInterval);
  const owedToMe = overdueToMe(dues, contract.id, nationId);
  const rate = rateSummary(clauses);
  const breached = contract.breached_at != null;
  const iAmLender = clauses.some((c) => c.kind === 'facility_use' && c.from_nation === nationId);
  const finished = canCloseAsFulfilled(contract, clauses, dues);
  const iOweTreasury = treasuryOwedByMe(dues, contract.id, nationId);

  const endAsker = contract.end_requested_by ?? null;
  const iAsked = endAsker != null && endAsker === nationId;
  const theyAsked = endAsker != null && endAsker !== nationId;

  const call = async (rpc: string, label: string, extra: Record<string, unknown> = {}) => {
    setBusy(rpc); setError(null); setNotice(null);
    const { data, error: err } = await supabase.rpc(rpc, { p_contract_id: contract.id, ...extra });
    setBusy(null);
    if (err) { setError(err.message); return; }
    setNotice(typeof data === 'string' ? data : `${label} done.`);
    setAsking(false);
    onChanged();
  };

  const headingId = `contract-${contract.id}-heading`;

  return (
    <article aria-labelledby={headingId} style={{ borderTop: '1px solid #2d2d2d', padding: '0.9rem 0.15rem 0.3rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div>
          <h4 id={headingId} style={{ margin: 0, fontSize: '0.95rem' }}>
            {contract.title || `Contract #${contract.id}`}
          </h4>
          <p className="sub-text" style={{ margin: '2px 0 0', fontSize: '0.75rem' }}>with {other} · contract #{contract.id}</p>
        </div>
        {breached ? (
          <span style={{ ...PILL, background: '#a33a2d' }}>
            In breach — {contract.breached_by === nationId ? 'you were named' : `${contract.breached_by} was named`}
          </span>
        ) : owedToMe.length > 0 ? (
          <span style={{ ...PILL, background: '#8a6d1f' }}>
            {owedToMe.length} payment{owedToMe.length === 1 ? '' : 's'} overdue to you
          </span>
        ) : null}
      </div>

      <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', margin: '0.75rem 0 0.8rem' }}>
        <div style={TILE}>
          <div className="sub-text" style={{ fontSize: '0.68rem' }}>Overdue to you</div>
          <div style={{ fontSize: '1.05rem', marginTop: 1, color: owedToMe.length ? '#e7a07a' : undefined }}>
            {owedToMe.length === 0 ? 'none' : `${owedToMe.length} payment${owedToMe.length === 1 ? '' : 's'}`}
          </div>
        </div>
        {rate && (
          <div style={TILE}>
            <div className="sub-text" style={{ fontSize: '0.68rem' }}>Rate</div>
            <div style={{ fontSize: '1.05rem', marginTop: 1 }}>{rate}</div>
          </div>
        )}
        {left != null && (
          <div style={TILE}>
            <div className="sub-text" style={{ fontSize: '0.68rem' }}>Intervals left</div>
            <div style={{ fontSize: '1.05rem', marginTop: 1 }}>{left}</div>
          </div>
        )}
      </div>

      {left != null && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.8rem' }}>
          <span className="sub-text" style={{ minWidth: 40, fontSize: '0.72rem' }}>Term</span>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
            aria-label={`Term progress: ${left} intervals left`}
            style={{ flex: 1, height: 5, background: '#2d3340', borderRadius: 3, overflow: 'hidden' }}
          >
            <div style={{ width: `${Math.round(progress * 100)}%`, height: '100%', background: '#3b7dd8' }} />
          </div>
        </div>
      )}

      {clauses.length > 0 && (
        <div style={{ marginBottom: '0.8rem' }}>
          <h5 style={{ margin: '0 0 0.35rem', fontSize: '0.72rem', fontWeight: 'normal' }} className="sub-text">Terms</h5>
          <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.82rem', lineHeight: 1.7 }}>
            {clauses.map((cl, i) => <li key={i}>{describeClause(cl)}</li>)}
          </ul>
        </div>
      )}

      {cells.length > 0 && (
        <div style={{ marginBottom: '0.8rem' }}>
          <h5 id={`tl-${contract.id}`} style={{ margin: '0 0 0.4rem', fontSize: '0.72rem', fontWeight: 'normal' }} className="sub-text">
            Payments by interval
          </h5>
          <ul aria-labelledby={`tl-${contract.id}`} style={{ display: 'flex', gap: 3, listStyle: 'none', padding: 0, margin: 0, flexWrap: 'wrap' }}>
            {cells.map((c) => (
              <li key={c.interval} style={{ flex: '1 1 16px', minWidth: 16, textAlign: 'center' }}>
                <span
                  title={`Interval ${c.interval}: ${STATE_STYLE[c.state].label}`}
                  style={{ display: 'block', height: 24, borderRadius: 3, background: STATE_STYLE[c.state].bg }}
                />
                <span style={SR_ONLY}>{`Interval ${c.interval}: ${STATE_STYLE[c.state].label}`}</span>
              </li>
            ))}
          </ul>
          <ul style={{ display: 'flex', gap: '0.7rem', listStyle: 'none', padding: 0, margin: '0.4rem 0 0', flexWrap: 'wrap' }}>
            {LEGEND.map((s) => (
              <li key={s} className="sub-text" style={{ fontSize: '0.68rem' }}>
                <span aria-hidden="true" style={{ display: 'inline-block', width: 7, height: 7, borderRadius: 2, background: STATE_STYLE[s].bg, marginRight: 4 }} />
                {STATE_STYLE[s].label}
              </li>
            ))}
          </ul>
        </div>
      )}

      {oneOffs.length > 0 && (
        <div style={{ marginBottom: '0.8rem' }}>
          <h5 id={`pay-${contract.id}`} style={{ margin: '0 0 0.4rem', fontSize: '0.72rem', fontWeight: 'normal' }} className="sub-text">
            {oneOffs.length === 1 ? 'Payment' : 'Payments'}
          </h5>
          <ul aria-labelledby={`pay-${contract.id}`} style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {oneOffs.map((p) => (
              <li key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.6rem', fontSize: '0.82rem', padding: '0.3rem 0', flexWrap: 'wrap' }}>
                <span>{p.text}</span>
                <span style={{ ...PILL, background: STATE_STYLE[p.state].bg }}>{p.status}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && <p role="alert" style={{ color: '#e07a6c', fontSize: '0.8rem' }}>{error}</p>}
      {notice && <p role="status" style={{ color: '#7fd1a8', fontSize: '0.8rem' }}>{notice}</p>}

      {theyAsked && (
        <div style={{ background: '#1d1a19', border: '1px solid #3a3a3a', borderRadius: 4, padding: '0.6rem 0.7rem', marginBottom: '0.7rem' }}>
          <p style={{ margin: 0, fontSize: '0.82rem' }}>
            <strong>{endAsker}</strong> proposes cancelling this contract.{' '}
            {contract.end_request_forgives
              ? 'Outstanding payments would be forgiven.'
              : 'Outstanding payments would still be owed.'}
          </p>
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.55rem', flexWrap: 'wrap' }}>
            <button type="button" style={BTN_PRIMARY} disabled={busy != null}
              onClick={() => call('contract_respond_end', 'Accept', { p_accept: true })}>
              {busy === 'contract_respond_end' ? 'Working…' : 'Accept cancellation'}
            </button>
            <button type="button" style={BTN} disabled={busy != null}
              onClick={() => call('contract_respond_end', 'Refuse', { p_accept: false })}>
              Refuse
            </button>
          </div>
        </div>
      )}

      {iAsked && (
        <div style={{ background: '#1a1a1a', border: '1px solid #2d2d2d', borderRadius: 4, padding: '0.6rem 0.7rem', marginBottom: '0.7rem' }}>
          <p className="sub-text" style={{ margin: 0, fontSize: '0.8rem' }}>
            You proposed cancelling this contract{contract.end_request_forgives ? ', forgiving what is owed' : ', with what is owed still standing'}.
            It keeps running until {other} agrees.
          </p>
          <button type="button" style={{ ...BTN, marginTop: '0.5rem' }} disabled={busy != null}
            onClick={() => call('contract_withdraw_end_request', 'Withdraw')}>
            {busy === 'contract_withdraw_end_request' ? 'Working…' : 'Withdraw request'}
          </button>
        </div>
      )}

      {asking && !endAsker && (
        <div style={{ background: '#1a1a1a', border: '1px solid #2d2d2d', borderRadius: 4, padding: '0.6rem 0.7rem', marginBottom: '0.7rem' }}>
          <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
            <legend className="sub-text" style={{ fontSize: '0.78rem', padding: 0 }}>
              What happens to payments already owed?
            </legend>
            <label style={{ display: 'block', fontSize: '0.82rem', marginTop: '0.4rem' }}>
              <input type="radio" name={`forgive-${contract.id}`} checked={!forgives} onChange={() => setForgives(false)} />{' '}
              They are still owed
            </label>
            <label style={{ display: 'block', fontSize: '0.82rem', marginTop: '0.2rem' }}>
              <input type="radio" name={`forgive-${contract.id}`} checked={forgives} onChange={() => setForgives(true)} />{' '}
              Forgive them
            </label>
          </fieldset>
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.55rem', flexWrap: 'wrap' }}>
            <button type="button" style={BTN_PRIMARY} disabled={busy != null}
              onClick={() => call('contract_request_end', 'Request', { p_forgive_dues: forgives })}>
              {busy === 'contract_request_end' ? 'Sending…' : `Send cancellation request to ${other}`}
            </button>
            <button type="button" style={BTN} onClick={() => setAsking(false)}>Never mind</button>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', paddingBottom: '0.3rem' }}>
        {/* Paying happens in Payments, where every due across every contract is in one place and the
            amounts are shown. This takes you to that row rather than duplicating the pay flow here. */}
        {iOweTreasury.length > 0 && onGoToPayments && (
          <button
            type="button"
            style={BTN_PRIMARY}
            onClick={onGoToPayments}
            aria-label={`Pay ${iOweTreasury.length} treasury payment${iOweTreasury.length === 1 ? '' : 's'} on this contract, in Payments`}
          >
            Pay {iOweTreasury.length} payment{iOweTreasury.length === 1 ? '' : 's'}
          </button>
        )}
        {!breached && owedToMe.length > 0 && (
          <button type="button" style={BTN_WARN} onClick={() => call('contract_declare_breach', 'Declare breach')} disabled={busy != null}>
            {busy === 'contract_declare_breach' ? 'Working…' : 'Declare breach'}
          </button>
        )}
        {breached && iAmLender && (
          <button type="button" style={BTN_WARN} onClick={() => call('contract_repossess', 'Repossess')} disabled={busy != null}>
            {busy === 'contract_repossess' ? 'Working…' : 'Repossess what I loaned'}
          </button>
        )}
        {/* A one-off exchange that has completed has no other way out: it cannot expire (no term)
            and cannot be breached (nothing owed), so without this it stays active forever. */}
        {finished && (
          <button type="button" style={BTN_PRIMARY} disabled={busy != null}
            onClick={() => call('contract_mark_fulfilled', 'Close')}>
            {busy === 'contract_mark_fulfilled' ? 'Closing…' : 'Close as fulfilled'}
          </button>
        )}
        {!endAsker && !asking && (
          <button type="button" style={BTN} onClick={() => setAsking(true)}>Propose cancellation</button>
        )}
      </div>

      {finished && (
        <p className="sub-text" style={{ margin: '0.5rem 0 0' }}>
          Everything in this contract has been settled — closing it needs no agreement.
        </p>
      )}

      {breached && (
        <p className="sub-text" style={{ margin: '0.5rem 0 0', fontSize: '0.78rem' }}>
          {contract.breach_reason}. The contract is still running — settling what is owed makes it good again.
        </p>
      )}
    </article>
  );
}
