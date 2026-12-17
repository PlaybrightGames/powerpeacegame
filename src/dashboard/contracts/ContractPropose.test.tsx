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

// REGRESSION (review of Phase A): the pickers listed every piece, and apply_ownership_transfer
// refuses some of them (D12) — so a player could propose a deal that fails the moment it is
// accepted. A unit goes only on the board or not placed yet; a base holding stored units goes nowhere.
describe('ContractPropose — only pieces that can change hands', () => {
  const optionTexts = (label: string) =>
    [...(screen.getByLabelText(label) as HTMLSelectElement).options].map((o) => o.textContent);

  beforeEach(() => {
    mockUseGameData.mockReturnValue({
      nationId: 'A',
      facilities: [
        { global_id: 9001, facility_type: 'Depot', type_id: 1 },
        { global_id: 9002, facility_type: 'Military Base', type_id: 1 }, // holds Tank #3
        { global_id: 9003, facility_type: 'Military Base', type_id: 2 }, // empty
      ],
      units: [
        { global_id: 8001, unit_type: 'Truck', type_id: 1, q: 4, inactive_facility: null, hosting: null, is_active: true },
        { global_id: 8002, unit_type: 'Truck', type_id: 2, q: null, inactive_facility: null, hosting: null, is_active: true },
        { global_id: 8003, unit_type: 'Tank', type_id: 3, q: null, inactive_facility: 9002, hosting: null, is_active: true },
        { global_id: 8004, unit_type: 'Tank', type_id: 4, q: null, inactive_facility: 9002, hosting: null, is_active: false },
        { global_id: 8005, unit_type: 'Cruise Missile', type_id: 5, q: null, inactive_facility: null, hosting: 'attachment', is_active: true },
        { global_id: 8006, unit_type: 'ICBM', type_id: 6, q: null, inactive_facility: null, hosting: 'cargo', is_active: true },
      ],
    });
  });

  it('gives only units on the board or not placed yet, and says how many are left out', async () => {
    render(<ContractPropose />);
    await screen.findByRole('option', { name: 'B' });
    fireEvent.change(screen.getByLabelText('Piece type'), { target: { value: 'unit' } });
    expect(optionTexts('Piece to sell or gift')).toEqual(['Select…', 'Truck #1', 'Truck #2']);
    expect(screen.getByLabelText('Piece to sell or gift')).toHaveAccessibleDescription(
      '4 not listed: a unit in a Military Base, attached to another piece or aboard a carrier cannot change hands on its own.',
    );
  });

  // Founder, 2026-12-16 (R2-7): a group of Troops is one piece, named with its size.
  it('names a group of Troops with its size', async () => {
    mockUseGameData.mockReturnValue({
      nationId: 'A',
      facilities: [],
      units: [{ global_id: 8010, unit_type: 'Troops', type_id: 3, group_size: 4, q: 2, inactive_facility: null, hosting: null, is_active: true }],
    });
    render(<ContractPropose />);
    await screen.findByRole('option', { name: 'B' });
    fireEvent.change(screen.getByLabelText('Piece type'), { target: { value: 'unit' } });
    expect(optionTexts('Piece to sell or gift')).toEqual(['Select…', 'Troops #3 ×4']);
  });

  it('gives no base that still holds stored units', async () => {
    render(<ContractPropose />);
    await screen.findByRole('option', { name: 'B' });
    expect(optionTexts('Piece to sell or gift')).toEqual(['Select…', 'Depot #1', 'Military Base #2']);
    expect(screen.getByLabelText('Piece to sell or gift')).toHaveAccessibleDescription(
      '1 not listed: a Military Base cannot change hands while it holds stored units.',
    );
  });

  it('loans no base that still holds stored units', async () => {
    render(<ContractPropose />);
    await screen.findByRole('option', { name: 'B' });
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'loan' } });
    expect(optionTexts('Facility to loan')).toEqual(['Select…', 'Depot #1', 'Military Base #2']);
    expect(screen.getByLabelText('Facility to loan')).toHaveAccessibleDescription(
      '1 not listed: a Military Base cannot be loaned while it holds stored units.',
    );
  });

  it('says nothing when nothing is left out', async () => {
    mockUseGameData.mockReturnValue({
      nationId: 'A',
      facilities: [{ global_id: 9001, facility_type: 'Depot', type_id: 1 }],
      units: [{ global_id: 8001, unit_type: 'Truck', type_id: 1, q: 4, inactive_facility: null, hosting: null, is_active: true }],
    });
    render(<ContractPropose />);
    await screen.findByRole('option', { name: 'B' });
    expect(screen.queryByText(/not listed/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Piece to sell or gift')).not.toHaveAttribute('aria-describedby');
  });

  it('has no axe violations with pieces left out, on either picker', async () => {
    const { container } = render(<ContractPropose />);
    await screen.findByRole('option', { name: 'B' });
    expect(await axe(container)).toHaveNoViolations();
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'loan' } });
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

// Founder, 2026-12-17: "the planet select should not be an option, nor should the cell since they
// have no knowledge of the numbering of the cells."
describe('ContractPropose — build rights', () => {
  it('regression: asks for no planet and no cell', () => {
    render(<ContractPropose />);
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'build_rights' } });
    expect(screen.getByText(/They may build once on any of your land/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Planet')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Cell q/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Cell r/)).not.toBeInTheDocument();
  });
});

// Founder, 2026-12-17: "the contract should actually come from the requesting nation, so they can
// choose their own piece to include in the contract" — the right covers only that piece, and the
// builder may offer to pay.
describe('ContractPropose — asking to build on their land', () => {
  beforeEach(() => {
    mockUseGameData.mockReturnValue({
      nationId: 'A',
      facilities: [
        { global_id: 9001, facility_type: 'Depot', type_id: 1, planet_id: 'p1' },        // already built
        { global_id: 9002, facility_type: 'Oxygen Condenser', type_id: 2, planet_id: null },
      ],
      units: [],
    });
  });

  it('offers only facilities not yet on the board, and sends a grant from them to me naming it, with my payment', async () => {
    render(<ContractPropose />);
    await screen.findByRole('option', { name: 'B' });
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'build_request' } });
    fireEvent.change(screen.getByLabelText('Counterparty'), { target: { value: 'B' } });
    const picker = screen.getByLabelText('Facility to build on their land') as HTMLSelectElement;
    expect([...picker.options].map((o) => o.textContent)).toEqual(['Select…', 'Oxygen Condenser #2']);
    fireEvent.change(picker, { target: { value: '9002' } });
    fireEvent.click(screen.getByLabelText(/I pay them/));
    fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: /Send proposal/ }));

    await waitFor(() => expect(rpc).toHaveBeenCalledWith('contract_propose', expect.anything()));
    const call = rpc.mock.calls.find((c) => c[0] === 'contract_propose')!;
    expect(call[1].p_clauses).toEqual([
      { family: 'grant', kind: 'build_rights', from_nation: 'B', to_nation: 'A', subject_kind: 'facility', subject_id: 9002, params: {} },
      expect.objectContaining({ kind: 'pay_treasury', from_nation: 'A', to_nation: 'B', amount: 30 }),
    ]);
  });

  it('has no axe violations', async () => {
    const { container } = render(<ContractPropose />);
    await screen.findByRole('option', { name: 'B' });
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'build_request' } });
    expect(await axe(container)).toHaveNoViolations();
  });
});
