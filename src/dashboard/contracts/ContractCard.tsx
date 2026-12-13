import React, { useState } from 'react';
import { supabase } from '../../supabaseClient';
import { describeClause, type ClauseRow } from '../../lib/contractClauses';
import {
  counterparty, paymentTimeline, termProgress, intervalsLeft, overdueToMe,
  type DueState,
} from '../../lib/contractView';
import type { Contract, ContractDue } from '../../types';

/**
 * ContractCard — one active contract, with its terms in plain English and a strip showing how each
 * interval's payment went. This is the artifact two nations argue over: a late payment is visible to
 * both sides for as long as it stays unpaid, and the creditor decides what to do about it.
 *
 * Nothing here is automatic. `contract_declare_breach` only flags; the contract stays active and the
 * debtor can still make it good. Taking a loaned facility back is a further, separate press of
 * `contract_repossess`, which is what actually closes the contract.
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

interface Props {
  contract: Contract;
  clauses: ClauseRow[];
  dues: ContractDue[];
  nationId: string | null;
  nowInterval: number;
  onChanged: () => void;
}

export default function ContractCard({ contract, clauses, dues, nationId, nowInterval, onChanged }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const other = counterparty(contract, nationId);
  const cells = paymentTimeline(dues, contract.start_interval, contract.end_interval, nowInterval);
  const left = intervalsLeft(contract, nowInterval);
  const progress = termProgress(contract, nowInterval);
  const owedToMe = overdueToMe(dues, contract.id, nationId);
  const breached = contract.breached_at != null;
  const iAmLender = clauses.some((c) => c.kind === 'facility_use' && c.from_nation === nationId);

  const call = async (rpc: string, label: string) => {
    setBusy(rpc); setError(null); setNotice(null);
    const { data, error: err } = await supabase.rpc(rpc, { p_contract_id: contract.id });
    setBusy(null);
    if (err) { setError(err.message); return; }
    setNotice(typeof data === 'string' ? data : `${label} done.`);
    onChanged();
  };

  const headingId = `contract-${contract.id}-heading`;

  return (
    <article aria-labelledby={headingId} style={{ border: '1px solid #333', borderRadius: 10, padding: '1rem', marginBottom: '0.75rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div>
          <h3 id={headingId} style={{ margin: 0, fontSize: '1rem' }}>
            {contract.title || `Contract #${contract.id}`}
          </h3>
          <p className="sub-text" style={{ margin: '2px 0 0' }}>with {other} · contract #{contract.id}</p>
        </div>
        {breached ? (
          <span style={{ background: '#a33a2d', color: '#fff', borderRadius: 6, padding: '3px 10px', fontSize: '0.8rem' }}>
            In breach — {contract.breached_by === nationId ? 'you were named' : `${contract.breached_by} was named`}
          </span>
        ) : owedToMe.length > 0 ? (
          <span style={{ background: '#8a6d1f', color: '#fff', borderRadius: 6, padding: '3px 10px', fontSize: '0.8rem' }}>
            {owedToMe.length} payment{owedToMe.length === 1 ? '' : 's'} overdue to you
          </span>
        ) : null}
      </div>

      {left != null && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', margin: '0.8rem 0 0.2rem' }}>
          <span className="sub-text" style={{ minWidth: 48 }}>Term</span>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
            aria-label={`Term progress: ${left} intervals left`}
            style={{ flex: 1, height: 6, background: '#2d3340', borderRadius: 3, overflow: 'hidden' }}
          >
            <div style={{ width: `${Math.round(progress * 100)}%`, height: '100%', background: '#3b7dd8' }} />
          </div>
          <span className="sub-text">{left} left</span>
        </div>
      )}

      {clauses.length > 0 && (
        <div style={{ borderTop: '1px solid #333', marginTop: '0.8rem', paddingTop: '0.6rem' }}>
          <h4 style={{ margin: '0 0 0.35rem', fontSize: '0.85rem', fontWeight: 'normal' }} className="sub-text">Terms</h4>
          <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
            {clauses.map((cl, i) => <li key={i}>{describeClause(cl)}</li>)}
          </ul>
        </div>
      )}

      {cells.length > 0 && (
        <div style={{ borderTop: '1px solid #333', marginTop: '0.8rem', paddingTop: '0.6rem' }}>
          <h4 id={`tl-${contract.id}`} style={{ margin: '0 0 0.45rem', fontSize: '0.85rem', fontWeight: 'normal' }} className="sub-text">
            Payments by interval
          </h4>
          <ul aria-labelledby={`tl-${contract.id}`} style={{ display: 'flex', gap: 4, listStyle: 'none', padding: 0, margin: 0, flexWrap: 'wrap' }}>
            {cells.map((c) => (
              <li key={c.interval} style={{ flex: '1 1 18px', minWidth: 18, textAlign: 'center' }}>
                <span
                  title={`Interval ${c.interval}: ${STATE_STYLE[c.state].label}`}
                  style={{ display: 'block', height: 22, borderRadius: 4, background: STATE_STYLE[c.state].bg }}
                />
                <span style={{ fontSize: '0.65rem' }} className="sub-text">{c.interval}</span>
                <span style={SR_ONLY}>{`Interval ${c.interval}: ${STATE_STYLE[c.state].label}`}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && <p role="alert" style={{ color: '#e07a6c' }}>{error}</p>}
      {notice && <p role="status" style={{ color: '#7fd1a8' }}>{notice}</p>}

      <div style={{ borderTop: '1px solid #333', marginTop: '0.8rem', paddingTop: '0.6rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
        {!breached && owedToMe.length > 0 && (
          <button type="button" onClick={() => call('contract_declare_breach', 'Declare breach')} disabled={busy != null}>
            {busy === 'contract_declare_breach' ? 'Working…' : 'Declare breach'}
          </button>
        )}
        {breached && iAmLender && (
          <button type="button" onClick={() => call('contract_repossess', 'Repossess')} disabled={busy != null}>
            {busy === 'contract_repossess' ? 'Working…' : 'Repossess what I loaned'}
          </button>
        )}
        <button type="button" onClick={() => call('contract_cancel', 'Cancel')} disabled={busy != null}>
          {busy === 'contract_cancel' ? 'Working…' : 'Cancel contract'}
        </button>
      </div>

      {breached && (
        <p className="sub-text" style={{ margin: '0.5rem 0 0' }}>
          {contract.breach_reason}. The contract is still running — settling what is owed makes it good again.
        </p>
      )}
    </article>
  );
}
