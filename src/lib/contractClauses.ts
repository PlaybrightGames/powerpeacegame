/**
 * contractClauses.ts — PURE mapping from a proposal form to the clause JSON that `contract_propose`
 * expects. Kept out of the component so it's unit-testable and can't drift: the clause keys here must
 * match the RPC's jsonb_to_recordset columns (family, kind, from_nation, to_nation, subject_kind,
 * subject_id, resource, amount, percent, schedule, due_interval, params).
 *
 * The templates (give — shown as "Sell or gift" — / loan / trade_link / build_rights) are just clause
 * bundles; every deal is one contract. The stored keys are unchanged; only the labels read differently.
 * Payment direction: for a GIVE or TRADE-LINK the recipient pays the proposer; for a LOAN the borrower
 * (counterparty) pays the lender (proposer). Nothing here is auto-executed — obligations become tracked
 * dues the accountant handles.
 *
 * A loan is paid by flat rent or not at all. The 'output_split' option was dropped from this form on
 * 2026-12-12 for SIMPLICITY, not because it was broken. An earlier note here said it was never
 * billed; that was wrong. `process_output_splits` is live, `process_contracts` calls it every
 * interval, and it prices the cut from `loan_output_estimate` and raises a `pay_resource` due that it
 * can auto-pay. The SQL is untouched, so restoring the option is a UI change only — the clause
 * builder and `describeClause` need their `output_split` branches back. See DEFERRED_TODO.md row 1.
 */
export type Template = 'give' | 'loan' | 'trade_link' | 'build_rights';
export type PaySchedule = 'upfront' | 'per_interval' | 'by_interval' | 'open';
export type LoanPay = 'none' | 'flat_rent';
export type WorkerMode = 'owner_stays' | 'borrower_staffs';

export interface Clause {
  family: 'grant' | 'obligation' | 'condition';
  kind: string;
  from_nation?: string;
  to_nation?: string;
  subject_kind?: 'facility' | 'unit';
  subject_id?: number;
  resource?: string;
  amount?: number;
  percent?: number;
  schedule?: PaySchedule;
  due_interval?: number;
  params?: Record<string, unknown>;
}

export interface ProposeForm {
  template: Template;
  counter: string;
  title: string;
  // give: the piece; loan: the facility (subjectKind forced to 'facility')
  subjectKind: 'facility' | 'unit';
  subjectId: number | null;
  // loan
  durationIntervals: number | null;
  workerMode: WorkerMode;
  loanPay: LoanPay;
  // flat payment (give/trade-link: whether to attach one; loan flat_rent: always)
  hasPayment: boolean;
  payAsResource: boolean;
  payResource: string;
  payAmount: number | null;
  paySchedule: PaySchedule;
  payDueInterval: number | null;
  // build_rights: whose land, and optionally which single cell of it
  landPlanetId: string;
  landQ: number | null;
  landR: number | null;
}

export function defaultForm(): ProposeForm {
  return {
    template: 'give',
    counter: '',
    landPlanetId: '',
    landQ: null,
    landR: null,
    title: '',
    subjectKind: 'facility',
    subjectId: null,
    durationIntervals: 5,
    workerMode: 'owner_stays',
    loanPay: 'flat_rent',
    hasPayment: false,
    payAsResource: false,
    payResource: 'Steel',
    payAmount: null,
    paySchedule: 'upfront',
    payDueInterval: null,
  };
}

/** Build a flat payment obligation (payer → payee). Returns null if no positive amount. */
function paymentClause(payer: string, payee: string, f: ProposeForm): Clause | null {
  if (f.payAmount == null || f.payAmount <= 0) return null;
  const c: Clause = {
    family: 'obligation',
    kind: f.payAsResource ? 'pay_resource' : 'pay_treasury',
    from_nation: payer,
    to_nation: payee,
    amount: f.payAmount,
    schedule: f.paySchedule,
  };
  if (f.payAsResource) c.resource = f.payResource;
  if (f.paySchedule === 'by_interval' && f.payDueInterval != null) c.due_interval = f.payDueInterval;
  return c;
}

/** Validate a form; return a human error string, or null if it's ready to submit. */
export function validateForm(f: ProposeForm): string | null {
  if (!f.counter) return 'Choose a counterparty nation.';
  if ((f.template === 'give' || f.template === 'loan') && f.subjectId == null) {
    return f.template === 'loan' ? 'Choose a facility to loan.' : 'Choose a piece to sell or gift.';
  }
  if (f.template === 'loan') {
    if (f.durationIntervals == null || f.durationIntervals <= 0) return 'Set a loan duration (intervals).';
    if (f.loanPay === 'flat_rent' && (f.payAmount == null || f.payAmount <= 0)) return 'Set the rent amount.';
  }
  if (f.template === 'build_rights') {
    if (!f.landPlanetId) return 'Choose which planet the build rights cover.';
    // A cell is optional (the whole of your land on that planet), but half a cell is a mistake.
    if ((f.landQ == null) !== (f.landR == null)) return 'Give both cell coordinates, or neither.';
  }
  if ((f.template === 'give' || f.template === 'trade_link' || f.template === 'build_rights')
      && f.hasPayment && (f.payAmount == null || f.payAmount <= 0)) {
    return 'Set the payment amount (or turn payment off).';
  }
  return null;
}

/** A clause row as loaded from the DB (contract_clauses), for read-side rendering. */
export interface ClauseRow {
  family: string;
  kind: string;
  from_nation?: string | null;
  to_nation?: string | null;
  subject_kind?: string | null;
  subject_id?: number | null;
  /** The subject's type at propose time, e.g. 'Oil Refinery'. Stamped server-side by
   *  contract_propose (20261213100000) so the clause still reads correctly after the piece is
   *  destroyed — pieces are hard-deleted, so there is nothing to look up later. */
  subject_type?: string | null;
  /** The subject's PLAYER-FACING number at propose time (type_id), e.g. the 3 in "Truck #3".
   *  Stamped server-side by contract_propose (20261213160000). NOT subject_id, which is the
   *  database's global_id and appears nowhere else in the UI. */
  subject_type_id?: number | null;
  resource?: string | null;
  amount?: number | null;
  percent?: number | null;
  schedule?: string | null;
  due_interval?: number | null;
  params?: Record<string, unknown> | null;
}

/**
 * Names the piece a clause is about, using the number the player knows it by: its type and that's
 * number when both were recorded, else the clause's own subject_kind, else the caller's fallback
 * (a facility_use clause is always about a facility, whether or not the row bothered to say so). Older clauses (before 20261213100000) have no subject_type, and neither does one
 * whose id matched no piece, so both still have to read sensibly.
 */
function subject(c: ClauseRow, fallback = 'piece'): string {
  const what = c.subject_type ?? c.subject_kind ?? fallback;
  // type_id is the number every other table in the game shows. Falling back to subject_id
  // (global_id) only happens for a clause written before 20261213160000 whose piece has since been
  // destroyed, so the number cannot be recovered — a wrong number beats no number there.
  const number = c.subject_type_id ?? c.subject_id;
  return `${what} #${number}`;
}

/** Human-readable one-line summary of a clause, for the proposals strip / contract views. Pure. */
export function describeClause(c: ClauseRow): string {
  const p = (c.params ?? {}) as Record<string, unknown>;
  const when = c.schedule === 'by_interval' && c.due_interval != null ? `by interval ${c.due_interval}`
    : c.schedule === 'open' ? 'anytime'
    : c.schedule ?? '';
  switch (`${c.family}:${c.kind}`) {
    // "Give" is wrong whenever the contract also carries a payment, which this template has always
    // allowed — the clause itself is the handover, with or without money. "Transfer" covers both.
    case 'grant:ownership_transfer': return `Transfer ${subject(c)} to ${c.to_nation}`;
    case 'grant:facility_use': return `Loan ${subject(c, 'facility')} to ${c.to_nation}`;
    case 'grant:trade_link': return `Open a trade link with ${c.to_nation}`;
    case 'grant:build_rights': {
      const where = p.q != null && p.r != null ? `cell ${p.q},${p.r} of ${p.planet_id}` : `${c.from_nation}'s land on ${p.planet_id}`;
      return `${c.to_nation} may build once on ${where}`;
    }
    case 'obligation:pay_treasury': return `${c.from_nation} pays ${c.to_nation} ${c.amount} treasury${when ? ` (${when})` : ''}`;
    case 'obligation:pay_resource': return `${c.from_nation} pays ${c.to_nation} ${c.amount} ${c.resource}${when ? ` (${when})` : ''}`;
    case 'condition:duration': return `Duration: ${p.intervals} intervals`;
    case 'condition:workers': return `Workers: ${p.mode === 'borrower_staffs' ? 'borrower staffs it' : "owner's workers stay"}`;
    default: return `${c.family}: ${c.kind}`;
  }
}

/** Map a valid form to the contract_propose clause array. */
export function buildClauses(f: ProposeForm, myNation: string): Clause[] {
  const out: Clause[] = [];

  if (f.template === 'give') {
    out.push({ family: 'grant', kind: 'ownership_transfer', from_nation: myNation, to_nation: f.counter, subject_kind: f.subjectKind, subject_id: f.subjectId ?? undefined });
    if (f.hasPayment) { const p = paymentClause(f.counter, myNation, f); if (p) out.push(p); }
  } else if (f.template === 'loan') {
    out.push({ family: 'grant', kind: 'facility_use', from_nation: myNation, to_nation: f.counter, subject_kind: 'facility', subject_id: f.subjectId ?? undefined });
    if (f.durationIntervals != null) out.push({ family: 'condition', kind: 'duration', params: { intervals: f.durationIntervals } });
    if (f.workerMode === 'borrower_staffs') out.push({ family: 'condition', kind: 'workers', params: { mode: 'borrower_staffs' } });
    if (f.loanPay === 'flat_rent') {
      const p = paymentClause(f.counter, myNation, f); if (p) out.push(p);
    }
  } else if (f.template === 'trade_link') {
    out.push({ family: 'grant', kind: 'trade_link', from_nation: myNation, to_nation: f.counter });
    if (f.hasPayment) { const p = paymentClause(f.counter, myNation, f); if (p) out.push(p); }
  } else if (f.template === 'build_rights') {
    // Granted BY the landowner (whoever proposes) TO the builder. One build, then the contract is
    // fulfilled -- `spend_build_right` stamps the clause and closes it, so there is no duration here.
    // Omitting q/r covers the grantor's land anywhere on that planet; giving them narrows it to the
    // one cell. The server reads these from `params`, so the names must stay as they are.
    out.push({
      family: 'grant', kind: 'build_rights', from_nation: myNation, to_nation: f.counter,
      params: {
        planet_id: f.landPlanetId,
        ...(f.landQ != null && f.landR != null ? { q: f.landQ, r: f.landR } : {}),
      },
    });
    if (f.hasPayment) { const p = paymentClause(f.counter, myNation, f); if (p) out.push(p); }
  }

  return out;
}
