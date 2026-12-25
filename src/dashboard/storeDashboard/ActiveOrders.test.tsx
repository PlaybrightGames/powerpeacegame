// The orders in production. Founder's rule 1 (2026-12-15): a military unit can be ordered straight
// into a Military Base, so an order now says where it is going when it was sent to a base.
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
// Game time 100.0, frozen (paused): the countdown is read at a fixed moment.
const gameState = { interval: 100, next_interval_time: null, is_active: false, paused_remaining_ms: 60000, interval_length_ms: 60000 };

import { ActiveOrders } from './ActiveOrders';
import { useGameData } from '../../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

const facilities = [
  { global_id: 10, type_id: 1, facility_type: 'Factory', custom_name: null },
  { global_id: 30, type_id: 1, facility_type: 'Military Base', custom_name: 'Fort Ada' },
];

beforeEach(() => {
  mockUseGameData.mockReturnValue({
    facilities,
    gameState,
    orders: [
      { order_id: 1, piece_type: 'Tank', facility_id: 10, build_intervals: 4, ready_at: 102, stalled_remaining: null, nation_id: 'A', deliver_to_base: 30 },
      { order_id: 2, piece_type: 'Truck', facility_id: 10, build_intervals: 1, ready_at: 100.5, stalled_remaining: null, nation_id: 'A', deliver_to_base: null },
      // Sent to a base the nation no longer has: the server delivers it unplaced, so say nothing.
      { order_id: 3, piece_type: 'Corvette', facility_id: 10, build_intervals: 3, ready_at: null, stalled_remaining: 3, nation_id: 'A', deliver_to_base: 99 },
      // Its time has come; the server's next heartbeat delivers it.
      { order_id: 4, piece_type: 'Barn', facility_id: 10, build_intervals: 1, ready_at: 99.5, stalled_remaining: null, nation_id: 'A' },
    ],
  });
});

const cardOf = (piece: string) => screen.getByText(piece).closest('.active-order-card') as HTMLElement;

describe('ActiveOrders', () => {
  it('lists every order until the server delivers it, soonest first', () => {
    render(<ActiveOrders />);
    const names = [...document.querySelectorAll('.active-order-card .card-name')].map((n) => n.textContent);
    expect(names).toEqual(['Barn', 'Truck', 'Tank', 'Corvette']);
  });

  it('counts down on the game clock, in fractions of an interval', () => {
    render(<ActiveOrders />);
    expect(cardOf('Truck')).toHaveTextContent('1/2 interval left');
    expect(cardOf('Tank')).toHaveTextContent('2 intervals left');
    expect(cardOf('Barn')).toHaveTextContent('finishing');
    expect(cardOf('Corvette')).toHaveTextContent('3 intervals left — factory off');
  });

  it('shows how far through its build each order is', () => {
    render(<ActiveOrders />);
    expect(screen.getByRole('progressbar', { name: 'Truck build progress' })).toHaveAttribute('aria-valuenow', '50');
    expect(screen.getByRole('progressbar', { name: 'Tank build progress' })).toHaveAttribute('aria-valuenow', '50');
    expect(screen.getByRole('progressbar', { name: 'Corvette build progress' })).toHaveAttribute('aria-valuenow', '0');
  });

  it('says which base an order goes to when it was sent to one', () => {
    render(<ActiveOrders />);
    expect(cardOf('Tank')).toHaveTextContent('Goes to Fort Ada (Military Base #1) when built');
    expect(cardOf('Truck')).not.toHaveTextContent('Goes to');
    expect(cardOf('Corvette')).not.toHaveTextContent('Goes to');
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<ActiveOrders />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
