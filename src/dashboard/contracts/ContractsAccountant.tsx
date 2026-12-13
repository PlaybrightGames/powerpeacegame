import React, { useState, useEffect, useCallback } from 'react';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import '../../styles/economyStyles.css';

/**
 * ContractsAccountant — the Ledger view of ContractsPanel: "You owe / You're owed".
 *
 * Reads open dues through the my_dues() RPC, which folds both sides of every contract into one list
 * and marks each row debtor/creditor. (The contract tables themselves ARE RLS-scoped and the provider
 * reads them directly — see ContractsPanel — but that gives four tables to join, not one list.)
 *
 * Treasury dues get a working "Pay now" (contract_pay). Resource dues are settled by delivering the
 * resource through the Shipments flow, so they carry guidance rather than a button — wiring
 * deliver_for_contract into this panel is still an open question. A creditor can forgive any open due
 * outright (contract_waive_due). Nothing is ever paid automatically.
 */
interface Due {
  due_id: number;
  contract_id: number;
  contract_title: string | null;
  contract_breached: boolean;
  role: 'debtor' | 'creditor';
  counterparty: string;
  kind: string;
  resource: string | null;
  amount: number;
  paid_amount: number;
  remaining: number;
  status: 'pending' | 'overdue';
  due_interval: number | null;
}

const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0));

export default function ContractsAccountant() {
  const { nationId } = useGameData();
  const [dues, setDues] = useState<Due[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: err } = await supabase.rpc('my_dues');
    if (err) setError(err.message);
    else setDues((data ?? []) as Due[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load, nationId]);

  const payNow = async (d: Due) => {
    setBusyId(d.due_id);
    setError(null);
    const { error: err } = await supabase.rpc('contract_pay', { p_due_id: d.due_id });
    setBusyId(null);
    if (err) {
      setError(err.message);
      return;
    }
    await load();
  };

  const forgive = async (d: Due) => {
    setBusyId(d.due_id);
    setError(null);
    const { error: err } = await supabase.rpc('contract_waive_due', { p_due_id: d.due_id });
    setBusyId(null);
    if (err) {
      setError(err.message);
      return;
    }
    await load();
  };

  const owe = dues.filter((d) => d.role === 'debtor');
  const owed = dues.filter((d) => d.role === 'creditor');

  const value = (d: Due) => (d.kind === 'pay_resource' ? `${num(d.remaining)} ${d.resource}` : `${num(d.remaining)} treasury`);
  const when = (d: Due) => (d.due_interval == null ? 'payable anytime' : `by interval ${d.due_interval}`);

  return (
    <section aria-labelledby="accountant-heading" style={{ padding: '1rem', maxWidth: 760 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem' }}>
        <h2 id="accountant-heading" style={{ margin: 0 }}>Accountant — contract dues</h2>
        <button type="button" onClick={load} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      <p className="sub-text">What you owe and what you're owed across your active contracts. Nothing is paid automatically.</p>

      {error && (
        <p role="alert" style={{ color: '#c0392b' }}>{error}</p>
      )}

      {loading ? (
        <p>Loading dues…</p>
      ) : (
        <>
          <h3>You owe</h3>
          {owe.length === 0 ? (
            <p className="sub-text">Nothing owed — you're all settled.</p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {owe.map((d) => (
                <li key={d.due_id} style={{ padding: '0.5rem 0', borderBottom: '1px solid #333', display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <span style={{ flex: '1 1 320px' }}>
                    You owe <strong>{d.counterparty}</strong> {value(d)} <span className="sub-text">({when(d)})</span>
                    {' — '}contract #{d.contract_id}{d.contract_title ? ` “${d.contract_title}”` : ''}
                  </span>
                  {d.status === 'overdue' && <span style={{ color: '#c0392b', fontWeight: 700 }}>OVERDUE</span>}
                  {d.contract_breached && <span style={{ color: '#c0392b', fontWeight: 700 }}>IN BREACH</span>}
                  {d.kind === 'pay_treasury' ? (
                    <button type="button" onClick={() => payNow(d)} disabled={busyId === d.due_id}>
                      {busyId === d.due_id ? 'Paying…' : `Pay now (${num(d.remaining)})`}
                    </button>
                  ) : (
                    <span className="sub-text">Settle by delivering {d.resource} via Shipments</span>
                  )}
                </li>
              ))}
            </ul>
          )}

          <h3 style={{ marginTop: '1.5rem' }}>You're owed</h3>
          {owed.length === 0 ? (
            <p className="sub-text">No one owes you right now.</p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {owed.map((d) => (
                <li key={d.due_id} style={{ padding: '0.5rem 0', borderBottom: '1px solid #333', display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <span style={{ flex: '1 1 320px' }}>
                    <strong>{d.counterparty}</strong> owes you {value(d)} <span className="sub-text">({when(d)})</span>
                    {' — '}contract #{d.contract_id}{d.contract_title ? ` “${d.contract_title}”` : ''}
                  </span>
                  {d.status === 'overdue' && <span style={{ color: '#c0392b', fontWeight: 700 }}>OVERDUE</span>}
                  <button type="button" onClick={() => forgive(d)} disabled={busyId === d.due_id}>
                    {busyId === d.due_id ? 'Working…' : 'Forgive'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
