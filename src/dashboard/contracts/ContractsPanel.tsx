import React, { useMemo, useState } from 'react';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import ProposalsInbox from './ProposalsInbox';
import ContractPropose from './ContractPropose';
import ContractsAccountant from './ContractsAccountant';
import ContractRow from './ContractRow';
import { describeClause, type ClauseRow } from '../../lib/contractClauses';
import { bucketContracts, counterparty, breachRecord } from '../../lib/contractView';

/**
 * ContractsPanel — the Contracts tab. Four views over one set of deals:
 *
 *   Proposals  deals awaiting your answer, deals awaiting theirs, and the form to start a new one
 *   Active     one row per running contract, opening into its card: terms in plain English and
 *              how every interval was paid
 *   Payments   what you owe and what you are owed right now, across every contract
 *   History    everything closed, and the standing record of who has broken deals
 *
 * The panel reads contracts straight from the provider: the contract tables ARE RLS-scoped (see
 * migration 20260817190000_rls_realtime_spatial_contract_tables.sql), so a nation only ever receives
 * rows for deals it is a party to.
 */

type View = 'proposals' | 'active' | 'payments' | 'history';

const BTN_QUIET: React.CSSProperties = {
  background: 'none', border: '1px solid #3a3a3a', color: '#a9a9a9',
  borderRadius: 4, padding: '0.3rem 0.6rem', fontSize: '0.78rem', cursor: 'pointer',
};
const BTN_PRIMARY: React.CSSProperties = {
  background: '#3b7dd8', border: '1px solid #3b7dd8', color: '#fff',
  borderRadius: 4, padding: '0.4rem 0.8rem', fontSize: '0.84rem', cursor: 'pointer',
};

const VIEWS: { key: View; label: string }[] = [
  { key: 'proposals', label: 'Proposals' },
  { key: 'active', label: 'Active' },
  { key: 'payments', label: 'Payments' },
  { key: 'history', label: 'History' },
];

const STATUS_WORD: Record<string, string> = {
  fulfilled: 'completed', expired: 'ran its term', breached: 'ended in breach',
  withdrawn: 'withdrawn before it was answered', ended: 'ended by agreement', declined: 'declined',
};

export default function ContractsPanel() {
  const { nationId, contracts, contractClauses, contractDues, gameState, refresh } = useGameData();
  const [view, setView] = useState<View>('proposals');
  const [busyId, setBusyId] = useState<number | null>(null);
  // One contract open at a time: Active is a list you scan, not a wall of expanded cards.
  const [openId, setOpenId] = useState<number | null>(null);
  // The propose form used to sit open at the bottom of Proposals, below the offers, which both
  // buried the offers and made the form feel like an afterthought. It is now behind its own button.
  const [composing, setComposing] = useState(false);
  // Which contract's dues Payments should scroll to and mark, set by the Pay button on a card.
  const [focusContractId, setFocusContractId] = useState<number | null>(null);

  const goToPayments = (contractId: number) => {
    setFocusContractId(contractId);
    setView('payments');
  };
  const [error, setError] = useState<string | null>(null);

  const nowInterval = gameState?.interval ?? 0;
  const buckets = useMemo(() => bucketContracts(contracts ?? [], nationId), [contracts, nationId]);
  const record = useMemo(() => breachRecord(contracts ?? [], nationId), [contracts, nationId]);

  const clausesFor = (id: number) =>
    ((contractClauses ?? []) as (ClauseRow & { contract_id: number })[]).filter((c) => c.contract_id === id);
  const duesFor = (id: number) => (contractDues ?? []).filter((d) => d.contract_id === id);

  const withdraw = async (id: number) => {
    setBusyId(id); setError(null);
    const { error: err } = await supabase.rpc('contract_withdraw_proposal', { p_contract_id: id });
    setBusyId(null);
    if (err) { setError(err.message); return; }
    await refresh();
  };

  const count = (n: number) => (n > 0 ? ` (${n})` : '');

  return (
    <section aria-labelledby="contracts-heading" style={{ padding: '1rem', maxWidth: 820 }}>
      <h2 id="contracts-heading" style={{ marginTop: 0 }}>Contracts</h2>

      <nav aria-label="Contract views" style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', borderBottom: '1px solid #333', marginBottom: '1rem' }}>
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            onClick={() => setView(v.key)}
            aria-current={view === v.key ? 'page' : undefined}
            style={{
              background: 'none', border: 'none', borderBottom: view === v.key ? '2px solid #3b7dd8' : '2px solid transparent',
              padding: '0.5rem 0.75rem', cursor: 'pointer', color: 'inherit',
              fontWeight: view === v.key ? 600 : 400,
            }}
          >
            {v.label}
            {v.key === 'proposals' && count(buckets.proposalsIn.length)}
            {v.key === 'active' && count(buckets.active.length)}
          </button>
        ))}
      </nav>

      {error && <p role="alert" style={{ color: '#e07a6c' }}>{error}</p>}

      {view === 'proposals' && (
        <>
          <ProposalsInbox />

          {composing ? (
            <div style={{ borderTop: '1px solid #2d2d2d', marginTop: '0.5rem' }}>
              <ContractPropose />
              <div style={{ padding: '0 1rem 1rem' }}>
                <button type="button" onClick={() => setComposing(false)} style={BTN_QUIET}>
                  Close without proposing
                </button>
              </div>
            </div>
          ) : (
            <div style={{ borderTop: '1px solid #2d2d2d', marginTop: '0.5rem', padding: '0.9rem 0.15rem' }}>
              <button type="button" onClick={() => setComposing(true)} style={BTN_PRIMARY}>
                New proposal
              </button>
              <span className="sub-text" style={{ marginLeft: '0.6rem', fontSize: '0.78rem' }}>
                {/* NOT "a trade link": that template is deliberately not offered (founder,
                    2026-12-12) because cross-nation adjacency linking has no UI behind it. The
                    form's own options are Sell-or-gift, Loan, Build rights and Trade link — this
                    line must match them. */}
                Sell or gift one of your pieces, loan them a facility, let them build on your land,
                or open a trade link.
              </span>
            </div>
          )}

          {/* An offer that is still pending is NOT a running contract, so it deliberately gets none of
              the card's machinery: no payment strip, no term bar, no breach language. There is nothing
              to track yet — only the terms you sent and the choice to take them back. */}
          {buckets.proposalsOut.length > 0 && (
            <section aria-labelledby="sent-heading" style={{ marginTop: '1.1rem' }}>
              <h3 id="sent-heading" className="sub-text" style={{ fontSize: '0.78rem', fontWeight: 'normal', margin: '0 0 0.3rem' }}>
                Sent — waiting on an answer
              </h3>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {buckets.proposalsOut.map((c) => (
                  <li key={c.id} style={{ display: 'flex', alignItems: 'center', gap: '0.7rem', padding: '0.5rem 0.15rem', borderBottom: '1px solid #242424' }}>
                    <span style={{ flex: '1 1 160px', minWidth: 0 }}>
                      <span style={{ display: 'block', fontSize: '0.85rem' }}>
                        {c.title || `Contract #${c.id}`}{' '}
                        <span className="sub-text">to {counterparty(c, nationId)} · #{c.id}</span>
                      </span>
                      <span className="sub-text" style={{ display: 'block', fontSize: '0.75rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {clausesFor(c.id).map(describeClause).join(' · ')}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => withdraw(c.id)}
                      disabled={busyId === c.id}
                      aria-label={`Withdraw proposal to ${counterparty(c, nationId)}`}
                      style={BTN_QUIET}
                    >
                      {busyId === c.id ? 'Withdrawing…' : 'Withdraw proposal'}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {view === 'active' && (
        buckets.active.length === 0 ? (
          <p className="sub-text">No contracts running. Propose one to get started.</p>
        ) : (
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {buckets.active.map((c) => (
              <ContractRow
                key={c.id}
                contract={c}
                clauses={clausesFor(c.id)}
                dues={duesFor(c.id)}
                nationId={nationId}
                nowInterval={nowInterval}
                expanded={openId === c.id}
                onToggle={() => setOpenId(openId === c.id ? null : c.id)}
                onChanged={refresh}
                onGoToPayments={() => goToPayments(c.id)}
              />
            ))}
          </ul>
        )
      )}

      {view === 'payments' && <ContractsAccountant focusContractId={focusContractId} />}

      {view === 'history' && (
        <>
          {(record.theyBroke.length > 0 || record.youBroke.length > 0) && (
            <section aria-labelledby="record-heading" style={{ marginBottom: '1.2rem' }}>
              <h3 id="record-heading">Broken deals</h3>
              <p className="sub-text" style={{ marginTop: 0 }}>
                Who has broken a deal with you, and which you have been named for. This record stays.
              </p>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {record.theyBroke.map((c) => (
                  <li key={`t${c.id}`} style={{ padding: '0.3rem 0' }}>
                    <strong>{c.breached_by}</strong> broke contract #{c.id}{c.title ? ` “${c.title}”` : ''}
                  </li>
                ))}
                {record.youBroke.map((c) => (
                  <li key={`y${c.id}`} style={{ padding: '0.3rem 0' }}>
                    You were named on contract #{c.id}{c.title ? ` “${c.title}”` : ''} with {counterparty(c, nationId)}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <h3>Closed contracts</h3>
          {buckets.history.length === 0 ? (
            <p className="sub-text">Nothing closed yet.</p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {buckets.history.map((c) => (
                <li key={c.id} style={{ padding: '0.6rem 0', borderBottom: '1px solid #333' }}>
                  <div>
                    {c.title || `Contract #${c.id}`} with <strong>{counterparty(c, nationId)}</strong>{' '}
                    <span className="sub-text">— {STATUS_WORD[c.status] ?? c.status}</span>
                  </div>
                  <ul style={{ margin: '0.3rem 0 0 1rem' }}>
                    {clausesFor(c.id).map((cl, i) => <li key={i} className="sub-text">{describeClause(cl)}</li>)}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
