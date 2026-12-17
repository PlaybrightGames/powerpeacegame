import { describe, it, expect } from 'vitest';
import {
  canCloseAsFulfilled,
  treasuryOwedByMe,
  rateSummary,
  bucketContracts, counterparty, paymentTimeline, termProgress, intervalsLeft,
  breachRecord, overdueToMe, hasRecurringPayments, oneTimePayments,
} from './contractView';
import type { Contract, ContractDue } from '../types';

const contract = (over: Partial<Contract> = {}): Contract => ({
  id: 1, proposer_nation: 'A', counter_nation: 'B', status: 'active', title: null,
  created_at: '', accepted_at: null, start_interval: 1, end_interval: null,
  breached_at: null, breach_reason: null, breached_by: null, ...over,
});

const due = (over: Partial<ContractDue> = {}): ContractDue => ({
  id: 1, contract_id: 1, clause_id: null, debtor_nation: 'B', creditor_nation: 'A',
  kind: 'pay_treasury', resource: null, amount: 10, percent: null, due_interval: 1,
  status: 'pending', paid_at: null, created_at: '', paid_amount: 0, ...over,
});

describe('bucketContracts', () => {
  it('splits proposals by direction so the inbox only holds deals awaiting your answer', () => {
    const b = bucketContracts([
      contract({ id: 1, status: 'proposed', proposer_nation: 'B', counter_nation: 'A' }),
      contract({ id: 2, status: 'proposed', proposer_nation: 'A', counter_nation: 'B' }),
    ], 'A');
    expect(b.proposalsIn.map((c) => c.id)).toEqual([1]);
    expect(b.proposalsOut.map((c) => c.id)).toEqual([2]);
  });

  it('sends every terminal status to history', () => {
    const rows = ['fulfilled', 'expired', 'breached', 'withdrawn', 'ended', 'declined']
      .map((status, i) => contract({ id: i + 1, status }));
    expect(bucketContracts(rows, 'A').history).toHaveLength(6);
  });

  it('ignores contracts you are not a party to', () => {
    const b = bucketContracts([contract({ proposer_nation: 'C', counter_nation: 'D' })], 'A');
    expect(b.active).toHaveLength(0);
  });

  it('returns empty buckets before sign-in rather than leaking every contract', () => {
    const b = bucketContracts([contract()], null);
    expect(b.active).toHaveLength(0);
  });
});

describe('counterparty', () => {
  it('names the other side from your point of view', () => {
    expect(counterparty(contract(), 'A')).toBe('B');
    expect(counterparty(contract(), 'B')).toBe('A');
  });
});

describe('paymentTimeline', () => {
  it('marks paid, waived, overdue and still-to-come intervals', () => {
    const cells = paymentTimeline([
      due({ id: 1, due_interval: 1, status: 'paid' }),
      due({ id: 2, due_interval: 2, status: 'waived' }),
      due({ id: 3, due_interval: 3, status: 'overdue' }),
      due({ id: 4, due_interval: 4, status: 'pending' }),
      due({ id: 5, due_interval: 5, status: 'pending' }),
    ], 1, 5, 4);
    expect(cells.map((c) => c.state)).toEqual(['paid', 'waived', 'overdue', 'due', 'future']);
  });

  it('treats a term interval that never raised a due as nothing owed, not something missed', () => {
    const cells = paymentTimeline([], 1, 3, 3);
    expect(cells.map((c) => c.state)).toEqual(['paid', 'paid', 'paid']);
  });

  it('lets an unsettled due win a cell over a settled one for the same interval', () => {
    const cells = paymentTimeline([
      due({ id: 1, due_interval: 2, status: 'paid' }),
      due({ id: 2, due_interval: 2, status: 'overdue' }),
    ], 2, 2, 5);
    expect(cells[0].state).toBe('overdue');
  });

  it('draws the WHOLE term however long it is — a long loan must not hide a missed payment', () => {
    const cells = paymentTimeline([], 1, 200, 200);
    expect(cells).toHaveLength(200);
    expect(cells[0].interval).toBe(1);
    expect(cells[cells.length - 1].interval).toBe(200);
  });

  it('has nothing to draw before a contract starts', () => {
    expect(paymentTimeline([], null, null, 4)).toEqual([]);
  });
});

describe('termProgress / intervalsLeft', () => {
  it('reports progress through a fixed term', () => {
    expect(termProgress(contract({ start_interval: 0, end_interval: 10 }), 5)).toBe(0.5);
  });

  it('clamps rather than running past the end', () => {
    expect(termProgress(contract({ start_interval: 0, end_interval: 10 }), 99)).toBe(1);
    expect(termProgress(contract({ start_interval: 5, end_interval: 10 }), 0)).toBe(0);
  });

  it('reports 0 progress and no end for an open-ended contract', () => {
    expect(termProgress(contract({ end_interval: null }), 5)).toBe(0);
    expect(intervalsLeft(contract({ end_interval: null }), 5)).toBeNull();
  });

  it('never reports negative intervals left', () => {
    expect(intervalsLeft(contract({ end_interval: 3 }), 99)).toBe(0);
  });
});

describe('breachRecord', () => {
  it('separates who broke deals with you from the ones you broke', () => {
    const r = breachRecord([
      contract({ id: 1, breached_by: 'B' }),
      contract({ id: 2, breached_by: 'A' }),
      contract({ id: 3, breached_by: null }),
    ], 'A');
    expect(r.theyBroke.map((c) => c.id)).toEqual([1]);
    expect(r.youBroke.map((c) => c.id)).toEqual([2]);
  });
});

describe('overdueToMe', () => {
  it('counts only overdue dues where YOU are the one owed', () => {
    const dues = [
      due({ id: 1, status: 'overdue', creditor_nation: 'A' }),
      due({ id: 2, status: 'overdue', creditor_nation: 'B' }),
      due({ id: 3, status: 'pending', creditor_nation: 'A' }),
    ];
    expect(overdueToMe(dues, 1, 'A').map((d) => d.id)).toEqual([1]);
  });
});

// The collapsed Active row needs the deal in one phrase, so a player can scan a list of contracts
// without opening each one.
describe('rateSummary', () => {
  it('reads a per-interval resource obligation as a rate', () => {
    expect(rateSummary([{ family: 'obligation', kind: 'pay_resource', amount: 40, resource: 'copper', schedule: 'per_interval' }]))
      .toBe('40 copper / interval');
  });

  it('reads a per-interval treasury obligation as a rate', () => {
    expect(rateSummary([{ family: 'obligation', kind: 'pay_treasury', amount: 25, schedule: 'per_interval' }]))
      .toBe('25 treasury / interval');
  });

  it('reports a one-off payment without the "/ interval" that would misread it', () => {
    expect(rateSummary([{ family: 'obligation', kind: 'pay_resource', amount: 200, resource: 'oil', schedule: 'upfront' }]))
      .toBe('200 oil');
  });

  it('prefers the recurring clause when a contract has both', () => {
    expect(rateSummary([
      { family: 'obligation', kind: 'pay_treasury', amount: 500, schedule: 'upfront' },
      { family: 'obligation', kind: 'pay_resource', amount: 40, resource: 'copper', schedule: 'per_interval' },
    ])).toBe('40 copper / interval');
  });

  it('returns null for a pure gift, so the row omits the phrase rather than printing "null"', () => {
    expect(rateSummary([{ family: 'grant', kind: 'ownership_transfer' }])).toBeNull();
  });
});

// A one-off sale cannot expire (no term) and cannot be breached (nothing owed), so without this it
// stays active forever. The rules exist to prove nothing is still at stake.
describe('canCloseAsFulfilled', () => {
  const sale = contract({ id: 1, status: 'active', end_interval: null });
  const paid = (over = {}) => due({ contract_id: 1, status: 'paid', ...over });
  const GIVE = [{ family: 'grant', kind: 'ownership_transfer' }, { family: 'obligation', kind: 'pay_treasury', amount: 10, schedule: 'upfront' }];

  it('is true for a one-off sale with the goods handed over and the payment made', () => {
    expect(canCloseAsFulfilled(sale, GIVE, [paid()])).toBe(true);
  });

  it('is false while a payment is still outstanding', () => {
    expect(canCloseAsFulfilled(sale, GIVE, [paid({ status: 'overdue' })])).toBe(false);
  });

  // The important one: between intervals, every rent deal looks settled.
  it('is false for a recurring contract even when this interval is paid', () => {
    const rent = [{ family: 'obligation', kind: 'pay_treasury', amount: 40, schedule: 'per_interval' }];
    expect(canCloseAsFulfilled(sale, rent, [paid()])).toBe(false);
  });

  it('is false while a facility is still on loan', () => {
    const loan = [{ family: 'grant', kind: 'facility_use' }];
    expect(canCloseAsFulfilled(sale, loan, [paid()])).toBe(false);
  });

  it('is false while an agreed term is still running', () => {
    expect(canCloseAsFulfilled(contract({ id: 1, end_interval: 40 }), GIVE, [paid()])).toBe(false);
  });

  it('ignores another contract\'s unpaid dues', () => {
    expect(canCloseAsFulfilled(sale, GIVE, [due({ contract_id: 99, status: 'overdue' })])).toBe(true);
  });
});

describe('treasuryOwedByMe', () => {
  const mine = (over = {}) => due({ contract_id: 1, debtor_nation: 'A', kind: 'pay_treasury', status: 'pending', ...over });

  it('finds the treasury payments you still owe', () => {
    expect(treasuryOwedByMe([mine()], 1, 'A')).toHaveLength(1);
  });

  it('includes overdue ones, which are the ones that matter most', () => {
    expect(treasuryOwedByMe([mine({ status: 'overdue' })], 1, 'A')).toHaveLength(1);
  });

  it('ignores ones already paid', () => {
    expect(treasuryOwedByMe([mine({ status: 'paid' })], 1, 'A')).toHaveLength(0);
  });

  // contract_pay refuses resource dues: they settle by delivering on the board. Offering a Pay
  // button for one would be a button that cannot work.
  it('ignores resource dues, which no button can settle', () => {
    expect(treasuryOwedByMe([mine({ kind: 'pay_resource', resource: 'Steel' })], 1, 'A')).toHaveLength(0);
  });

  it('ignores what the OTHER nation owes you', () => {
    expect(treasuryOwedByMe([mine({ debtor_nation: 'B' })], 1, 'A')).toHaveLength(0);
  });

  it('ignores other contracts', () => {
    expect(treasuryOwedByMe([mine({ contract_id: 99 })], 1, 'A')).toHaveLength(0);
  });
});


describe('one-off payments (founder, 2026-12-17)', () => {
  const d = (over: Partial<ContractDue>): ContractDue => ({
    id: 1, contract_id: 1, clause_id: null, debtor_nation: 'B', creditor_nation: 'A', kind: 'pay_treasury',
    resource: null, amount: 10, percent: null, due_interval: 12, status: 'pending', paid_at: null,
    created_at: '', paid_amount: 0, ...over,
  });

  it('counts only a per_interval payment as recurring', () => {
    expect(hasRecurringPayments([{ family: 'obligation', kind: 'pay_treasury', schedule: 'per_interval' }])).toBe(true);
    for (const schedule of ['upfront', 'by_interval', 'open']) {
      expect(hasRecurringPayments([{ family: 'obligation', kind: 'pay_treasury', schedule }])).toBe(false);
    }
    expect(hasRecurringPayments([{ family: 'grant', kind: 'facility_use', schedule: 'per_interval' }])).toBe(false);
  });

  it('says who pays whom what, from the viewer’s side', () => {
    expect(oneTimePayments([d({})], 'A', 12)[0].text).toBe('B pays you 10 treasury');
    expect(oneTimePayments([d({})], 'B', 12)[0].text).toBe('You pay A 10 treasury');
    expect(oneTimePayments([d({ kind: 'pay_resource', resource: 'Steel' })], null, 12)[0].text).toBe('B pays A 10 Steel');
  });

  it('puts each payment’s state in words', () => {
    const status = (over: Partial<ContractDue>) => oneTimePayments([d(over)], 'A', 12)[0].status;
    expect(status({ status: 'paid' })).toBe('Paid');
    expect(status({ status: 'waived' })).toBe('Forgiven');
    expect(status({ status: 'overdue' })).toBe('Overdue');
    expect(status({ due_interval: 16 })).toBe('Due by interval 16');
    expect(status({ due_interval: 12 })).toBe('Due now');
    expect(status({ due_interval: null })).toBe('Due anytime');
  });
});
