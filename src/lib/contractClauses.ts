/**
 * contractClauses.ts — PURE mapping from a proposal form to the clause JSON that `contract_propose`
 * expects. Kept out of the component so it's unit-testable and can't drift: the clause keys here must
 * match the RPC's jsonb_to_recordset columns (family, kind, from_nation, to_nation, subject_kind,
 * subject_id, resource, amount, percent, schedule, due_interval, params).
 *
 * The three templates (give / loan / trade-link) are just clause bundles; every deal is one contract.
 * Payment direction: for a GIVE or TRADE-LINK the recipient pays the proposer; for a LOAN the borrower
 * (counterparty) pays the lender (proposer). Nothing here is auto-executed — obligations become tracked
 * dues the accountant handles.
 */
export type Template = 'give' | 'loan' | 'trade_link';
export type PaySchedule = 'upfront' | 'per_interval' | 'by_interval' | 'open';
export type LoanPay = 'none' | 'flat_rent' | 'output_split';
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
  // output split (loan)
  splitPercent: number | null;
  splitAuto: boolean;
  splitToFacility: number | null;
  // flat payment (give/trade-link: whether to attach one; loan flat_rent: always)
  hasPayment: boolean;
  payAsResource: boolean;
  payResource: string;
  payAmount: number | null;
  paySchedule: PaySchedule;
  payDueInterval: number | null;
}

export function defaultForm(): ProposeForm {
  return {
    template: 'give',
    counter: '',
    title: '',
    subjectKind: 'facility',
    subjectId: null,
    durationIntervals: 5,
    workerMode: 'owner_stays',
    loanPay: 'flat_rent',
    splitPercent: 20,
    splitAuto: false,
    splitToFacility: null,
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
    return f.template === 'loan' ? 'Choose a facility to loan.' : 'Choose a piece to give.';
  }
  if (f.template === 'loan') {
    if (f.durationIntervals == null || f.durationIntervals <= 0) return 'Set a loan duration (intervals).';
    if (f.loanPay === 'flat_rent' && (f.payAmount == null || f.payAmount <= 0)) return 'Set the rent amount.';
    if (f.loanPay === 'output_split') {
      if (f.splitPercent == null || f.splitPercent <= 0 || f.splitPercent > 100) return 'Set an output-split percent (1–100).';
      if (f.splitAuto && f.splitToFacility == null) return 'Choose a facility to receive the auto-paid split.';
    }
  }
  if ((f.template === 'give' || f.template === 'trade_link') && f.hasPayment && (f.payAmount == null || f.payAmount <= 0)) {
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
  resource?: string | null;
  amount?: number | null;
  percent?: number | null;
  schedule?: string | null;
  due_interval?: number | null;
  params?: Record<string, unknown> | null;
}

/** Human-readable one-line summary of a clause, for the proposals strip / contract views. Pure. */
export function describeClause(c: ClauseRow): string {
  const p = (c.params ?? {}) as Record<string, unknown>;
  const when = c.schedule === 'by_interval' && c.due_interval != null ? `by interval ${c.due_interval}`
    : c.schedule === 'open' ? 'anytime'
    : c.schedule ?? '';
  switch (`${c.family}:${c.kind}`) {
    case 'grant:ownership_transfer': return `Give ${c.subject_kind ?? 'piece'} #${c.subject_id} to ${c.to_nation}`;
    case 'grant:facility_use': return `Loan facility #${c.subject_id} to ${c.to_nation}`;
    case 'grant:trade_link': return `Open a trade link with ${c.to_nation}`;
    case 'obligation:pay_treasury': return `${c.from_nation} pays ${c.to_nation} ${c.amount} treasury${when ? ` (${when})` : ''}`;
    case 'obligation:pay_resource': return `${c.from_nation} pays ${c.to_nation} ${c.amount} ${c.resource}${when ? ` (${when})` : ''}`;
    case 'obligation:output_split': return `${c.from_nation} gives ${c.to_nation} ${c.percent}% of facility #${c.subject_id} output${p.auto ? ' (auto)' : ''}`;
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
    } else if (f.loanPay === 'output_split' && f.splitPercent != null) {
      const c: Clause = { family: 'obligation', kind: 'output_split', from_nation: f.counter, to_nation: myNation, subject_kind: 'facility', subject_id: f.subjectId ?? undefined, percent: f.splitPercent };
      if (f.splitAuto && f.splitToFacility != null) c.params = { auto: true, to_facility: f.splitToFacility };
      out.push(c);
    }
  } else if (f.template === 'trade_link') {
    out.push({ family: 'grant', kind: 'trade_link', from_nation: myNation, to_nation: f.counter });
    if (f.hasPayment) { const p = paymentClause(f.counter, myNation, f); if (p) out.push(p); }
  }

  return out;
}
