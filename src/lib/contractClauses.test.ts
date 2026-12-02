import { describe, it, expect } from 'vitest';
import { buildClauses, validateForm, defaultForm, describeClause, type ProposeForm } from './contractClauses';

const base = (over: Partial<ProposeForm> = {}): ProposeForm => ({ ...defaultForm(), counter: 'B', ...over });

describe('validateForm', () => {
  it('requires a counterparty', () => {
    expect(validateForm(base({ counter: '' }))).toMatch(/counterparty/i);
  });
  it('give requires a subject piece', () => {
    expect(validateForm(base({ template: 'give', subjectId: null }))).toMatch(/piece to give/i);
    expect(validateForm(base({ template: 'give', subjectId: 9001 }))).toBeNull();
  });
  it('loan requires facility, duration, and rent when flat', () => {
    expect(validateForm(base({ template: 'loan', subjectId: null }))).toMatch(/facility to loan/i);
    expect(validateForm(base({ template: 'loan', subjectId: 9001, durationIntervals: 0 }))).toMatch(/duration/i);
    expect(validateForm(base({ template: 'loan', subjectId: 9001, durationIntervals: 3, loanPay: 'flat_rent', payAmount: null }))).toMatch(/rent/i);
    expect(validateForm(base({ template: 'loan', subjectId: 9001, durationIntervals: 3, loanPay: 'flat_rent', payAmount: 20 }))).toBeNull();
  });
  it('output split needs a valid percent and a receiver when auto', () => {
    expect(validateForm(base({ template: 'loan', subjectId: 9001, durationIntervals: 3, loanPay: 'output_split', splitPercent: 0 }))).toMatch(/percent/i);
    expect(validateForm(base({ template: 'loan', subjectId: 9001, durationIntervals: 3, loanPay: 'output_split', splitPercent: 20, splitAuto: true, splitToFacility: null }))).toMatch(/receive/i);
    expect(validateForm(base({ template: 'loan', subjectId: 9001, durationIntervals: 3, loanPay: 'output_split', splitPercent: 20, splitAuto: true, splitToFacility: 9002 }))).toBeNull();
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

  it('loan output_split with auto-pay carries percent + params', () => {
    const c = buildClauses(base({ template: 'loan', subjectId: 9001, durationIntervals: 4, loanPay: 'output_split', splitPercent: 25, splitAuto: true, splitToFacility: 9002 }), 'A');
    const split = c.find((x) => x.kind === 'output_split')!;
    expect(split).toMatchObject({ family: 'obligation', from_nation: 'B', to_nation: 'A', subject_kind: 'facility', subject_id: 9001, percent: 25 });
    expect(split.params).toEqual({ auto: true, to_facility: 9002 });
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
    expect(describeClause({ family: 'grant', kind: 'ownership_transfer', to_nation: 'B', subject_kind: 'unit', subject_id: 8001 })).toBe('Give unit #8001 to B');
    expect(describeClause({ family: 'obligation', kind: 'pay_treasury', from_nation: 'B', to_nation: 'A', amount: 100, schedule: 'upfront' })).toBe('B pays A 100 treasury (upfront)');
    expect(describeClause({ family: 'obligation', kind: 'pay_resource', from_nation: 'B', to_nation: 'A', amount: 5, resource: 'Coal', schedule: 'open' })).toBe('B pays A 5 Coal (anytime)');
    expect(describeClause({ family: 'obligation', kind: 'output_split', from_nation: 'B', to_nation: 'A', percent: 20, subject_id: 9001, params: { auto: true } })).toBe('B gives A 20% of facility #9001 output (auto)');
    expect(describeClause({ family: 'condition', kind: 'duration', params: { intervals: 3 } })).toBe('Duration: 3 intervals');
    expect(describeClause({ family: 'condition', kind: 'workers', params: { mode: 'borrower_staffs' } })).toBe('Workers: borrower staffs it');
  });
});
