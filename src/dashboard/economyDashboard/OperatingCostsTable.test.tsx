// The Economy screen's Operating Costs card: what leaves the treasury each interval.
//
// Regression (review, 2026-12-16): a group of Troops or Space Fighters is billed once per member by
// the server (process_treasury_debt × group_size, R2-7), but this card charged it once — a nation
// with groups saw a smaller bill than it paid.
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));

import { OperatingCostsTable } from './OperatingCostsTable';
import { useGameData } from '../../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

const gameData = (over: Record<string, unknown> = {}) => ({
  units: [
    { global_id: 1, unit_type: 'Troops', type_id: 1, is_active: true, group_size: 4 },
    { global_id: 2, unit_type: 'Troops', type_id: 2, is_active: false, group_size: 2 },
  ],
  facilities: [
    { global_id: 10, facility_type: 'Farm', type_id: 1, is_active: true },
    { global_id: 11, facility_type: 'Farm', type_id: 2, is_active: false },
  ],
  unitTypes: [{ unit_type: 'Troops', oc_interval: 10000 }],
  facilityTypes: [{ facility_type: 'Farm', oc_interval: 2000 }],
  ...over,
});

/** The amount shown after a label ("Units:" → "$40,000"). */
const amountAfter = (label: string) => screen.getByText(label).nextElementSibling?.textContent;

beforeEach(() => {
  vi.clearAllMocks();
  mockUseGameData.mockReturnValue(gameData());
});

describe('OperatingCostsTable', () => {
  it('REGRESSION: a group of 4 Troops is billed for four — 40,000, not 10,000', () => {
    render(<OperatingCostsTable />);
    expect(amountAfter('Units:')).toBe(`$${(40000).toLocaleString()}`);
  });

  it('bills only what is active, and totals units and facilities', () => {
    render(<OperatingCostsTable />);
    expect(amountAfter('Facilities:')).toBe(`$${(2000).toLocaleString()}`);
    expect(amountAfter('Total:')).toBe(`$${(42000).toLocaleString()}`);
  });

  it('a single unit (no group size) is billed once', () => {
    mockUseGameData.mockReturnValue(
      gameData({ units: [{ global_id: 3, unit_type: 'Troops', type_id: 3, is_active: true }], facilities: [] }),
    );
    render(<OperatingCostsTable />);
    expect(amountAfter('Units:')).toBe(`$${(10000).toLocaleString()}`);
    expect(amountAfter('Total:')).toBe(`$${(10000).toLocaleString()}`);
  });

  // Founder, 2026-12-26: "make the operating cost title more obvious" — a real heading, styled apart.
  it('titles the card with an Operating Costs heading', () => {
    render(<OperatingCostsTable />);
    const heading = screen.getByRole('heading', { name: 'Operating Costs' });
    expect(heading).toHaveClass('costs-title');
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<OperatingCostsTable />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
