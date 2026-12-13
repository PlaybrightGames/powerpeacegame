import { describe, it, expect } from 'vitest';
import { settleableDues, settleableTotal, deliveryChoice, deliveryChoiceForLines } from './contractDelivery';
import type { ContractDue } from '../types';

const due = (over: Partial<ContractDue> = {}): ContractDue => ({
  id: 1, contract_id: 50, clause_id: null, debtor_nation: 'A', creditor_nation: 'B',
  kind: 'pay_resource', resource: 'Steel', amount: 10, percent: null, due_interval: 1,
  status: 'pending', paid_at: null, created_at: '', paid_amount: 0, ...over,
});

const ctx = { resource: 'Steel', destinationNation: 'B', myNation: 'A' };

describe('settleableDues', () => {
  it('finds the open resource debts this exact cargo could pay off', () => {
    expect(settleableDues([due()], ctx).map((d) => d.id)).toEqual([1]);
  });

  it('ignores a debt in the wrong resource', () => {
    expect(settleableDues([due({ resource: 'Copper' })], ctx)).toHaveLength(0);
  });

  it('ignores a debt owed to somebody else', () => {
    expect(settleableDues([due({ creditor_nation: 'C' })], ctx)).toHaveLength(0);
  });

  it('ignores a debt THEY owe YOU — a delivery settles what you owe, not the reverse', () => {
    expect(settleableDues([due({ debtor_nation: 'B', creditor_nation: 'A' })], ctx)).toHaveLength(0);
  });

  it('ignores treasury debts, which are paid with the Pay-now button instead', () => {
    expect(settleableDues([due({ kind: 'pay_treasury', resource: null })], ctx)).toHaveLength(0);
  });

  it('ignores debts already settled or forgiven', () => {
    expect(settleableDues([due({ id: 1, status: 'paid' }), due({ id: 2, status: 'waived' })], ctx)).toHaveLength(0);
  });

  it('offers nothing when delivering into your own piece', () => {
    expect(settleableDues([due()], { ...ctx, destinationNation: 'A' })).toHaveLength(0);
  });

  it('offers nothing before sign-in or with unknown cargo', () => {
    expect(settleableDues([due()], { ...ctx, myNation: null })).toHaveLength(0);
    expect(settleableDues([due()], { ...ctx, resource: null })).toHaveLength(0);
  });

  it('orders oldest first, matching the order the database credits them', () => {
    const rows = [due({ id: 3, due_interval: 9 }), due({ id: 1, due_interval: 2 }), due({ id: 2, due_interval: 2 })];
    expect(settleableDues(rows, ctx).map((d) => d.id)).toEqual([1, 2, 3]);
  });

  it('puts anytime-payable dues (no interval) last rather than first', () => {
    const rows = [due({ id: 1, due_interval: null }), due({ id: 2, due_interval: 7 })];
    expect(settleableDues(rows, ctx).map((d) => d.id)).toEqual([2, 1]);
  });
});

describe('settleableTotal', () => {
  it('counts only what is still outstanding after part payments', () => {
    expect(settleableTotal([due({ amount: 10, paid_amount: 4 }), due({ amount: 5, paid_amount: 0 })])).toBe(11);
  });

  it('never counts an overpaid due as negative', () => {
    expect(settleableTotal([due({ amount: 10, paid_amount: 25 })])).toBe(0);
  });
});

describe('deliveryChoice', () => {
  it('says plainly that there is nothing to settle', () => {
    expect(deliveryChoice([], ctx)).toEqual({ canSettle: false, contractIds: [], owed: 0 });
  });

  it('collapses several dues on one contract to a single choice', () => {
    const rows = [due({ id: 1, contract_id: 50, due_interval: 1 }), due({ id: 2, contract_id: 50, due_interval: 2 })];
    expect(deliveryChoice(rows, ctx)).toEqual({ canSettle: true, contractIds: [50], owed: 20 });
  });

  it('keeps separate contracts separate, so the player picks which debt to pay', () => {
    const rows = [due({ id: 1, contract_id: 61, due_interval: 5 }), due({ id: 2, contract_id: 60, due_interval: 1 })];
    expect(deliveryChoice(rows, ctx).contractIds).toEqual([60, 61]);
  });
});

describe('deliveryChoiceForLines', () => {
  const lines = [{ resource: 'Steel', amount: 5 }, { resource: 'Copper', amount: 3 }];

  it('offers the choice when ANY line in the cargo pays something off', () => {
    const rows = [due({ id: 1, resource: 'Copper', contract_id: 70 })];
    expect(deliveryChoiceForLines(rows, lines, 'B', 'A')).toEqual({ canSettle: true, contractIds: [70], owed: 10 });
  });

  it('stays quiet when nothing in the cargo is owed', () => {
    const rows = [due({ id: 1, resource: 'Gold' })];
    expect(deliveryChoiceForLines(rows, lines, 'B', 'A').canSettle).toBe(false);
  });

  it('pools across resources and orders contracts by true oldest due, not by cargo order', () => {
    const rows = [
      due({ id: 1, resource: 'Steel', contract_id: 81, due_interval: 9 }),
      due({ id: 2, resource: 'Copper', contract_id: 80, due_interval: 2 }),
    ];
    expect(deliveryChoiceForLines(rows, lines, 'B', 'A').contractIds).toEqual([80, 81]);
  });

  it('counts a due once even when two cargo lines could reach it', () => {
    const rows = [due({ id: 1, resource: 'Steel', amount: 10 })];
    const dupLines = [{ resource: 'Steel', amount: 2 }, { resource: 'Steel', amount: 3 }];
    expect(deliveryChoiceForLines(rows, dupLines, 'B', 'A').owed).toBe(10);
  });
});
