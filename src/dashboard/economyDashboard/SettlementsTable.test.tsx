// Founder, 2026-12-17: "hide the create/deliver shipment from everywhere on dashboard (facility cards
// and settlement cards have it), only the board should show this option".
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: vi.fn() } }));

import { useGameData } from '../../GameContext';
import { SettlementsTable } from './SettlementsTable';

const mockUseGameData = useGameData as unknown as Mock;

beforeEach(() => {
  mockUseGameData.mockReturnValue({
    settlements: [
      { global_id: 1, type_id: 1, settlement_type: 'City', name: 'Ada', health: 80, owner_nation: 'A', food: 12, food_cr: 3 },
    ],
    shipmentItems: [],
    facilities: [],
  });
});

describe('SettlementsTable', () => {
  it('shows the settlement without any Ship or Deliver button', () => {
    render(<SettlementsTable />);
    expect(screen.getByText('Ada')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^ship$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^deliver$/i })).toBeNull();
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<SettlementsTable />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
