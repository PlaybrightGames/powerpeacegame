import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('./ProposalsInbox', () => ({ default: () => <div>proposals inbox</div> }));
vi.mock('./ContractPropose', () => ({ default: () => <div>propose form</div> }));
vi.mock('./ContractsAccountant', () => ({ default: () => <div>accountant ledger</div> }));

const rpc = vi.fn();
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import ContractsPanel from './ContractsPanel';
import { useGameData } from '../../GameContext';
import type { Contract } from '../../types';
const mockUseGameData = useGameData as unknown as Mock;

const contract = (over: Partial<Contract> = {}): Contract => ({
  id: 1, proposer_nation: 'A', counter_nation: 'B', status: 'active', title: 'Mill lease',
  created_at: '', accepted_at: null, start_interval: 1, end_interval: 10,
  breached_at: null, breach_reason: null, breached_by: null, ...over,
});

const CONTRACTS = [
  contract({ id: 1, status: 'active' }),
  contract({ id: 2, status: 'proposed', proposer_nation: 'A', counter_nation: 'B', title: 'Outgoing offer' }),
  contract({ id: 3, status: 'breached', breached_by: 'B', title: 'Broken rent' }),
  contract({ id: 4, status: 'fulfilled', title: 'Old deal' }),
];

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: 'ok', error: null });
  mockUseGameData.mockReturnValue({
    nationId: 'A',
    contracts: CONTRACTS,
    contractClauses: [{ contract_id: 1, family: 'grant', kind: 'facility_use', from_nation: 'A', to_nation: 'B', subject_kind: 'facility', subject_id: 318 }],
    contractDues: [{
      id: 7, contract_id: 1, clause_id: null, debtor_nation: 'A', creditor_nation: 'B',
      kind: 'pay_treasury', resource: null, amount: 40, percent: null, due_interval: 4,
      status: 'overdue', paid_at: null, created_at: '', paid_amount: 0,
    }],
    gameState: { interval: 5 },
    refresh: vi.fn(),
  });
});

describe('ContractsPanel', () => {
  it('offers the four views and opens on Proposals', () => {
    render(<ContractsPanel />);
    for (const name of ['Proposals', 'Active', 'Payments', 'History']) {
      expect(screen.getByRole('button', { name: new RegExp(name) })).toBeInTheDocument();
    }
    expect(screen.getByText('proposals inbox')).toBeInTheDocument();
  });

  // The form used to sit open beneath the offers, which buried them and made proposing feel like a
  // footnote. It is now the one accented control on the tab, and the offers stay readable.
  it('keeps the propose form behind a New proposal button, and opens it on demand', () => {
    render(<ContractsPanel />);
    expect(screen.queryByText('propose form')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'New proposal' }));
    expect(screen.getByText('propose form')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Close without proposing/ }));
    expect(screen.queryByText('propose form')).not.toBeInTheDocument();
  });

  it('marks the open view for assistive tech, not with colour alone', () => {
    render(<ContractsPanel />);
    expect(screen.getByRole('button', { name: /Proposals/ })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(screen.getByRole('button', { name: /Active/ }));
    expect(screen.getByRole('button', { name: /Active/ })).toHaveAttribute('aria-current', 'page');
  });

  it('lists proposals you sent separately from ones awaiting your answer', () => {
    render(<ContractsPanel />);
    expect(screen.getByRole('heading', { name: /Sent/ })).toBeInTheDocument();
    expect(screen.getByText(/Outgoing offer/)).toBeInTheDocument();
  });

  // "Withdraw" alone read as if it might also apply to a running contract. It cannot: the RPC
  // refuses anything past `proposed` (20261213120000), so the label has to say which it is.
  it('calls the withdrawal a proposal withdrawal, and names the nation for screen readers', async () => {
    rpc.mockResolvedValue({ data: 'Proposal withdrawn.', error: null });
    render(<ContractsPanel />);
    const button = screen.getByRole('button', { name: /Withdraw proposal to / });
    expect(button).toHaveTextContent('Withdraw proposal');

    fireEvent.click(button);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('contract_withdraw_proposal', expect.objectContaining({ p_contract_id: expect.any(Number) })));
  });

  // Active is a LIST first: a nation with eight deals must see which one is in trouble before
  // reading any of them, so the terms stay in the detail until a row is opened.
  it('lists one collapsed row per running contract under Active', () => {
    render(<ContractsPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Active/ }));
    expect(screen.getByRole('button', { name: /Mill lease/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Loan facility #318 to B')).not.toBeInTheDocument();
  });

  it('opens a row into the full contract card, and closes it again', () => {
    render(<ContractsPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Active/ }));
    const row = screen.getByRole('button', { name: /Mill lease/ });

    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Loan facility #318 to B')).toBeInTheDocument();

    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Loan facility #318 to B')).not.toBeInTheDocument();
  });

  it('hands the Payments view to the accountant', () => {
    render(<ContractsPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Payments/ }));
    expect(screen.getByText('accountant ledger')).toBeInTheDocument();
  });

  it('keeps a standing record under History of who has broken deals', () => {
    render(<ContractsPanel />);
    fireEvent.click(screen.getByRole('button', { name: /History/ }));
    expect(screen.getByRole('heading', { name: 'Broken deals' })).toBeInTheDocument();
    expect(screen.getByText(/broke contract #3/)).toBeInTheDocument();
    expect(screen.getByText(/ended in breach/)).toBeInTheDocument();
    expect(screen.getByText(/Old deal/)).toBeInTheDocument();
  });

  it('says so plainly when there is nothing running', () => {
    mockUseGameData.mockReturnValue({
      nationId: 'A', contracts: [], contractClauses: [], contractDues: [],
      gameState: { interval: 5 }, refresh: vi.fn(),
    });
    render(<ContractsPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Active/ }));
    expect(screen.getByText(/No contracts running/)).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = render(<ContractsPanel />);
    expect(await axe(container)).toHaveNoViolations();
  });

  // The sub-line used to offer "a loan, a trade link, or an outright gift". The trade-link template
  // is deliberately not in the form (founder, 2026-12-12), so the line promised something the player
  // would then go looking for and not find.
  it('describes only the proposal types the form actually offers', () => {
    render(<ContractsPanel />);
    // Every option the form offers must appear here, and nothing it does not offer.
    expect(screen.getByText(/let them build on your land/i)).toBeInTheDocument();
    expect(screen.getByText(/open a trade link/i)).toBeInTheDocument();
    expect(screen.queryByText(/outright gift/i)).not.toBeInTheDocument();
  });

  // Paying lives in Payments, where every due across every contract is in one place. The card hands
  // off rather than duplicating the pay flow.
  it('sends you from a contract card to the Payments view', () => {
    render(<ContractsPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Active/ }));
    fireEvent.click(screen.getByRole('button', { name: /Mill lease/ }));
    fireEvent.click(screen.getByRole('button', { name: /Pay 1 treasury payment/ }));
    expect(screen.getByText('accountant ledger')).toBeInTheDocument();
  });
});

