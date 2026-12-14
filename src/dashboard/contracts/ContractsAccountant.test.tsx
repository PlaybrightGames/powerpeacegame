import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));

// Hoisted so the navigate spy can be asserted: a resource due is settled by shipping the goods, so
// its button leaves for the board rather than calling an RPC.
const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));

const rpc = vi.fn();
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
  it('splits dues into "You owe" and "You\'re owed", with treasury paid here and resources sent to the board', async () => {
    render(<ContractsAccountant />);
    expect(await screen.findByRole('heading', { name: 'You owe' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: "You're owed" })).toBeInTheDocument();

    // A treasury due is the only kind payable from a table.
    expect(screen.getByRole('button', { name: /Pay 100 treasury to B/ })).toBeInTheDocument();
    // A resource due needs a physical shipment, so it offers the board instead of a dead Pay button.
    expect(screen.getByRole('button', { name: /deliver Steel for contract 11/ })).toBeInTheDocument();
    expect(screen.getByText(/owed by D|from D/)).toBeInTheDocument();
  });

  it('states overdue in WORDS, not colour alone', async () => {
    render(<ContractsAccountant />);
    await screen.findByRole('heading', { name: 'You owe' });
    // One overdue row in DUES. The spine colour is aria-hidden, so the word is the only signal a
    // screen reader or a colour-blind player gets.
    expect(screen.getAllByText('overdue')).toHaveLength(1);
  });

  it('counts payments per side rather than totalling them — treasury and Steel cannot be added up', async () => {
    render(<ContractsAccountant />);
    await screen.findByRole('heading', { name: 'You owe' });
    expect(screen.getByText('2 payments')).toBeInTheDocument();   // you owe: 2
    expect(screen.getByText('1 payment')).toBeInTheDocument();    // you're owed: 1, singular
    expect(screen.getByText('1 overdue')).toBeInTheDocument();
    expect(screen.getByText('none overdue')).toBeInTheDocument();
  });

  it('calls contract_pay with the due id when the treasury payment is made', async () => {
    render(<ContractsAccountant />);
    fireEvent.click(await screen.findByRole('button', { name: /Pay 100 treasury to B/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('contract_pay', { p_due_id: 1 }));
  });

  it('sends a RESOURCE due to the board instead of trying to pay it here', async () => {
    render(<ContractsAccountant />);
    fireEvent.click(await screen.findByRole('button', { name: /deliver Steel for contract 11/ }));
    expect(navigate).toHaveBeenCalledWith('/board');
    // It must not try to settle a resource debt with the treasury RPC.
    expect(rpc).not.toHaveBeenCalledWith('contract_pay', expect.anything());
  });

  it('lets the nation that is OWED forgive a payment outright', async () => {
    render(<ContractsAccountant />);
    fireEvent.click(await screen.findByRole('button', { name: /Forgive/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('contract_waive_due', { p_due_id: 3 }));
  });

  it('does not offer Forgive on money YOU owe', async () => {
    render(<ContractsAccountant />);
    await screen.findByRole('heading', { name: 'You owe' });
    expect(screen.getAllByRole('button', { name: /Forgive/ })).toHaveLength(1);
  });

  it('points at Active for breach, which belongs to a contract rather than a payment', async () => {
    rpc.mockImplementation((name: string) =>
      Promise.resolve(name === 'my_dues'
        ? { data: [{ ...DUES[2], status: 'overdue' }], error: null }
        : { data: null, error: null }),
    );
    render(<ContractsAccountant />);
    expect(await screen.findByText(/Breach is declared from that contract's card in Active/)).toBeInTheDocument();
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

  // Arriving here from one contract's Pay button should not mean hunting through everyone else's.
  it('marks the dues of the contract you arrived from', async () => {
    const { container } = render(<ContractsAccountant focusContractId={10} />);
    await screen.findByRole('heading', { name: 'Payments' });
    await waitFor(() => expect(container.querySelectorAll('li[style*="outline"]')).toHaveLength(1));
  });

  it('marks nothing when you opened Payments directly', async () => {
    const { container } = render(<ContractsAccountant />);
    await screen.findByRole('heading', { name: 'Payments' });
    expect(container.querySelectorAll('li[style*="outline"]')).toHaveLength(0);
  });
});

