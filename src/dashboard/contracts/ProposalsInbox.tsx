import React, { useState } from 'react';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import { describeClause, type ClauseRow } from '../../lib/contractClauses';

/**
 * ProposalsInbox — the "Proposals awaiting you" strip on the Contracts panel. NOT a separate inbox screen:
 * it lives in the panel you already have, next to the dues. Lists contracts where you are the counterparty
 * and the status is still 'proposed', with Accept / Decline (contract_accept / contract_decline). Contract
 * data comes from useGameData (RLS-scoped + realtime), so the list refreshes itself after you act; a local
 * "acted" set hides a row immediately for responsiveness.
 */
interface ContractRow {
  id: number;
  proposer_nation: string;
  counter_nation: string;
  status: string;
  title: string | null;
}

export default function ProposalsInbox() {
  const { nationId, contracts, contractClauses } = useGameData() as unknown as {
    nationId: string | null;
    contracts?: ContractRow[];
    contractClauses?: (ClauseRow & { contract_id: number })[];
  };
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [acted, setActed] = useState<Set<number>>(new Set());

  const pending = (contracts ?? []).filter(
    (c) => c.counter_nation === nationId && c.status === 'proposed' && !acted.has(c.id),
  );

  if (pending.length === 0) return null;

  const respond = async (id: number, rpc: 'contract_accept' | 'contract_decline') => {
    setBusyId(id);
    setError(null);
    const { error: err } = await supabase.rpc(rpc, { p_contract_id: id });
    setBusyId(null);
    if (err) { setError(err.message); return; }
    setActed((s) => new Set(s).add(id));
  };

  return (
    <section aria-labelledby="proposals-heading" style={{ padding: '1rem', maxWidth: 760 }}>
      <h2 id="proposals-heading" style={{ marginTop: 0 }}>Proposals awaiting you</h2>
      {error && <p role="alert" style={{ color: '#c0392b' }}>{error}</p>}
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {pending.map((c) => {
          const clauses = (contractClauses ?? []).filter((cl) => cl.contract_id === c.id);
          return (
            <li key={c.id} style={{ padding: '0.75rem 0', borderBottom: '1px solid #333' }}>
              <div style={{ marginBottom: '0.4rem' }}>
                <strong>{c.proposer_nation}</strong> proposes{c.title ? ` “${c.title}”` : ''} <span className="sub-text">(contract #{c.id})</span>
              </div>
              {clauses.length > 0 && (
                <ul style={{ margin: '0 0 0.5rem 1rem' }}>
                  {clauses.map((cl, i) => <li key={i} className="sub-text">{describeClause(cl)}</li>)}
                </ul>
              )}
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button type="button" onClick={() => respond(c.id, 'contract_accept')} disabled={busyId === c.id}>
                  {busyId === c.id ? 'Working…' : 'Accept'}
                </button>
                <button type="button" onClick={() => respond(c.id, 'contract_decline')} disabled={busyId === c.id}>
                  Decline
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
