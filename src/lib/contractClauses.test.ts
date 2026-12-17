import { describe, it, expect } from 'vitest';
import { buildClauses, validateForm, defaultForm, describeClause, type ProposeForm } from './contractClauses';

const base = (over: Partial<ProposeForm> = {}): ProposeForm => ({ ...defaultForm(), counter: 'B', ...over });

describe('validateForm', () => {
  it('requires a counterparty', () => {
    expect(validateForm(base({ counter: '' }))).toMatch(/counterparty/i);
  });
  it('give requires a subject piece', () => {
    expect(validateForm(base({ template: 'give', subjectId: null }))).toMatch(/piece to sell or gift/i);
    expect(validateForm(base({ template: 'give', subjectId: 9001 }))).toBeNull();
  });
  it('loan requires facility, duration, and rent when flat', () => {
    expect(validateForm(base({ template: 'loan', subjectId: null }))).toMatch(/facility to loan/i);
    expect(validateForm(base({ template: 'loan', subjectId: 9001, durationIntervals: 0 }))).toMatch(/duration/i);
    expect(validateForm(base({ template: 'loan', subjectId: 9001, durationIntervals: 3, loanPay: 'flat_rent', payAmount: null }))).toMatch(/rent/i);
    expect(validateForm(base({ template: 'loan', subjectId: 9001, durationIntervals: 3, loanPay: 'flat_rent', payAmount: 20 }))).toBeNull();
  });
});

describe('buildClauses', () => {
  it('give: grant ownership_transfer (+ optional payment from recipient)', () => {
    const c = buildClauses(base({ template: 'give', subjectKind: 'unit', subjectId: 8001, hasPayment: true, payAmount: 100, paySchedule: 'upfront' }), 'A');
    expect(c[0]).toMatchObject({ family: 'grant', kind: 'ownership_transfer', from_nation: 'A', to_nation: 'B', subject_kind: 'unit', subject_id: 8001 });
    expect(c[1]).toMatchObject({ family: 'obligation', kind: 'pay_treasury', from_nation: 'B', to_nation: 'A', amount: 100, schedule: 'upfront' });
  });

  it('give without payment is grant-only', () => {
    const c = buildClauses(base({ template: 'give', subjectId: 9001, hasPayment: false }), 'A');
    expect(c).toHaveLength(1);
    expect(c[0].kind).toBe('ownership_transfer');
  });

  it('a loan is paid by flat rent or not at all — output splits were removed', () => {
    const kinds = buildClauses(base({ template: 'loan', subjectId: 9001, durationIntervals: 3, loanPay: 'flat_rent', payAmount: 7 }), 'A').map((c) => c.kind);
    expect(kinds).not.toContain('output_split');
    expect(kinds).toContain('pay_treasury');
  });

  it('loan flat rent + borrower_staffs → grant + duration + workers + rent', () => {
    const c = buildClauses(base({ template: 'loan', subjectId: 9001, durationIntervals: 3, workerMode: 'borrower_staffs', loanPay: 'flat_rent', payAsResource: true, payResource: 'Coal', payAmount: 5, paySchedule: 'per_interval' }), 'A');
    expect(c.map((x) => x.kind)).toEqual(['facility_use', 'duration', 'workers', 'pay_resource']);
    expect(c[1].params).toEqual({ intervals: 3 });
    expect(c[2].params).toEqual({ mode: 'borrower_staffs' });
    expect(c[3]).toMatchObject({ from_nation: 'B', to_nation: 'A', resource: 'Coal', amount: 5, schedule: 'per_interval' });
  });

  it('loan owner_stays omits the workers clause', () => {
    const c = buildClauses(base({ template: 'loan', subjectId: 9001, durationIntervals: 2, workerMode: 'owner_stays', loanPay: 'none' }), 'A');
    expect(c.map((x) => x.kind)).toEqual(['facility_use', 'duration']);
  });


  it('trade_link: grant trade_link (+ optional payment)', () => {
    const c = buildClauses(base({ template: 'trade_link', hasPayment: true, payAmount: 50, paySchedule: 'by_interval', payDueInterval: 12 }), 'A');
    expect(c[0]).toMatchObject({ family: 'grant', kind: 'trade_link', from_nation: 'A', to_nation: 'B' });
    expect(c[1]).toMatchObject({ kind: 'pay_treasury', from_nation: 'B', to_nation: 'A', amount: 50, schedule: 'by_interval', due_interval: 12 });
  });
});

describe('describeClause', () => {
  it('summarizes grants, obligations, and conditions in plain language', () => {
    expect(describeClause({ family: 'grant', kind: 'facility_use', to_nation: 'B', subject_id: 9001 })).toBe('Loan facility #9001 to B');
    expect(describeClause({ family: 'grant', kind: 'ownership_transfer', to_nation: 'B', subject_kind: 'unit', subject_id: 8001 })).toBe('Transfer unit #8001 to B');
    expect(describeClause({ family: 'obligation', kind: 'pay_treasury', from_nation: 'B', to_nation: 'A', amount: 100, schedule: 'upfront' })).toBe('B pays A 100 treasury (upfront)');
    expect(describeClause({ family: 'obligation', kind: 'pay_resource', from_nation: 'B', to_nation: 'A', amount: 5, resource: 'Coal', schedule: 'open' })).toBe('B pays A 5 Coal (anytime)');
    expect(describeClause({ family: 'condition', kind: 'duration', params: { intervals: 3 } })).toBe('Duration: 3 intervals');
    expect(describeClause({ family: 'condition', kind: 'workers', params: { mode: 'borrower_staffs' } })).toBe('Workers: borrower staffs it');
  });
});

// A loan clause used to read "Loan facility #12", which tells a player nothing about what they are
// being lent. contract_propose now stamps subject_type from the piece itself (20261213100000).
describe('describeClause names the actual piece', () => {
  it('uses the recorded type when there is one', () => {
    expect(describeClause({ family: 'grant', kind: 'facility_use', to_nation: 'B', subject_kind: 'facility', subject_id: 12, subject_type: 'Oil Refinery' }))
      .toBe('Loan Oil Refinery #12 to B');
  });

  it('falls back to the bare kind for a clause written before the type was recorded', () => {
    expect(describeClause({ family: 'grant', kind: 'facility_use', to_nation: 'B', subject_kind: 'facility', subject_id: 12 }))
      .toBe('Loan facility #12 to B');
  });

  it('still reads sensibly when neither is known', () => {
    expect(describeClause({ family: 'grant', kind: 'ownership_transfer', to_nation: 'B', subject_id: 4 }))
      .toBe('Transfer piece #4 to B');
  });
});

// The founder picked "Truck #3" in the form and the contract came back saying "Truck #14" — the
// form shows type_id, the clause stored global_id. An audit found this was the only place in the
// whole UI showing a global_id to a player.
describe('describeClause uses the number players actually see', () => {
  it('prefers the recorded type_id over the database global_id', () => {
    expect(describeClause({
      family: 'grant', kind: 'ownership_transfer', to_nation: 'B',
      subject_kind: 'unit', subject_id: 14, subject_type: 'Truck', subject_type_id: 3,
    })).toBe('Transfer Truck #3 to B');
  });

  it('falls back to the global id only for a clause written before the number was recorded', () => {
    expect(describeClause({
      family: 'grant', kind: 'ownership_transfer', to_nation: 'B',
      subject_kind: 'unit', subject_id: 14, subject_type: 'Truck',
    })).toBe('Transfer Truck #14 to B');
  });

  it('handles type_id 0 rather than treating it as missing', () => {
    expect(describeClause({
      family: 'grant', kind: 'facility_use', to_nation: 'B',
      subject_id: 99, subject_type: 'Depot', subject_type_id: 0,
    })).toBe('Loan Depot #0 to B');
  });
});


// ── Build rights (founder, 2026-12-14; no planet or cell since 2026-12-17) ────────────────────
// A one-time permission to build on another nation's land. Founder, 2026-12-17: "the planet select
// should not be an option, nor should the cell since they have no knowledge of the numbering of the
// cells." The grant names neither: `has_build_rights` reads a grant with no planet_id as the
// grantor's land anywhere (20261217110000).
describe('build_rights', () => {
  const form = (over: Partial<ProposeForm> = {}): ProposeForm => ({
    ...defaultForm(), template: 'build_rights', counter: 'B', ...over,
  });

  it('regression: grants one build on your land anywhere — no planet, no cell', () => {
    expect(buildClauses(form(), 'A')).toEqual([
      { family: 'grant', kind: 'build_rights', from_nation: 'A', to_nation: 'B', params: {} },
    ]);
  });

  it('needs nothing but the other nation', () => {
    expect(validateForm(form())).toBeNull();
  });

  it('attaches a payment when one is asked for', () => {
    const clauses = buildClauses(form({ hasPayment: true, payAmount: 25 }), 'A');
    expect(clauses).toHaveLength(2);
    expect(clauses[1]).toMatchObject({ family: 'obligation', kind: 'pay_treasury', from_nation: 'B', to_nation: 'A', amount: 25 });
  });

  it('is described without a planet id or a cell — even for an older grant that named them', () => {
    const base = { family: 'grant', kind: 'build_rights', from_nation: 'A', to_nation: 'B' } as const;
    expect(describeClause({ ...base, params: {} } as never)).toBe("B may build once on A's land");
    expect(describeClause({ ...base, params: { planet_id: 'p1', q: 4, r: -2 } } as never)).toBe("B may build once on A's land");
  });
});

// Founder, 2026-12-17: the BUILDER asks, naming its own piece; the right covers only that piece.
describe('build_request', () => {
  const form = (over: Partial<ProposeForm> = {}): ProposeForm => ({
    ...defaultForm(), template: 'build_request', counter: 'B', subjectId: 9002, ...over,
  });

  it('is a grant FROM the landowner TO the builder, naming the facility', () => {
    expect(buildClauses(form(), 'A')).toEqual([
      { family: 'grant', kind: 'build_rights', from_nation: 'B', to_nation: 'A', subject_kind: 'facility', subject_id: 9002, params: {} },
    ]);
  });

  it('has the builder pay, when they offer to', () => {
    const clauses = buildClauses(form({ hasPayment: true, payAmount: 30 }), 'A');
    expect(clauses[1]).toMatchObject({ family: 'obligation', kind: 'pay_treasury', from_nation: 'A', to_nation: 'B', amount: 30 });
  });

  it('needs the facility', () => {
    expect(validateForm(form({ subjectId: null }))).toBe('Choose the facility you want to build.');
    expect(validateForm(form())).toBeNull();
  });

  it('reads as which piece may be built, never a cell', () => {
    expect(describeClause({ family: 'grant', kind: 'build_rights', from_nation: 'B', to_nation: 'A', subject_kind: 'facility', subject_id: 9002, subject_type: 'Oxygen Condenser', subject_type_id: 2 }))
      .toBe("A may build Oxygen Condenser #2 once on B's land");
  });
});
