import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));

const rpc = vi.fn();
// `from` used to ignore its argument, so these tests passed whichever table the component read —
// which is how it shipped reading `nation`, a table RLS limits to your own row. The table name is
// now recorded and asserted.
const { from, rows } = vi.hoisted(() => ({
  from: vi.fn(),
  rows: { current: [{ id: 'A' }, { id: 'B' }] as { id: string }[] },
}));
vi.mock('../../supabaseClient', () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    from: (table: string) => {
      from(table);
      return { select: () => Promise.resolve({ data: rows.current, error: null }) };
    },
  },
}));

import ContractPropose from './ContractPropose';
import { useGameData } from '../../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

beforeEach(() => {
  vi.clearAllMocks();
  mockUseGameData.mockReturnValue({
    nationId: 'A',
    facilities: [{ global_id: 9001, facility_type: 'Depot', type_id: 1 }],
    units: [{ global_id: 8001, unit_type: 'Truck', type_id: 1 }],
  });
  rpc.mockResolvedValue({ data: 42, error: null });
  rows.current = [{ id: 'A' }, { id: 'B' }];
});

describe('ContractPropose', () => {
  // THE REGRESSION. `public.nation` carries every nation's treasury/income/points, so its single
  // RLS policy scopes SELECT to `id = your own nation`. Reading it returns exactly one row — your
  // own — which the component then filters out, leaving the picker permanently empty for every
  // player in every game state. `nation_scores` is the narrow view that is actually readable.
  it('reads the nation_scores view, never the RLS-scoped nation table', async () => {
    render(<ContractPropose />);
    await screen.findByRole('option', { name: 'B' });
    expect(from).toHaveBeenCalledWith('nation_scores');
    expect(from).not.toHaveBeenCalledWith('nation');
  });

  // An empty dropdown looks exactly like the bug above. It has to say which it is.
  it('says so when there is genuinely no one to contract with, instead of showing an empty list', async () => {
    rows.current = [{ id: 'A' }];
    render(<ContractPropose />);
    expect(await screen.findByText(/no other nation to contract with/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Counterparty')).toBeDisabled();
  });

  it('loads counterparties (excluding my own nation)', async () => {
    render(<ContractPropose />);
    expect(await screen.findByRole('option', { name: 'B' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'A' })).not.toBeInTheDocument();
  });

  it('submits a Give as a contract_propose call with an ownership_transfer clause', async () => {
    render(<ContractPropose />);
    await screen.findByRole('option', { name: 'B' });
    fireEvent.change(screen.getByLabelText('Counterparty'), { target: { value: 'B' } });
    fireEvent.change(screen.getByLabelText('Piece to sell or gift'), { target: { value: '9001' } });
    fireEvent.click(screen.getByRole('button', { name: /Send proposal/ }));

    await waitFor(() => expect(rpc).toHaveBeenCalledWith('contract_propose', expect.anything()));
    const call = rpc.mock.calls.find((c) => c[0] === 'contract_propose')!;
    expect(call[1].p_counter_nation).toBe('B');
    expect(call[1].p_clauses[0]).toMatchObject({ kind: 'ownership_transfer', from_nation: 'A', to_nation: 'B', subject_id: 9001 });
    expect(await screen.findByRole('status')).toHaveTextContent('Proposal #42 sent to B');
  });

  it('builds loan clauses (facility_use + duration) when the Loan template is chosen', async () => {
    render(<ContractPropose />);
    await screen.findByRole('option', { name: 'B' });
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'loan' } });
    fireEvent.change(screen.getByLabelText('Counterparty'), { target: { value: 'B' } });
    fireEvent.change(screen.getByLabelText('Facility to loan'), { target: { value: '9001' } });
    fireEvent.change(screen.getByLabelText('Payment'), { target: { value: 'none' } });
    fireEvent.click(screen.getByRole('button', { name: /Send proposal/ }));

    await waitFor(() => expect(rpc).toHaveBeenCalledWith('contract_propose', expect.anything()));
    const clauses = rpc.mock.calls.find((c) => c[0] === 'contract_propose')![1].p_clauses;
    expect(clauses.map((x: { kind: string }) => x.kind)).toEqual(['facility_use', 'duration']);
  });

  it('blocks submit until required fields are set', async () => {
    render(<ContractPropose />);
    await screen.findByRole('option', { name: 'B' });
    expect(screen.getByRole('button', { name: /Send proposal/ })).toBeDisabled();
  });

  it('has no axe violations', async () => {
    const { container } = render(<ContractPropose />);
    await screen.findByRole('option', { name: 'B' });
    expect(await axe(container)).toHaveNoViolations();
  });
});

// A player cannot be offered a deal the game cannot then honour: adjacency-link trading has no UI,
// so the template that extends it must not appear in the picker. Guards the 2026-12-12 removal
// against someone re-adding the option without building the feature. See DEFERRED_TODO.md.
describe('ContractPropose — templates on offer', () => {
  it('offers build rights, and a trade link that is disabled until it is earned', () => {
    // The trade link stays in the list on purpose rather than being hidden: a player who wants one
    // should be able to see that it exists and what it takes to unlock it.
    render(<ContractPropose />);
    const select = screen.getByLabelText('Type') as HTMLSelectElement;
    const values = [...select.options].map((o) => o.value);
    expect(values).toContain('give');
    expect(values).toContain('loan');
    expect(values).toContain('build_rights');
    expect(values).toContain('trade_link');
    const link = [...select.options].find((o) => o.value === 'trade_link')!;
    expect(link.disabled).toBe(true); // no counterparty chosen, so nothing has been checked
  });
});
