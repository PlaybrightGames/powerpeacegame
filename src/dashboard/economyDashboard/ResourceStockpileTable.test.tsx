// ResourceStockpileTable: national reserves, and the same broken down by location.
//
// Regression (lint: react-hooks/static-components): the grid component used to be
// declared INSIDE ResourceStockpileTable, so each render made a new component type and
// React threw away and rebuilt every grid — on every game-data refresh. The DOM must now
// survive a re-render and only its numbers change.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));

import { ResourceStockpileTable } from './ResourceStockpileTable';
import { useGameData } from '../../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

const gameData = (steel = 10) => ({
  nation: { Treasury: 500 },
  settlements: [{ name: 'Aurora', Steel: steel }],
  facilities: [{ global_id: 60, facility_type: 'Iron Mine', type_id: 3, Steel: 5 }],
});

beforeEach(() => {
  vi.clearAllMocks();
  mockUseGameData.mockReturnValue(gameData());
});

describe('ResourceStockpileTable', () => {
  it('updates the totals in place instead of rebuilding the grid', () => {
    const { rerender } = render(<ResourceStockpileTable />);
    const steelRow = screen.getByText('Steel').closest('.resource-item');
    expect(steelRow).toHaveTextContent('15');

    mockUseGameData.mockReturnValue(gameData(20));
    rerender(<ResourceStockpileTable />);

    const after = screen.getByText('Steel').closest('.resource-item');
    expect(after).toBe(steelRow);
    expect(after).toHaveTextContent('25');
  });

  it('lists each location with what it holds', async () => {
    const user = userEvent.setup();
    render(<ResourceStockpileTable />);
    await user.click(screen.getByRole('button', { name: 'By Location' }));

    expect(screen.getByText('Aurora')).toBeInTheDocument();
    expect(screen.getByText('Iron Mine # 3')).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = render(<ResourceStockpileTable />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
