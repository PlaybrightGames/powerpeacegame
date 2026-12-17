import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { axe } from '../../test/axe';

const rpc = vi.fn();
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import ContractCard from './ContractCard';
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
  { family: 'grant', kind: 'facility_use', from_nation: 'A', to_nation: 'B', subject_kind: 'facility', subject_id: 318 },
  { family: 'obligation', kind: 'pay_treasury', from_nation: 'B', to_nation: 'A', amount: 40, schedule: 'per_interval' },
];

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: 'Breach declared.', error: null });
});

const renderCard = (c: Contract, dues: ContractDue[], nation = 'A') =>
  render(<ContractCard contract={c} clauses={CLAUSES} dues={dues} nationId={nation} nowInterval={18} onChanged={() => {}} />);

describe('ContractCard', () => {
  it('states the terms in plain English rather than clause jargon', () => {
    renderCard(contract(), [due()]);
    expect(screen.getByText('Loan facility #318 to B')).toBeInTheDocument();
    expect(screen.getByText(/B pays A 40 treasury/)).toBeInTheDocument();
  });

  it('labels each interval of the payment strip for screen readers, not by colour alone', () => {
    renderCard(contract(), [due({ id: 1, due_interval: 12, status: 'paid' }), due({ id: 2, due_interval: 16, status: 'overdue' })]);
    expect(screen.getByText('Interval 12: paid')).toBeInTheDocument();
    expect(screen.getByText('Interval 16: overdue')).toBeInTheDocument();
  });

  it('offers Declare breach only when a payment is actually overdue to you', () => {
    renderCard(contract(), [due({ status: 'paid' })]);
    expect(screen.queryByRole('button', { name: /Declare breach/ })).not.toBeInTheDocument();
  });

  it('offers Declare breach once something is overdue, and calls the RPC with the contract id', async () => {
    renderCard(contract(), [due({ id: 9, due_interval: 16, status: 'overdue' })]);
    fireEvent.click(screen.getByRole('button', { name: /Declare breach/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('contract_declare_breach', { p_contract_id: 41 }));
  });

  it('does not offer repossession until a breach has been declared', () => {
    renderCard(contract(), [due({ id: 9, due_interval: 16, status: 'overdue' })]);
    expect(screen.queryByRole('button', { name: /Repossess/ })).not.toBeInTheDocument();
  });

  it('offers repossession to the lender once breach is declared, and says the deal still runs', () => {
    renderCard(contract({ breached_at: 't', breached_by: 'B', breach_reason: 'A declared breach over 2 overdue payment(s)' }), [due()]);
    expect(screen.getByRole('button', { name: /Repossess/ })).toBeInTheDocument();
    expect(screen.getByText(/still running/)).toBeInTheDocument();
  });

  it('does not offer repossession to the borrower — they loaned nothing', () => {
    render(<ContractCard
      contract={contract({ breached_at: 't', breached_by: 'B' })}
      clauses={CLAUSES} dues={[due()]} nationId="B" nowInterval={18} onChanged={() => {}}
    />);
    expect(screen.queryByRole('button', { name: /Repossess/ })).not.toBeInTheDocument();
  });

  // ── Ending a contract by agreement (20261213120000) ──────────────────────
  //
  // The card used to carry a "Cancel contract" button wired to contract_cancel, which refuses
  // anything that is not still `proposed`. On an active contract it could never succeed — it returned
  // a sentence the card rendered in the SUCCESS style. This asserts the dead button is gone.
  it('no longer shows the Cancel contract button that could never work', () => {
    renderCard(contract(), [due()]);
    expect(screen.queryByRole('button', { name: /Cancel contract/i })).not.toBeInTheDocument();
  });

  it('asks what happens to unpaid dues before sending an end request, defaulting to "still owed"', async () => {
    rpc.mockResolvedValue({ data: 'Request sent.', error: null });
    renderCard(contract(), [due({ id: 9, due_interval: 16, status: 'overdue' })]);

    fireEvent.click(screen.getByRole('button', { name: 'Propose cancellation' }));
    expect(screen.getByRole('radio', { name: /still owed/i })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: /Send cancellation request to B/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('contract_request_end', { p_contract_id: 41, p_forgive_dues: false }));
  });

  // Without this the debtor could propose an ending purely to shed what it already owes.
  it('sends the forgiving terms only when the asker actually chose to forgive', async () => {
    rpc.mockResolvedValue({ data: 'Request sent.', error: null });
    renderCard(contract(), [due({ id: 9, due_interval: 16, status: 'overdue' })]);

    fireEvent.click(screen.getByRole('button', { name: 'Propose cancellation' }));
    fireEvent.click(screen.getByRole('radio', { name: /Forgive/i }));
    fireEvent.click(screen.getByRole('button', { name: /Send cancellation request to B/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('contract_request_end', { p_contract_id: 41, p_forgive_dues: true }));
  });

  it('spells out the other nation\'s terms before you can accept them', () => {
    renderCard(contract({ end_requested_by: 'B', end_request_forgives: true }), [due()]);
    expect(screen.getByText(/proposes cancelling this contract/)).toBeInTheDocument();
    expect(screen.getByText(/would be forgiven/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Accept cancellation/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refuse' })).toBeInTheDocument();
  });

  it('warns when accepting would leave the debt standing', () => {
    renderCard(contract({ end_requested_by: 'B', end_request_forgives: false }), [due()]);
    expect(screen.getByText(/would still be owed/)).toBeInTheDocument();
  });

  it('accepts on the other nation\'s request', async () => {
    rpc.mockResolvedValue({ data: 'Contract ended by agreement.', error: null });
    renderCard(contract({ end_requested_by: 'B', end_request_forgives: false }), [due()]);
    fireEvent.click(screen.getByRole('button', { name: /Accept cancellation/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('contract_respond_end', { p_contract_id: 41, p_accept: true }));
  });

  it('lets you take back your own request, and does not let you answer it', () => {
    renderCard(contract({ end_requested_by: 'A', end_request_forgives: false }), [due()]);
    expect(screen.getByText(/keeps running until B agrees/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Withdraw request/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Accept cancellation/ })).not.toBeInTheDocument();
  });

  it('offers no second cancellation proposal while one is already pending', () => {
    renderCard(contract({ end_requested_by: 'B' }), [due()]);
    expect(screen.queryByRole('button', { name: 'Propose cancellation' })).not.toBeInTheDocument();
  });

  it('names the exact piece a clause is about, not just "facility"', () => {
    render(<ContractCard
      contract={contract()}
      clauses={[{ family: 'grant', kind: 'facility_use', from_nation: 'A', to_nation: 'B', subject_kind: 'facility', subject_id: 318, subject_type: 'Oil Refinery' }]}
      dues={[due()]} nationId="A" nowInterval={18} onChanged={() => {}}
    />);
    expect(screen.getByText('Loan Oil Refinery #318 to B')).toBeInTheDocument();
  });

  it('has no axe violations, including the end-request form', async () => {
    const { container } = renderCard(contract(), [due({ id: 9, due_interval: 16, status: 'overdue' })]);
    expect(await axe(container)).toHaveNoViolations();
    fireEvent.click(screen.getByRole('button', { name: 'Propose cancellation' }));
    expect(await axe(container)).toHaveNoViolations();
  });

  // ── Closing a contract that is simply done (20261213140000) ─────────────
  const SALE: ClauseRow[] = [
    { family: 'grant', kind: 'ownership_transfer', from_nation: 'A', to_nation: 'B', subject_kind: 'unit', subject_id: 14, subject_type: 'Truck' },
    { family: 'obligation', kind: 'pay_treasury', from_nation: 'B', to_nation: 'A', amount: 10, schedule: 'upfront' },
  ];
  const renderSale = (dues: ContractDue[]) =>
    render(<ContractCard contract={contract({ end_interval: null })} clauses={SALE} dues={dues}
      nationId="A" nowInterval={18} onChanged={() => {}} />);

  it('offers Close as fulfilled once a one-off sale is settled, and says why it needs no agreement', () => {
    renderSale([due({ status: 'paid' })]);
    expect(screen.getByRole('button', { name: /Close as fulfilled/ })).toBeInTheDocument();
    expect(screen.getByText(/needs no agreement/)).toBeInTheDocument();
  });

  it('closes it via contract_mark_fulfilled', async () => {
    rpc.mockResolvedValue({ data: 'Contract closed as fulfilled.', error: null });
    renderSale([due({ status: 'paid' })]);
    fireEvent.click(screen.getByRole('button', { name: /Close as fulfilled/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('contract_mark_fulfilled', { p_contract_id: 41 }));
  });

  // Founder, 2026-12-17: for an upfront or one-time payment the interval strip "is meaningless and
  // just looks messy and confusing".
  it('lists a one-off payment in words instead of the interval strip', () => {
    renderSale([due({ status: 'paid', amount: 10 })]);
    expect(screen.queryByText('Payments by interval')).not.toBeInTheDocument();
    expect(screen.queryByText(/^Interval \d+:/)).not.toBeInTheDocument();
    expect(screen.getByText('B pays you 10 treasury')).toBeInTheDocument();
    expect(screen.getByText('Paid')).toBeInTheDocument();
  });

  it('keeps the interval strip for a contract that pays every interval', () => {
    renderCard(contract(), [due({ status: 'paid' })]);
    expect(screen.getByText('Payments by interval')).toBeInTheDocument();
  });

  it('has no axe violations with a one-off payment listed', async () => {
    const { container } = renderSale([due({ id: 9, due_interval: 16, status: 'overdue' })]);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('does not offer it while a payment is still outstanding', () => {
    renderSale([due({ id: 9, due_interval: 16, status: 'overdue' })]);
    expect(screen.queryByRole('button', { name: /Close as fulfilled/ })).not.toBeInTheDocument();
  });

  // The loan fixture every other test uses is recurring AND lends a facility, so it must never offer it.
  it('does not offer it for a running loan', () => {
    renderCard(contract(), [due({ status: 'paid' })]);
    expect(screen.queryByRole('button', { name: /Close as fulfilled/ })).not.toBeInTheDocument();
  });

  // ── Paying from the card (goes to Payments rather than duplicating the flow) ──
  it('offers Pay when you owe treasury, and hands off to Payments', () => {
    const go = vi.fn();
    render(<ContractCard contract={contract()} clauses={CLAUSES}
      dues={[due({ id: 5, debtor_nation: 'A', kind: 'pay_treasury', status: 'overdue' })]}
      nationId="A" nowInterval={18} onChanged={() => {}} onGoToPayments={go} />);
    fireEvent.click(screen.getByRole('button', { name: /Pay 1 treasury payment/ }));
    expect(go).toHaveBeenCalled();
  });

  it('does not offer Pay for a resource due, which no button can settle', () => {
    render(<ContractCard contract={contract()} clauses={CLAUSES}
      dues={[due({ id: 5, debtor_nation: 'A', kind: 'pay_resource', resource: 'Steel', status: 'overdue' })]}
      nationId="A" nowInterval={18} onChanged={() => {}} onGoToPayments={() => {}} />);
    expect(screen.queryByRole('button', { name: /^Pay / })).not.toBeInTheDocument();
  });

  it('does not offer Pay on a debt the other nation owes you', () => {
    render(<ContractCard contract={contract()} clauses={CLAUSES}
      dues={[due({ id: 5, debtor_nation: 'B', kind: 'pay_treasury', status: 'overdue' })]}
      nationId="A" nowInterval={18} onChanged={() => {}} onGoToPayments={() => {}} />);
    expect(screen.queryByRole('button', { name: /^Pay / })).not.toBeInTheDocument();
  });
});

