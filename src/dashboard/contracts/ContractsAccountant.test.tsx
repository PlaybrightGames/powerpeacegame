import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));

const rpc = vi.fn();
// `from('nation').select('id')` is used by the embedded ContractPropose form.
vi.mock('../../supabaseClient', () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    from: () => ({ select: () => Promise.resolve({ data: [], error: null }) }),
  },
}));

import ContractsAccountant from './ContractsAccountant';
import { useGameData } from '../../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

const DUES = [
  { due_id: 1, contract_id: 10, contract_title: 'Deal', contract_breached: false, role: 'debtor', counterparty: 'B', kind: 'pay_treasury', resource: null, amount: 100, paid_amount: 0, remaining: 100, status: 'overdue', due_interval: 5 },
  { due_id: 2, contract_id: 11, contract_title: null, contract_breached: false, role: 'debtor', counterparty: 'C', kind: 'pay_resource', resource: 'Steel', amount: 20, paid_amount: 0, remaining: 20, status: 'pending', due_interval: null },
  { due_id: 3, contract_id: 12, contract_title: 'Rent', contract_breached: false, role: 'creditor', counterparty: 'D', kind: 'pay_treasury', resource: null, amount: 50, paid_amount: 0, remaining: 50, status: 'pending', due_interval: 8 },
];

beforeEach(() => {
  vi.clearAllMocks();
  mockUseGameData.mockReturnValue({ nationId: 'A', facilities: [], units: [], contracts: [], contractClauses: [] });
  rpc.mockImplementation((name: string) =>
    Promise.resolve(name === 'my_dues' ? { data: DUES, error: null } : { data: 'Paid 100 treasury.', error: null }),
  );
});

describe('ContractsAccountant', () => {
  it('splits dues into "You owe" and "You\'re owed", with treasury Pay-now and resource guidance', async () => {
    render(<ContractsAccountant />);
    expect(await screen.findByRole('heading', { name: 'You owe' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: "You're owed" })).toBeInTheDocument();

    // treasury debt → actionable Pay-now button; overdue badge shown
    expect(screen.getByRole('button', { name: /Pay now/ })).toBeInTheDocument();
    expect(screen.getByText('OVERDUE')).toBeInTheDocument();
    // resource debt → delivery guidance, not a button
    expect(screen.getByText(/Settle by delivering Steel/)).toBeInTheDocument();
    // creditor side present
    expect(screen.getByText(/owes you/)).toBeInTheDocument();
  });

  it('calls contract_pay with the due id when Pay now is clicked', async () => {
    render(<ContractsAccountant />);
    const btn = await screen.findByRole('button', { name: /Pay now/ });
    fireEvent.click(btn);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('contract_pay', { p_due_id: 1 }));
  });

  it('lets the nation that is OWED forgive a payment outright', async () => {
    render(<ContractsAccountant />);
    const btn = await screen.findByRole('button', { name: /Forgive/ });
    fireEvent.click(btn);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('contract_waive_due', { p_due_id: 3 }));
  });

  it('does not offer Forgive on money YOU owe', async () => {
    render(<ContractsAccountant />);
    await screen.findByRole('heading', { name: 'You owe' });
    // DUES has two debtor rows and one creditor row, so exactly one Forgive button.
    expect(screen.getAllByRole('button', { name: /Forgive/ })).toHaveLength(1);
  });

  it('shows an error when the read RPC fails', async () => {
    rpc.mockImplementationOnce(() => Promise.resolve({ data: null, error: { message: 'boom' } }));
    render(<ContractsAccountant />);
    expect(await screen.findByRole('alert')).toHaveTextContent('boom');
  });

  it('has no axe violations', async () => {
    const { container } = render(<ContractsAccountant />);
    await screen.findByRole('heading', { name: 'You owe' });
    expect(await axe(container)).toHaveNoViolations();
  });
});
