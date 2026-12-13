import React, { useMemo, useState } from 'react';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import ProposalsInbox from './ProposalsInbox';
import ContractPropose from './ContractPropose';
import ContractsAccountant from './ContractsAccountant';
import ContractCard from './ContractCard';
import { describeClause, type ClauseRow } from '../../lib/contractClauses';
import { bucketContracts, counterparty, breachRecord } from '../../lib/contractView';

/**
 * ContractsPanel — the Contracts tab. Four views over one set of deals:
 *
 *   Proposals  deals awaiting your answer, deals awaiting theirs, and the form to start a new one
 *   Active     a card per running contract: terms in plain English + how each interval was paid
 *   Ledger     the accountant — what you owe and what you are owed right now
 *   History    everything closed, and the standing record of who has broken deals
 *
 * The panel reads contracts straight from the provider: the contract tables ARE RLS-scoped (see
 * migration 20260817190000_rls_realtime_spatial_contract_tables.sql), so a nation only ever receives
 * rows for deals it is a party to.
 */

type View = 'proposals' | 'active' | 'ledger' | 'history';

const VIEWS: { key: View; label: string }[] = [
  { key: 'proposals', label: 'Proposals' },
  { key: 'active', label: 'Active' },
  { key: 'ledger', label: 'Ledger' },
  { key: 'history', label: 'History' },
];

const STATUS_WORD: Record<string, string> = {
  fulfilled: 'completed', expired: 'ran its term', breached: 'ended in breach',
  cancelled: 'cancelled', declined: 'declined',
};

export default function ContractsPanel() {
  const { nationId, contracts, contractClauses, contractDues, gameState, refresh } = useGameData();
  const [view, setView] = useState<View>('proposals');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const nowInterval = gameState?.interval ?? 0;
  const buckets = useMemo(() => bucketContracts(contracts ?? [], nationId), [contracts, nationId]);
  const record = useMemo(() => breachRecord(contracts ?? [], nationId), [contracts, nationId]);

  const clausesFor = (id: number) =>
    ((contractClauses ?? []) as (ClauseRow & { contract_id: number })[]).filter((c) => c.contract_id === id);
  const duesFor = (id: number) => (contractDues ?? []).filter((d) => d.contract_id === id);

  const withdraw = async (id: number) => {
    setBusyId(id); setError(null);
    const { error: err } = await supabase.rpc('contract_cancel', { p_contract_id: id });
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
          {buckets.proposalsOut.length > 0 && (
            <section aria-labelledby="sent-heading" style={{ marginBottom: '1rem' }}>
              <h3 id="sent-heading">Awaiting their answer</h3>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {buckets.proposalsOut.map((c) => (
                  <li key={c.id} style={{ padding: '0.6rem 0', borderBottom: '1px solid #333' }}>
                    <div>
                      You proposed{c.title ? ` “${c.title}”` : ''} to <strong>{counterparty(c, nationId)}</strong>{' '}
                      <span className="sub-text">(contract #{c.id})</span>
                    </div>
                    <ul style={{ margin: '0.3rem 0 0.5rem 1rem' }}>
                      {clausesFor(c.id).map((cl, i) => <li key={i} className="sub-text">{describeClause(cl)}</li>)}
                    </ul>
                    <button type="button" onClick={() => withdraw(c.id)} disabled={busyId === c.id}>
                      {busyId === c.id ? 'Withdrawing…' : 'Withdraw'}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <ContractPropose />
        </>
      )}

      {view === 'active' && (
        buckets.active.length === 0 ? (
          <p className="sub-text">No contracts running. Propose one to get started.</p>
        ) : (
          buckets.active.map((c) => (
            <ContractCard
              key={c.id}
              contract={c}
              clauses={clausesFor(c.id)}
              dues={duesFor(c.id)}
              nationId={nationId}
              nowInterval={nowInterval}
              onChanged={refresh}
            />
          ))
        )
      )}

      {view === 'ledger' && <ContractsAccountant />}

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
