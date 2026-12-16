// "Attacks on your pieces" in the notification window: where the victim of an attack can still
// DISPUTE it (founder, 2026-12-15, Q2: "damage is done at once, but in the victims notification it
// can still show a dispute option"). It replaces the full-screen Accept/Dispute gate (CombatAlert).
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../test/axe';

vi.mock('../GameContext', () => ({ useGameData: vi.fn() }));
const rpc = vi.fn();
vi.mock('../supabaseClient', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { AttackNotices, ATTACKS_SHOWN } from './AttackNotices';
import { ATTACK_RECORDS_READ } from './attackRecords';
import { useGameData } from '../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

function exchange(over: Record<string, unknown> = {}) {
  return {
    id: 1,
    aggressor_nation: 'B',
    victim_nation: 'A',
    aggressor_piece: 70,
    victim_unit: 3,
    victim_facility: null,
    victim_settlement: null,
    is_resolved: true,
    is_disputed: false,
    aggressor_label: 'Bomber #2',
    damage: 25,
    created_at: '2026-12-15T10:00:00Z',
    ...over,
  };
}

const refresh = vi.fn();
const context = (over: Record<string, unknown> = {}) => ({
  nationId: 'A',
  combat: [exchange()],
  units: [{ global_id: 3, unit_type: 'Tank', type_id: 3, custom_name: null }],
  facilities: [],
  settlements: [],
  refresh,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: 'SUCCESS: Disputed. The host has been told.', error: null });
  mockUseGameData.mockReturnValue(context());
});

describe('AttackNotices', () => {
  it('shows nothing — not even its heading — while no attack has hit the nation', () => {
    mockUseGameData.mockReturnValue(context({ combat: [exchange({ victim_nation: 'B', aggressor_nation: 'A' })] }));
    const { container } = render(<AttackNotices />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lists each attack on your pieces, newest first, and says the damage is already done', () => {
    mockUseGameData.mockReturnValue(
      context({
        combat: [
          exchange({ id: 1 }),
          exchange({ id: 2, aggressor_label: 'ICBM', damage: 100, victim_unit: null }),
          exchange({ id: 3, aggressor_label: 'Cruise Missile', damage: 25, victim_unit: null, victim_label: 'Truck #4' }),
        ],
      }),
    );
    render(<AttackNotices />);
    expect(screen.getByRole('heading', { name: 'Attacks on your pieces' })).toBeInTheDocument();
    expect(screen.getByText(/The damage has already been done/)).toBeInTheDocument();
    const items = screen.getAllByRole('listitem');
    // A destroyed piece is named by the label its record kept (F10), when it kept one.
    expect(items[0]).toHaveTextContent("Nation B's Cruise Missile hit your Truck #4 (since destroyed) for 25 damage.");
    expect(items[1]).toHaveTextContent("Nation B's ICBM hit one of your pieces (since destroyed) for 100 damage.");
    expect(items[2]).toHaveTextContent("Nation B's Bomber #2 hit your Tank #3 for 25 damage.");
  });

  it('there is no Accept: nothing waits for the victim any more', () => {
    render(<AttackNotices />);
    expect(screen.queryByRole('button', { name: /accept/i })).not.toBeInTheDocument();
  });

  it('sends a dispute with the reason given, through dispute_attack, and marks it disputed', async () => {
    const user = userEvent.setup();
    render(<AttackNotices />);

    const open = screen.getByRole('button', { name: /^Dispute: Nation B's Bomber #2/ });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    await user.click(open);
    expect(open).toHaveAttribute('aria-expanded', 'true');
    await user.type(screen.getByLabelText('What was wrong with it? (optional)'), '  It was out of range  ');
    await user.click(screen.getByRole('button', { name: 'Send dispute' }));

    expect(rpc).toHaveBeenCalledWith('dispute_attack', { p_exchange_id: 1, p_reason: 'It was out of range' });
    expect(await screen.findByText('Disputed — the host has been told.')).toBeInTheDocument();
    // The server's own sentence, without its SUCCESS marker.
    expect(screen.getByRole('status')).toHaveTextContent('Disputed. The host has been told.');
    expect(screen.queryByRole('button', { name: /^Dispute:/ })).not.toBeInTheDocument();
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  it('sends no reason at all when none is given', async () => {
    const user = userEvent.setup();
    render(<AttackNotices />);
    await user.click(screen.getByRole('button', { name: /^Dispute:/ }));
    await user.click(screen.getByRole('button', { name: 'Send dispute' }));
    expect(rpc).toHaveBeenCalledWith('dispute_attack', { p_exchange_id: 1, p_reason: null });
  });

  it("shows a refusal in the server's words and leaves the attack disputable", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'This attack was already disputed.' } });
    const user = userEvent.setup();
    render(<AttackNotices />);
    await user.click(screen.getByRole('button', { name: /^Dispute:/ }));
    await user.click(screen.getByRole('button', { name: 'Send dispute' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Error: This attack was already disputed.');
    expect(screen.getByRole('button', { name: 'Send dispute' })).toBeEnabled();
    expect(screen.queryByText('Disputed — the host has been told.')).not.toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('cancelling closes the form without sending anything', async () => {
    const user = userEvent.setup();
    render(<AttackNotices />);
    await user.click(screen.getByRole('button', { name: /^Dispute:/ }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('What was wrong with it? (optional)')).not.toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('shows an attack already disputed as such, with no button', () => {
    mockUseGameData.mockReturnValue(context({ combat: [exchange({ is_disputed: true })] }));
    render(<AttackNotices />);
    expect(screen.getByText('Disputed — the host has been told.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Dispute:/ })).not.toBeInTheDocument();
  });

  it(`shows the latest ${ATTACKS_SHOWN}, and the rest on request`, async () => {
    const many = Array.from({ length: ATTACKS_SHOWN + 2 }, (_, i) => exchange({ id: i + 1, damage: i + 1 }));
    mockUseGameData.mockReturnValue(context({ combat: many }));
    const user = userEvent.setup();
    render(<AttackNotices />);

    const list = screen.getByRole('list');
    expect(within(list).getAllByRole('listitem')).toHaveLength(ATTACKS_SHOWN);
    const more = screen.getByRole('button', { name: `Show all ${ATTACKS_SHOWN + 2} attacks` });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(within(list).getAllByRole('listitem')).toHaveLength(ATTACKS_SHOWN + 2);
    expect(screen.getByRole('button', { name: 'Show only the latest' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('when as many attacks as the game reads are listed, it does not claim they are all of them', () => {
    const many = Array.from({ length: ATTACK_RECORDS_READ }, (_, i) => exchange({ id: i + 1 }));
    mockUseGameData.mockReturnValue(context({ combat: many }));
    render(<AttackNotices />);
    expect(screen.getByRole('button', { name: `Show the latest ${ATTACK_RECORDS_READ} attacks` })).toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations (listed)', async () => {
    const { container } = render(<AttackNotices />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no WCAG A/AA accessibility violations (dispute form open, then refused)', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'Only the victim can dispute an attack.' } });
    const user = userEvent.setup();
    const { container } = render(<AttackNotices />);
    await user.click(screen.getByRole('button', { name: /^Dispute:/ }));
    expect(await axe(container)).toHaveNoViolations();
    await user.click(screen.getByRole('button', { name: 'Send dispute' }));
    await screen.findByRole('alert');
    expect(await axe(container)).toHaveNoViolations();
  });
});
