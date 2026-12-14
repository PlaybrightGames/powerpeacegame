import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import '../../styles/economyStyles.css';

/**
 * ContractsAccountant — the Payments view of ContractsPanel: "You owe / You're owed".
 *
 * Reads open dues through the my_dues() RPC, which folds both sides of every contract into one list
 * and marks each row debtor/creditor. (The contract tables themselves ARE RLS-scoped and the provider
 * reads them directly — see ContractsPanel — but that gives four tables to join, not one list.)
 *
 * Why the figures at the top are COUNTS and not totals: a due is treasury OR a resource, so 25
 * treasury and 40 copper cannot be added together. A single total would be a number that means
 * nothing. The tiles count payments and surface how many are late; each row carries its own unit.
 *
 * Three actions, because a due is settled three different ways:
 *   pay_treasury   contract_pay, right here — the only kind payable from a table.
 *   pay_resource   a physical delivery, so the button goes to the board, where a shipment can settle
 *                  a contract (deliver_for_contract). Copper cannot be wired out of a spreadsheet.
 *   waived         contract_waive_due — the creditor gives the claim up. Deliberately the quietest
 *                  control here: it destroys a claim for good and must not look like the obvious
 *                  thing to press.
 *
 * Nothing is ever paid automatically. Declaring breach is NOT on this page: it belongs to a whole
 * contract rather than one payment, so it stays on that contract's card in Active.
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

/** Spine colour per state. Always paired with a word — colour alone fails WCAG 1.4.1. */
const SPINE = { overdue: '#a33a2d', pending: '#8a6d1f' } as const;
const IDLE_SPINE = '#2d3340';

const ROW: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: '0.65rem',
  padding: '0.6rem 0.15rem', borderBottom: '1px solid #242424', flexWrap: 'wrap',
};
const TILE: React.CSSProperties = {
  background: '#202020', borderRadius: 4, padding: '0.6rem 0.75rem', flex: '1 1 160px',
};
const SECTION_HEAD: React.CSSProperties = {
  fontSize: '0.8rem', fontWeight: 'normal', margin: '0 0 0.1rem',
  paddingBottom: '0.3rem', borderBottom: '1px solid #2d2d2d',
};
const BTN: React.CSSProperties = {
  background: 'none', border: '1px solid #3a3a3a', color: '#c5c5c5',
  borderRadius: 4, padding: '0.3rem 0.65rem', fontSize: '0.8rem', cursor: 'pointer',
};
const BTN_PRIMARY: React.CSSProperties = { ...BTN, background: '#3b7dd8', borderColor: '#3b7dd8', color: '#fff' };
const BTN_QUIET: React.CSSProperties = { ...BTN, color: '#9a9a9a' };

interface Props {
  /** Set by the Pay button on a contract card: scroll to that contract's dues and mark them, so
   *  arriving here from one contract does not mean hunting through everyone else's. */
  focusContractId?: number | null;
}

export default function ContractsAccountant({ focusContractId = null }: Props = {}) {
  const { nationId } = useGameData();
  const navigate = useNavigate();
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
  const lateIn = (rows: Due[]) => rows.filter((d) => d.status === 'overdue').length;

  const value = (d: Due) => (d.kind === 'pay_resource' ? `${num(d.remaining)} ${d.resource}` : `${num(d.remaining)} treasury`);
  const when = (d: Due) =>
    d.due_interval == null
      ? 'payable anytime'
      : d.status === 'overdue'
        ? `was due interval ${d.due_interval}`
        : `due interval ${d.due_interval}`;
  const plural = (n: number) => `${n} payment${n === 1 ? '' : 's'}`;

  const focusRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    focusRef.current?.scrollIntoView({ block: 'center' });
  }, [focusContractId, dues]);

  const tile = (label: string, rows: Due[], spine: string) => (
    <div style={{ ...TILE, borderLeft: `3px solid ${rows.length ? spine : IDLE_SPINE}` }}>
      <div className="sub-text" style={{ fontSize: '0.7rem' }}>{label}</div>
      <div style={{ fontSize: '1.15rem', marginTop: 1 }}>{plural(rows.length)}</div>
      {lateIn(rows) > 0 ? (
        <div style={{ fontSize: '0.7rem', marginTop: 2, color: '#e7a07a' }}>{lateIn(rows)} overdue</div>
      ) : (
        <div className="sub-text" style={{ fontSize: '0.7rem', marginTop: 2 }}>none overdue</div>
      )}
    </div>
  );

  /** One row, either side of the ledger. The action differs; the shape does not. */
  const row = (d: Due, side: 'owe' | 'owed') => {
    const focused = focusContractId != null && d.contract_id === focusContractId;
    return (
    <li
      key={d.due_id}
      ref={focused ? focusRef : undefined}
      style={{
        ...ROW,
        background: focused ? '#1b2232' : d.status === 'overdue' ? '#1d1a19' : undefined,
        // An outline, not just a tint: the tint alone would be another colour-only signal, and it
        // would clash with the overdue tint on a row that is both.
        outline: focused ? '1px solid #3b7dd8' : undefined,
      }}
    >
      <span aria-hidden="true" style={{ width: 3, alignSelf: 'stretch', minHeight: 32, background: SPINE[d.status], flex: 'none' }} />
      <span style={{ flex: '1 1 250px', minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: '0.85rem' }}>
          {value(d)} <span className="sub-text">{side === 'owe' ? 'to' : 'from'} {d.counterparty}</span>
        </span>
        <span className="sub-text" style={{ display: 'block', fontSize: '0.75rem', marginTop: 1 }}>
          {d.contract_title || `Contract #${d.contract_id}`} · #{d.contract_id} · {when(d)}
        </span>
      </span>
      <span style={{ flex: 'none', fontSize: '0.75rem', color: d.status === 'overdue' ? '#e7a07a' : '#c9a227' }}>
        {d.status === 'overdue' ? 'overdue' : 'due now'}
      </span>
      {d.contract_breached && <span style={{ flex: 'none', fontSize: '0.75rem', color: '#e7a07a' }}>in breach</span>}
      {side === 'owe' ? (
        d.kind === 'pay_treasury' ? (
          <button
            type="button"
            style={BTN_PRIMARY}
            onClick={() => payNow(d)}
            disabled={busyId === d.due_id}
            aria-label={`Pay ${num(d.remaining)} treasury to ${d.counterparty} for contract ${d.contract_id}`}
          >
            {busyId === d.due_id ? 'Paying…' : `Pay ${num(d.remaining)}`}
          </button>
        ) : (
          <button
            type="button"
            style={BTN}
            onClick={() => navigate('/board')}
            aria-label={`Go to the board to deliver ${d.resource} for contract ${d.contract_id}`}
          >
            Deliver on board
          </button>
        )
      ) : (
        <button
          type="button"
          style={BTN_QUIET}
          onClick={() => forgive(d)}
          disabled={busyId === d.due_id}
          aria-label={`Forgive ${value(d)} owed by ${d.counterparty} for contract ${d.contract_id}`}
        >
          {busyId === d.due_id ? 'Working…' : 'Forgive'}
        </button>
      )}
    </li>
    );
  };

  return (
    <section aria-labelledby="accountant-heading" style={{ padding: '1rem', maxWidth: 760 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem' }}>
        <h2 id="accountant-heading" style={{ margin: 0 }}>Payments</h2>
        <button type="button" style={BTN} onClick={load} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      <p className="sub-text">Every payment still open, across all your contracts. Nothing is paid automatically.</p>

      {error && <p role="alert" style={{ color: '#e07a6c' }}>{error}</p>}

      {loading ? (
        <p>Loading dues…</p>
      ) : (
        <>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', margin: '0.9rem 0 1.1rem' }}>
            {tile('You owe', owe, SPINE.overdue)}
            {tile("You're owed", owed, SPINE.pending)}
          </div>

          <h3 style={SECTION_HEAD} className="sub-text">You owe</h3>
          {owe.length === 0 ? (
            <p className="sub-text">Nothing owed — you're all settled.</p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>{owe.map((d) => row(d, 'owe'))}</ul>
          )}

          <h3 style={{ ...SECTION_HEAD, margin: '1.4rem 0 0.1rem' }} className="sub-text">You're owed</h3>
          {owed.length === 0 ? (
            <p className="sub-text">No one owes you right now.</p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>{owed.map((d) => row(d, 'owed'))}</ul>
          )}

          {lateIn(owed) > 0 && (
            <p className="sub-text" style={{ fontSize: '0.75rem', marginTop: '0.9rem' }}>
              Someone is behind on a payment to you. Breach is declared from that contract's card in Active.
            </p>
          )}
        </>
      )}
    </section>
  );
}
