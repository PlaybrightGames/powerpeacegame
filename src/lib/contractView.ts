/**
 * contractView.ts — PURE read-side logic for the Contracts panel. Kept out of the components so the
 * grouping, the payment timeline and the breach record are unit-testable and cannot drift.
 *
 * The model, in one paragraph: a contract is a bundle of clauses between two nations. An obligation
 * clause on a `per_interval` schedule raises one `contract_dues` row per interval. A due starts
 * `pending`, tips to `overdue` the first interval after it was owed (no grace window), and is settled
 * by paying, or forgiven by the creditor (`waived`). A late payment does NOT end the deal: breach is
 * declared by the creditor, and repossession is a further, separate choice. See migration
 * 20261212160000_contract_breach_is_declared.sql.
 */
import type { Contract, ContractDue } from '../types';

/** The slice of a clause this module reads. Kept local so the read-side logic stays dependency-free. */
export interface ClauseLike {
  family: string;
  kind: string;
  amount?: number | null;
  resource?: string | null;
  schedule?: string | null;
}

export type DueState = 'paid' | 'waived' | 'overdue' | 'due' | 'future';

export interface TimelineCell {
  interval: number;
  state: DueState;
}

/** The four buckets the panel's sub-tabs render. A contract appears in exactly one. */
export interface ContractBuckets {
  proposalsIn: Contract[];
  proposalsOut: Contract[];
  active: Contract[];
  history: Contract[];
}

// 'withdrawn' is a proposal the proposer retracted; 'ended' is a running contract both nations
// agreed to close. Distinct on purpose — History must not conflate a retracted offer with a deal
// that ran and was closed by agreement. See 20261213120000.
const HISTORY_STATUSES = new Set(['fulfilled', 'expired', 'breached', 'withdrawn', 'ended', 'declined']);

/**
 * Split a nation's contracts into the panel's four buckets. `proposed` splits by direction so the
 * inbox only ever shows deals awaiting YOUR answer; anything terminal becomes history.
 */
export function bucketContracts(contracts: Contract[], nationId: string | null): ContractBuckets {
  const out: ContractBuckets = { proposalsIn: [], proposalsOut: [], active: [], history: [] };
  if (!nationId) return out;
  for (const c of contracts) {
    if (c.proposer_nation !== nationId && c.counter_nation !== nationId) continue;
    if (c.status === 'proposed') {
      (c.counter_nation === nationId ? out.proposalsIn : out.proposalsOut).push(c);
    } else if (c.status === 'active') {
      out.active.push(c);
    } else if (HISTORY_STATUSES.has(c.status)) {
      out.history.push(c);
    }
  }
  return out;
}

/** The other party to a contract, from your side. */
/**
 * The recurring obligation in one phrase, for a collapsed contract row: "40 copper / interval".
 * Only `per_interval` clauses are recurring; a one-off is reported as a single amount, and a contract
 * with no obligation at all (a pure gift) gets null so the caller can omit the phrase entirely.
 */
export function rateSummary(clauses: ClauseLike[]): string | null {
  const pays = clauses.filter((c) => c.family === 'obligation' && c.amount != null);
  if (pays.length === 0) return null;
  const recurring = pays.find((c) => c.schedule === 'per_interval') ?? pays[0];
  const unit = recurring.kind === 'pay_resource' ? (recurring.resource ?? 'resource') : 'treasury';
  const per = recurring.schedule === 'per_interval' ? ' / interval' : '';
  return `${recurring.amount} ${unit}${per}`;
}

/**
 * Is this contract simply FINISHED — everything handed over, everything paid, nothing recurring?
 *
 * Mirrors public.contract_can_close_as_fulfilled (20261213140000); the server re-checks, so this
 * only decides whether to offer the button. Each condition rules out a way the contract could still
 * matter to someone:
 *   - an open due            -> a nation is still owed
 *   - a per_interval clause  -> more will be billed; between intervals EVERY rent deal looks settled,
 *                               so without this either side could close one the moment it paid
 *   - a facility_use grant   -> something is on loan and has to go back
 *   - an end_interval        -> a term both nations agreed to is still running
 * When none apply, closing takes nothing from either nation, which is why it needs no agreement.
 */
export function canCloseAsFulfilled(
  c: Contract,
  clauses: ClauseLike[],
  dues: ContractDue[],
): boolean {
  if (c.status !== 'active' || c.end_interval != null) return false;
  const open = dues.some(
    (d) => d.contract_id === c.id && (d.status === 'pending' || d.status === 'overdue'),
  );
  if (open) return false;
  return !clauses.some((cl) => cl.schedule === 'per_interval' || cl.kind === 'facility_use');
}

export function counterparty(c: Contract, nationId: string | null): string {
  return c.proposer_nation === nationId ? c.counter_nation : c.proposer_nation;
}

/**
 * One cell per interval of the contract's term, each carrying how that interval's payment went.
 * Intervals with no due at all read as 'future' when ahead of now and 'paid' when behind — a term
 * interval that never raised a due is nothing owed, not something missed.
 *
 * The whole term is returned, however long: a player who agrees a 200-interval loan wants to see all
 * 200. The strip wraps rather than truncating, so the view never silently hides a missed payment.
 */
export function paymentTimeline(
  dues: ContractDue[],
  startInterval: number | null,
  endInterval: number | null,
  nowInterval: number,
): TimelineCell[] {
  if (startInterval == null) return [];
  const last = endInterval ?? Math.max(nowInterval, startInterval);
  const count = Math.max(0, last - startInterval) + 1;
  const first = startInterval;

  const byInterval = new Map<number, ContractDue>();
  for (const d of dues) {
    if (d.due_interval == null) continue;
    const seen = byInterval.get(d.due_interval);
    // An unsettled due wins the cell: it is the one the player must act on.
    if (!seen || (seen.status === 'paid' || seen.status === 'waived')) byInterval.set(d.due_interval, d);
  }

  const cells: TimelineCell[] = [];
  for (let i = 0; i < count; i += 1) {
    const interval = first + i;
    const due = byInterval.get(interval);
    if (!due) {
      cells.push({ interval, state: interval > nowInterval ? 'future' : 'paid' });
      continue;
    }
    if (due.status === 'paid') cells.push({ interval, state: 'paid' });
    else if (due.status === 'waived') cells.push({ interval, state: 'waived' });
    else if (due.status === 'overdue') cells.push({ interval, state: 'overdue' });
    else cells.push({ interval, state: interval > nowInterval ? 'future' : 'due' });
  }
  return cells;
}

/**
 * Does this contract bill by the interval? Only then is "Payments by interval" — a coloured cell per
 * interval — meaningful. An upfront, by-a-set-interval or anytime payment is ONE payment, and a strip
 * of every interval in the term, most of them painted "paid" because nothing was owed in them, only
 * confused players (founder, 2026-12-17). Those contracts list their payments instead
 * ({@link oneTimePayments}).
 */
export function hasRecurringPayments(clauses: ClauseLike[]): boolean {
  return clauses.some((c) => c.family === 'obligation' && c.schedule === 'per_interval');
}

/** One payment of a contract without a recurring schedule, in words. */
export interface OneTimePayment {
  id: number;
  /** "B pays you 10 treasury" / "You pay A 20 Steel". */
  text: string;
  state: DueState;
  /** "Paid", "Overdue", "Due by interval 16", … — the state in words, never colour alone. */
  status: string;
}

/** The contract's payments as a list, oldest first: who pays whom what, and where each stands. */
export function oneTimePayments(dues: ContractDue[], nationId: string | null | undefined, nowInterval: number): OneTimePayment[] {
  return [...dues]
    .sort((a, b) => (a.due_interval ?? Infinity) - (b.due_interval ?? Infinity) || a.id - b.id)
    .map((d) => {
      const what = `${d.amount ?? '?'} ${d.kind === 'pay_resource' ? (d.resource ?? 'resource') : 'treasury'}`;
      const text = d.debtor_nation === nationId
        ? `You pay ${d.creditor_nation} ${what}`
        : d.creditor_nation === nationId
          ? `${d.debtor_nation} pays you ${what}`
          : `${d.debtor_nation} pays ${d.creditor_nation} ${what}`;
      if (d.status === 'paid') return { id: d.id, text, state: 'paid', status: 'Paid' };
      if (d.status === 'waived') return { id: d.id, text, state: 'waived', status: 'Forgiven' };
      if (d.status === 'overdue') return { id: d.id, text, state: 'overdue', status: 'Overdue' };
      if (d.due_interval == null) return { id: d.id, text, state: 'due', status: 'Due anytime' };
      if (d.due_interval > nowInterval) return { id: d.id, text, state: 'future', status: `Due by interval ${d.due_interval}` };
      return { id: d.id, text, state: 'due', status: 'Due now' };
    });
}

/** How far through its term a contract is, 0–1. Open-ended contracts report 0. */
export function termProgress(c: Contract, nowInterval: number): number {
  if (c.start_interval == null || c.end_interval == null) return 0;
  const span = c.end_interval - c.start_interval;
  if (span <= 0) return 1;
  const done = nowInterval - c.start_interval;
  return Math.min(1, Math.max(0, done / span));
}

/** Intervals left on the term, or null when open-ended. Never negative. */
export function intervalsLeft(c: Contract, nowInterval: number): number | null {
  if (c.end_interval == null) return null;
  return Math.max(0, c.end_interval - nowInterval);
}

export interface BreachRecord {
  /** Contracts where the other nation was named as the defaulter. */
  theyBroke: Contract[];
  /** Contracts where YOU were named as the defaulter. */
  youBroke: Contract[];
}

/**
 * Who has broken deals with you, and which you have broken. Reads `breached_by`, which records the
 * nation the creditor named when declaring — so this is the standing record a nation can point at.
 */
export function breachRecord(contracts: Contract[], nationId: string | null): BreachRecord {
  const rec: BreachRecord = { theyBroke: [], youBroke: [] };
  if (!nationId) return rec;
  for (const c of contracts) {
    if (!c.breached_by) continue;
    if (c.proposer_nation !== nationId && c.counter_nation !== nationId) continue;
    if (c.breached_by === nationId) rec.youBroke.push(c);
    else rec.theyBroke.push(c);
  }
  return rec;
}

/**
 * Open TREASURY dues on a contract that you owe — the ones a "Pay" button can actually settle.
 * Resource dues are excluded on purpose: contract_pay refuses them, because a resource obligation
 * settles by delivering the resource on the board, not by pressing a button.
 */
export function treasuryOwedByMe(dues: ContractDue[], contractId: number, nationId: string | null): ContractDue[] {
  if (!nationId) return [];
  return dues.filter(
    (d) => d.contract_id === contractId
      && d.debtor_nation === nationId
      && d.kind === 'pay_treasury'
      && (d.status === 'pending' || d.status === 'overdue'),
  );
}

/** Open dues on a contract that YOU are owed, i.e. the ones that unlock declaring a breach. */
export function overdueToMe(dues: ContractDue[], contractId: number, nationId: string | null): ContractDue[] {
  if (!nationId) return [];
  return dues.filter(
    (d) => d.contract_id === contractId && d.status === 'overdue' && d.creditor_nation === nationId,
  );
}
