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

const BTN_ACCEPT: React.CSSProperties = {
  background: '#3b7dd8', border: '1px solid #3b7dd8', color: '#fff',
  borderRadius: 4, padding: '0.4rem 0.9rem', fontSize: '0.85rem', cursor: 'pointer',
};
const BTN_DECLINE: React.CSSProperties = {
  background: 'none', border: '1px solid #3a3a3a', color: '#c5c5c5',
  borderRadius: 4, padding: '0.4rem 0.9rem', fontSize: '0.85rem', cursor: 'pointer',
};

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
      {error && <p role="alert" style={{ color: '#e07a6c', fontSize: '0.82rem' }}>{error}</p>}
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {pending.map((c) => {
          const clauses = (contractClauses ?? []).filter((cl) => cl.contract_id === c.id);
          return (
            <li key={c.id} style={{ padding: '0.85rem 0', borderBottom: '1px solid #2d2d2d' }}>
              <div style={{ marginBottom: '0.45rem', fontSize: '0.92rem' }}>
                <strong>{c.proposer_nation}</strong> proposes{c.title ? ` “${c.title}”` : ''}{' '}
                <span className="sub-text">(contract #{c.id})</span>
              </div>
              {/* These lines ARE the offer — what you are agreeing to. They were rendered in
                  .sub-text, i.e. 10px of #666, which is the smallest and faintest text available.
                  They get normal body treatment. */}
              {clauses.length > 0 && (
                <ul style={{ margin: '0 0 0.7rem', paddingLeft: '1.1rem', fontSize: '0.85rem', lineHeight: 1.7, color: '#c5c5c5' }}>
                  {clauses.map((cl, i) => <li key={i}>{describeClause(cl)}</li>)}
                </ul>
              )}
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  style={BTN_ACCEPT}
                  onClick={() => respond(c.id, 'contract_accept')}
                  disabled={busyId === c.id}
                  aria-label={`Accept the proposal from ${c.proposer_nation}`}
                >
                  {busyId === c.id ? 'Working…' : 'Accept'}
                </button>
                <button
                  type="button"
                  style={BTN_DECLINE}
                  onClick={() => respond(c.id, 'contract_decline')}
                  disabled={busyId === c.id}
                  aria-label={`Decline the proposal from ${c.proposer_nation}`}
                >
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
