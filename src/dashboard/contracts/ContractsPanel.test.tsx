import { render, screen, fireEvent } from '@testing-library/react';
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
    contractDues: [],
    gameState: { interval: 5 },
    refresh: vi.fn(),
  });
});

describe('ContractsPanel', () => {
  it('offers the four views and opens on Proposals', () => {
    render(<ContractsPanel />);
    for (const name of ['Proposals', 'Active', 'Ledger', 'History']) {
      expect(screen.getByRole('button', { name: new RegExp(name) })).toBeInTheDocument();
    }
    expect(screen.getByText('proposals inbox')).toBeInTheDocument();
    expect(screen.getByText('propose form')).toBeInTheDocument();
  });

  it('marks the open view for assistive tech, not with colour alone', () => {
    render(<ContractsPanel />);
    expect(screen.getByRole('button', { name: /Proposals/ })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(screen.getByRole('button', { name: /Active/ }));
    expect(screen.getByRole('button', { name: /Active/ })).toHaveAttribute('aria-current', 'page');
  });

  it('lists proposals you sent separately from ones awaiting your answer', () => {
    render(<ContractsPanel />);
    expect(screen.getByRole('heading', { name: 'Awaiting their answer' })).toBeInTheDocument();
    expect(screen.getByText(/Outgoing offer/)).toBeInTheDocument();
  });

  it('shows a card per running contract under Active', () => {
    render(<ContractsPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Active/ }));
    expect(screen.getByRole('heading', { name: 'Mill lease' })).toBeInTheDocument();
    expect(screen.getByText('Loan facility #318 to B')).toBeInTheDocument();
  });

  it('hands the Ledger view to the accountant', () => {
    render(<ContractsPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Ledger/ }));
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
});
