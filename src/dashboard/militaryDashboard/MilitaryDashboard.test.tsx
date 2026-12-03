// The military panel's layout. The two unit tables used to sit in a wrapping flex ROW, so the
// dormant table landed BESIDE the active one on a wide screen and below it on a narrow one.
// "Move dormant units to be under active combat units no matter the screen size"
// (founder, 2026-12-03).
//
// jsdom does no layout, so a test cannot watch them stack. What it can pin is the two things that
// decide it: the container is a column, and dormant comes after active in the document.
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('./ActiveUnitTable', () => ({ ActiveUnitsTable: () => <div>Active units table</div> }));
vi.mock('./DormantUnitTable', () => ({ DormantUnitsTable: () => <div>Dormant units table</div> }));

import MilitaryDashboard from './MilitaryDashboard';
import { useGameData } from '../../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

const context = (over: Record<string, unknown> = {}) => ({
  facilities: [], settlements: [], shipments: [],
  units: [{ global_id: 1 }],
  ...over,
});

describe('MilitaryDashboard', () => {
  it('stacks the tables rather than letting them sit side by side', () => {
    mockUseGameData.mockReturnValue(context());
    render(<MilitaryDashboard />);
    // A row that wraps puts dormant beside active whenever the window happens to be wide enough.
    expect(screen.getByRole('main')).toHaveStyle({ flexDirection: 'column' });
  });

  it('puts dormant units after the active ones, not before', () => {
    mockUseGameData.mockReturnValue(context());
    render(<MilitaryDashboard />);
    const active = screen.getByText('Active units table');
    const dormant = screen.getByText('Dormant units table');
    // DOCUMENT_POSITION_FOLLOWING: dormant comes later in the document than active.
    expect(active.compareDocumentPosition(dormant) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says so when there are no units, instead of rendering empty tables', () => {
    mockUseGameData.mockReturnValue(context({ units: null }));
    render(<MilitaryDashboard />);
    expect(screen.getByText('No units data found.')).toBeInTheDocument();
    expect(screen.getByText('No dormant unit data found.')).toBeInTheDocument();
    expect(screen.queryByText('Active units table')).not.toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    mockUseGameData.mockReturnValue(context());
    const { container } = render(<MilitaryDashboard />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
