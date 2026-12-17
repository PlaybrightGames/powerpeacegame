// Tests for the player-facing notification panel.
//
// Regression 1 (playtest: "Mark as Read/Dismiss buttons"): the button existed but never
// worked. It wrote to `from('Notifications')` while the table is `public.notifications`
// (PostgREST is case-sensitive), and the error was swallowed by a console.error — so
// clicking did nothing, visibly or in the DB.
//
// Regression 2 (same note): there was only ONE action, and it set `is_resolved`, which
// removes the notification entirely. A player had no way to acknowledge something and
// keep it. Read and dismissed are now separate states, so these tests pin which column
// each button writes — swapping them would silently destroy notifications players meant
// to keep.
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../test/axe';

vi.mock('../GameContext', () => ({ useGameData: vi.fn() }));

// Chainable stub of supabase.from(...).update(...).eq(...).select(...) that records
// the patch, so tests can assert WHICH column a button wrote.
const selectResult = vi.fn();
const update = vi.fn();
const from = vi.fn(() => ({
  update: (patch: unknown) => {
    update(patch);
    return {
      eq: vi.fn(() => ({
        select: (...a: unknown[]) => selectResult(...a),
      })),
    };
  },
}));
const rpc = vi.fn();
vi.mock('../supabaseClient', () => ({
  supabase: { from: (...a: unknown[]) => from(...(a as [])), rpc: (...a: unknown[]) => rpc(...a) },
}));

import { NotificationWindow } from './NotificationWindow';
import { useGameData } from '../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

function notification(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    created_at: '2026-08-17T10:00:00.000Z',
    header: 'Shipment arrived',
    body: 'Your steel shipment has landed.',
    receiving_nation: 'A',
    is_admin: false,
    is_resolved: false,
    is_read: false,
    ...overrides,
  };
}

beforeEach(() => {
  from.mockClear();
  update.mockClear();
  selectResult.mockReset();
  selectResult.mockResolvedValue({ data: [{ id: 1 }], error: null });
  mockUseGameData.mockReturnValue({
    notifications: [notification()],
    profile: { role: 'Player' },
    nationId: 'A',
  });
});

describe('NotificationWindow', () => {
  // Founder, 2026-12-17: an admin viewing nation B saw "Resource Shortage: A" — the host's copy.
  it('regression: an admin viewing a nation sees only that nation\'s, not host notices or another nation\'s', () => {
    mockUseGameData.mockReturnValue({
      notifications: [
        notification({ id: 1, header: 'Combat Report', receiving_nation: 'B' }),
        notification({ id: 2, header: 'Resource Shortage: A', receiving_nation: null, is_admin: true }),
        notification({ id: 3, header: 'Resource Shortage: A', receiving_nation: 'A' }),
      ],
      profile: { role: 'Admin' },
      nationId: 'B',
    });
    render(<NotificationWindow onClose={vi.fn()} />);
    expect(screen.getByText('Notifications (1 unread of 1)')).toBeInTheDocument();
    expect(screen.getByText('Combat Report')).toBeInTheDocument();
    expect(screen.queryByText('Resource Shortage: A')).not.toBeInTheDocument();
  });

  it('lists undismissed notifications for the player nation with an unread count', () => {
    render(<NotificationWindow onClose={vi.fn()} />);
    expect(screen.getByText('Notifications (1 unread of 1)')).toBeInTheDocument();
    expect(screen.getByText('Shipment arrived')).toBeInTheDocument();
  });

  it('hides dismissed notifications and other nations notifications', () => {
    mockUseGameData.mockReturnValue({
      notifications: [
        notification({ id: 1, is_resolved: true }),
        notification({ id: 2, receiving_nation: 'B', header: 'Not mine' }),
      ],
      profile: { role: 'Player' },
      nationId: 'A',
    });
    render(<NotificationWindow onClose={vi.fn()} />);
    expect(screen.getByText('No new notifications')).toBeInTheDocument();
  });

  it('still lists an already-read notification, marked as read', () => {
    mockUseGameData.mockReturnValue({
      notifications: [notification({ is_read: true })],
      profile: { role: 'Player' },
      nationId: 'A',
    });
    render(<NotificationWindow onClose={vi.fn()} />);

    // The whole point of the new state: reading does not make it disappear.
    expect(screen.getByText('Shipment arrived')).toBeInTheDocument();
    expect(screen.getByText('Notifications (0 unread of 1)')).toBeInTheDocument();
    expect(screen.getByText('Read')).toBeInTheDocument();
    // Nothing left to mark, so that action is gone; dismiss remains available.
    expect(screen.queryByRole('button', { name: /Mark as read:/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Dismiss:/ })).toBeInTheDocument();
  });

  it('Mark as Read writes is_read to the lowercase table and KEEPS the notification', async () => {
    const user = userEvent.setup();
    render(<NotificationWindow onClose={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /Mark as read: Shipment arrived/ }));

    // Regression: capital-N `Notifications` does not exist in PostgREST.
    expect(from).toHaveBeenCalledWith('notifications');
    expect(update).toHaveBeenCalledWith({ is_read: true });
    await waitFor(() => expect(screen.getByText('Notifications (0 unread of 1)')).toBeInTheDocument());
    // Read, not gone.
    expect(screen.getByText('Shipment arrived')).toBeInTheDocument();
  });

  it('Dismiss writes is_resolved and removes the notification', async () => {
    const user = userEvent.setup();
    render(<NotificationWindow onClose={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /Dismiss: Shipment arrived/ }));

    expect(update).toHaveBeenCalledWith({ is_resolved: true });
    await waitFor(() => expect(screen.getByText('No new notifications')).toBeInTheDocument());
  });

  it('marks every unread notification when "Mark all read" is used', async () => {
    mockUseGameData.mockReturnValue({
      notifications: [notification({ id: 1 }), notification({ id: 2, header: 'Second' })],
      profile: { role: 'Player' },
      nationId: 'A',
    });
    selectResult.mockResolvedValue({ data: [{ id: 1 }], error: null });
    const user = userEvent.setup();
    render(<NotificationWindow onClose={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'Mark all read' }));

    await waitFor(() => expect(screen.getByText('Notifications (0 unread of 2)')).toBeInTheDocument());
    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledWith({ is_read: true });
  });

  it('shows an error and restores unread state when the write fails', async () => {
    selectResult.mockResolvedValue({ data: null, error: { message: 'network down' } });
    const user = userEvent.setup();
    render(<NotificationWindow onClose={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /Mark as read: Shipment arrived/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('network down');
    // Rolled back — still unread rather than silently marked.
    expect(screen.getByText('Notifications (1 unread of 1)')).toBeInTheDocument();
  });

  it('treats an RLS-blocked no-op dismiss as a failure', async () => {
    // RLS rejection returns zero rows and NO error, which used to read as success.
    selectResult.mockResolvedValue({ data: [], error: null });
    const user = userEvent.setup();
    render(<NotificationWindow onClose={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /Dismiss: Shipment arrived/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/permission/i);
    expect(screen.getByText('Shipment arrived')).toBeInTheDocument();
  });

  it('calls onClose from the close button', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<NotificationWindow onClose={onClose} />);

    await user.click(screen.getByRole('button', { name: 'Close notifications' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<NotificationWindow onClose={vi.fn()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

// Founder, 2026-12-15 (Q2): an attack's damage lands at once, "but in the victims notification it can
// still show a dispute option". The full-screen Accept/Dispute gate is gone; the attacks on the
// player's pieces are listed here, first, each with Dispute.
describe('NotificationWindow attacks on your pieces', () => {
  const attacked = () =>
    mockUseGameData.mockReturnValue({
      notifications: [notification({ header: 'Your Tank #3 was attacked', body: 'Nation B hit it for 25.' })],
      profile: { role: 'Player' },
      nationId: 'A',
      combat: [
        {
          id: 9, aggressor_nation: 'B', victim_nation: 'A', aggressor_piece: 70, victim_unit: 3,
          victim_facility: null, victim_settlement: null, is_resolved: true, is_disputed: false,
          aggressor_label: 'Bomber #2', damage: 25,
        },
      ],
      units: [{ global_id: 3, unit_type: 'Tank', type_id: 3, custom_name: null }],
      facilities: [],
      settlements: [],
      refresh: vi.fn(),
    });

  it('lists the attacks above the messages, each with Dispute', async () => {
    attacked();
    rpc.mockResolvedValue({ data: 'SUCCESS: Disputed.', error: null });
    const user = userEvent.setup();
    render(<NotificationWindow onClose={vi.fn()} />);

    const heading = screen.getByRole('heading', { name: 'Attacks on your pieces' });
    const message = screen.getByText('Your Tank #3 was attacked');
    expect(heading.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /^Dispute: Nation B's Bomber #2 hit your Tank #3/ }));
    await user.click(screen.getByRole('button', { name: 'Send dispute' }));
    expect(rpc).toHaveBeenCalledWith('dispute_attack', { p_exchange_id: 9, p_reason: null });
  });

  it('shows no attack section when nothing has been attacked', () => {
    render(<NotificationWindow onClose={vi.fn()} />);
    expect(screen.queryByRole('heading', { name: 'Attacks on your pieces' })).not.toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations with attacks listed', async () => {
    attacked();
    const { container } = render(<NotificationWindow onClose={vi.fn()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
