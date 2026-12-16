// The orders in production. Founder's rule 1 (2026-12-15): a military unit can be ordered straight
// into a Military Base, so an order now says where it is going when it was sent to a base.
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));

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
    orders: [
      { order_id: 1, piece_type: 'Tank', facility_id: 10, intervals_remaining: 2, nation_id: 'A', deliver_to_base: 30 },
      { order_id: 2, piece_type: 'Truck', facility_id: 10, intervals_remaining: 1, nation_id: 'A', deliver_to_base: null },
      // Sent to a base the nation no longer has: the server delivers it unplaced, so say nothing.
      { order_id: 3, piece_type: 'Corvette', facility_id: 10, intervals_remaining: 3, nation_id: 'A', deliver_to_base: 99 },
      { order_id: 4, piece_type: 'Barn', facility_id: 10, intervals_remaining: 0, nation_id: 'A' },
    ],
  });
});

const cardOf = (piece: string) => screen.getByText(piece).closest('.active-order-card') as HTMLElement;

describe('ActiveOrders', () => {
  it('lists only orders still in production, soonest first', () => {
    render(<ActiveOrders />);
    expect(screen.queryByText('Barn')).not.toBeInTheDocument();
    const names = [...document.querySelectorAll('.active-order-card .card-name')].map((n) => n.textContent);
    expect(names).toEqual(['Truck', 'Tank', 'Corvette']);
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
