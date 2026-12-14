// NationalEconomyHeader: the three national columns (consumption, reserves, production).
//
// Regression (lint: react-hooks/static-components): the column component used to be
// declared INSIDE NationalEconomyHeader, so every render made a new component type and
// React remounted all three columns. Clicking the Interval/Cycle toggle re-rendered the
// header, the toggle buttons were replaced, and keyboard focus fell back to <body> — a
// keyboard user lost their place on every switch (WCAG 2.4.3 Focus Order).
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));

import { NationalEconomyHeader } from './NationalEconomyHeader';
import { useGameData } from '../../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

const gameData = () => ({
  nation: { treasury: 500, interval_income: 7 },
  settlements: [{ steel: 10, steel_cr: 2 }],
  facilities: [{ facility_type: 'Steel Mill', is_active: true, steel: 5 }],
  facilityTypes: [{ facility_type: 'Steel Mill', output_type: 'Steel', output_amount_interval: 3 }],
});

beforeEach(() => {
  vi.clearAllMocks();
  mockUseGameData.mockReturnValue(gameData());
});

describe('NationalEconomyHeader', () => {
  it('keeps keyboard focus on the toggle after switching to Cycle', async () => {
    const user = userEvent.setup();
    render(<NationalEconomyHeader />);
    const cycle = screen.getByRole('button', { name: 'Cycle' });

    await user.click(cycle);

    // Same node, still in the document, still focused — not a freshly mounted copy.
    expect(cycle).toBeInTheDocument();
    expect(cycle).toHaveFocus();
  });

  it('shows production per cycle (×10) once Cycle is picked', async () => {
    const user = userEvent.setup();
    render(<NationalEconomyHeader />);
    expect(screen.getByText('+3/i')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cycle' }));

    expect(screen.getByText('+30/c')).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = render(<NationalEconomyHeader />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
