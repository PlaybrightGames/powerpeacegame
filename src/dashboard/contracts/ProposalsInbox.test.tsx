import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
const rpc = vi.fn();
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import ProposalsInbox from './ProposalsInbox';
import { useGameData } from '../../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

// A owns nation 'A'. One proposal to A (from B), one A proposed to C (should NOT appear), one already active.
const CONTRACTS = [
  { id: 1, proposer_nation: 'B', counter_nation: 'A', status: 'proposed', title: 'Loan' },
  { id: 2, proposer_nation: 'A', counter_nation: 'C', status: 'proposed', title: 'My outgoing' },
  { id: 3, proposer_nation: 'B', counter_nation: 'A', status: 'active', title: 'Already active' },
];
const CLAUSES = [
  { contract_id: 1, family: 'grant', kind: 'facility_use', to_nation: 'A', subject_id: 9001 },
  { contract_id: 1, family: 'obligation', kind: 'pay_treasury', from_nation: 'A', to_nation: 'B', amount: 50, schedule: 'upfront' },
];

beforeEach(() => {
  vi.clearAllMocks();
  mockUseGameData.mockReturnValue({ nationId: 'A', contracts: CONTRACTS, contractClauses: CLAUSES });
  rpc.mockResolvedValue({ data: 'Contract accepted.', error: null });
});

describe('ProposalsInbox', () => {
  it('shows only proposals awaiting me (incoming + proposed), with clause summaries', () => {
    render(<ProposalsInbox />);
    expect(screen.getByText(/proposes/)).toBeInTheDocument();
    expect(screen.getByText(/Loan facility #9001 to A/)).toBeInTheDocument();
    expect(screen.getByText(/A pays B 50 treasury/)).toBeInTheDocument();
    // outgoing (#2) and already-active (#3) must not appear
    expect(screen.queryByText(/My outgoing/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Already active/)).not.toBeInTheDocument();
  });

  it('accepts a proposal via contract_accept and then hides it', async () => {
    render(<ProposalsInbox />);
    fireEvent.click(screen.getByRole('button', { name: /^Accept/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('contract_accept', { p_contract_id: 1 }));
    await waitFor(() => expect(screen.queryByText(/proposes/)).not.toBeInTheDocument());
  });

  it('declines via contract_decline', async () => {
    render(<ProposalsInbox />);
    fireEvent.click(screen.getByRole('button', { name: /^Decline/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('contract_decline', { p_contract_id: 1 }));
  });

  it('renders nothing when there are no proposals awaiting me', () => {
    mockUseGameData.mockReturnValue({ nationId: 'A', contracts: [], contractClauses: [] });
    const { container } = render(<ProposalsInbox />);
    expect(container).toBeEmptyDOMElement();
  });

  it('has no axe violations', async () => {
    const { container } = render(<ProposalsInbox />);
    expect(await axe(container)).toHaveNoViolations();
  });

  // With several proposals listed, a screen reader reading "Accept, button" four times cannot tell
  // which offer is which. The accessible name has to carry the nation.
  it('names the proposing nation in each button, not just "Accept"', () => {
    render(<ProposalsInbox />);
    expect(screen.getByRole('button', { name: /Accept the proposal from B/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Decline the proposal from B/ })).toBeInTheDocument();
  });
});
