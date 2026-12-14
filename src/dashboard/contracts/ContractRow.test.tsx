import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../../test/axe';

// The row's job is the SUMMARY. The card it opens has its own tests, so it is mocked away here.
vi.mock('./ContractCard', () => ({ default: () => <div>contract card</div> }));

import ContractRow from './ContractRow';
import type { Contract, ContractDue } from '../../types';
import type { ClauseRow } from '../../lib/contractClauses';

const contract = (over: Partial<Contract> = {}): Contract => ({
  id: 41, proposer_nation: 'A', counter_nation: 'B', status: 'active', title: 'Steel mill lease',
  created_at: '', accepted_at: null, start_interval: 12, end_interval: 21,
  breached_at: null, breach_reason: null, breached_by: null, ...over,
});

const due = (over: Partial<ContractDue> = {}): ContractDue => ({
  id: 1, contract_id: 41, clause_id: null, debtor_nation: 'B', creditor_nation: 'A',
  kind: 'pay_treasury', resource: null, amount: 40, percent: null, due_interval: 12,
  status: 'paid', paid_at: null, created_at: '', paid_amount: 40, ...over,
});

const CLAUSES: ClauseRow[] = [
  { family: 'grant', kind: 'facility_use', from_nation: 'A', to_nation: 'B', subject_kind: 'facility', subject_id: 318, subject_type: 'Oil Refinery' },
  { family: 'obligation', kind: 'pay_treasury', from_nation: 'B', to_nation: 'A', amount: 40, schedule: 'per_interval' },
];

const renderRow = (c: Contract, dues: ContractDue[], expanded = false, onToggle = () => {}) =>
  render(
    <ul>
      <ContractRow contract={c} clauses={CLAUSES} dues={dues} nationId="A" nowInterval={18}
        expanded={expanded} onToggle={onToggle} onChanged={() => {}} />
    </ul>,
  );

describe('ContractRow', () => {
  it('summarizes the deal in one line: who, the rate, and how long is left', () => {
    renderRow(contract(), [due()]);
    const row = screen.getByRole('button');
    expect(row).toHaveTextContent('Steel mill lease');
    expect(row).toHaveTextContent('B');
    expect(row).toHaveTextContent('40 treasury / interval');
    expect(row).toHaveTextContent('3 left');
  });

  // Colour alone cannot carry "something is wrong here" — the spine is aria-hidden, so the word is
  // the only signal a screen reader or a colour-blind player gets.
  it('says "on track" in words when nothing is wrong', () => {
    renderRow(contract(), [due()]);
    expect(screen.getByRole('button')).toHaveTextContent('on track');
  });

  it('says "overdue" in words when a payment to you is late', () => {
    renderRow(contract(), [due({ id: 9, due_interval: 16, status: 'overdue' })]);
    expect(screen.getByRole('button')).toHaveTextContent('overdue');
  });

  it('says "in breach" once breach has been declared', () => {
    renderRow(contract({ breached_at: 't', breached_by: 'B' }), [due()]);
    expect(screen.getByRole('button')).toHaveTextContent('in breach');
  });

  it('says "cancellation proposed" while one nation is waiting on an answer', () => {
    renderRow(contract({ end_requested_by: 'B' }), [due()]);
    expect(screen.getByRole('button')).toHaveTextContent('cancellation proposed');
  });

  it('reports its open/closed state to assistive tech, not just with an arrow', () => {
    const onToggle = vi.fn();
    renderRow(contract(), [due()], false, onToggle);
    const row = screen.getByRole('button');
    expect(row).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(row);
    expect(onToggle).toHaveBeenCalled();
  });

  it('renders the card only once open, so a long Active list stays cheap', () => {
    const { rerender } = renderRow(contract(), [due()]);
    expect(screen.queryByText('contract card')).not.toBeInTheDocument();
    rerender(
      <ul>
        <ContractRow contract={contract()} clauses={CLAUSES} dues={[due()]} nationId="A" nowInterval={18}
          expanded onToggle={() => {}} onChanged={() => {}} />
      </ul>,
    );
    expect(screen.getByText('contract card')).toBeInTheDocument();
  });

  it('has no axe violations, open or closed', async () => {
    const closed = renderRow(contract(), [due({ id: 9, due_interval: 16, status: 'overdue' })]);
    expect(await axe(closed.container)).toHaveNoViolations();
    closed.unmount();
    const open = renderRow(contract(), [due()], true);
    expect(await axe(open.container)).toHaveNoViolations();
  });

  // "on track" about a finished deal reads as though something is still due.
  it('says "fulfilled" once a one-off contract has been honoured in full', () => {
    const SALE: ClauseRow[] = [{ family: 'grant', kind: 'ownership_transfer', from_nation: 'A', to_nation: 'B', subject_id: 14, subject_type: 'Truck', subject_type_id: 3 }];
    render(
      <ul>
        <ContractRow contract={contract({ end_interval: null })} clauses={SALE} dues={[due({ status: 'paid' })]}
          nationId="A" nowInterval={18} expanded={false} onToggle={() => {}} onChanged={() => {}} />
      </ul>,
    );
    const row = screen.getByRole('button');
    expect(row).toHaveTextContent('fulfilled');
    expect(row).not.toHaveTextContent('on track');
  });
});

