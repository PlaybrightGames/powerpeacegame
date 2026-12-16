// The military panel's layout. The two unit tables used to sit in a wrapping flex ROW, so the
// dormant table landed BESIDE the active one on a wide screen and below it on a narrow one.
// "Move dormant units to be under active combat units no matter the screen size"
// (founder, 2026-12-03).
//
// jsdom does no layout, so a test cannot watch them stack. What it can pin is the two things that
// decide it: the container is a column, and the panels come in order in the document.
//
// Founder's military rules (2026-12-15): the old "Dormant Units" table became the units in your
// Military Bases (dormant or activated, base by base). Turning a Worker into Troops moved to the
// Store's Troops card (founder, 2026-12-16 — R2-8), so it is not on this screen any more.
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('./ActiveUnitTable', () => ({ ActiveUnitsTable: () => <div>Active units table</div> }));
vi.mock('./BaseStorage', () => ({ BaseStorage: () => <div>Base storage panel</div> }));
vi.mock('./IncomingMissiles', () => ({ IncomingMissiles: () => <div>Incoming missiles panel</div> }));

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

  it('puts incoming missiles first, then the active units, then the bases', () => {
    mockUseGameData.mockReturnValue(context());
    render(<MilitaryDashboard />);
    // MILITARY_DESIGN.md §5.2 E2: the military dashboard lists incoming missiles too. First, because
    // it is the one panel with a clock on it.
    const incoming = screen.getByText('Incoming missiles panel');
    const active = screen.getByText('Active units table');
    expect(incoming.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const bases = screen.getByText('Base storage panel');
    // DOCUMENT_POSITION_FOLLOWING: the second node comes later in the document than the first.
    expect(active.compareDocumentPosition(bases) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('no longer offers to convert Workers: that is the Store’s Troops card now', () => {
    mockUseGameData.mockReturnValue(context());
    render(<MilitaryDashboard />);
    expect(screen.queryByText(/Convert Workers/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Convert to 2 Troops/ })).not.toBeInTheDocument();
  });

  it('says so when there are no units, instead of rendering empty tables', () => {
    mockUseGameData.mockReturnValue(context({ units: null }));
    render(<MilitaryDashboard />);
    expect(screen.getByText('No units data found.')).toBeInTheDocument();
    expect(screen.getByText('No military base data found.')).toBeInTheDocument();
    expect(screen.queryByText('Active units table')).not.toBeInTheDocument();
    expect(screen.queryByText('Incoming missiles panel')).not.toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    mockUseGameData.mockReturnValue(context());
    const { container } = render(<MilitaryDashboard />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
