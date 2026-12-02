// Tests for the reserve (dormant) unit roster.
//
// Playtest feedback: "Military page, show stats instead of hovering over those things to
// see them." Every unit's stats used to live only inside a CSS :hover tooltip, so
// comparing two units meant hovering them one at a time. They are now printed inline.
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: vi.fn().mockResolvedValue({ data: null, error: null }) } }));

import { DormantUnitsTable } from './DormantUnitTable';
import { useGameData } from '../../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

const unitTypes = [
  { unit_type: 'Troops', max_health: 100, num_attacks: 1, damage: 10, attack_range: 1, speed: 2 },
  { unit_type: 'Tank', max_health: 200, num_attacks: 2, damage: 40, attack_range: 2, speed: 3 },
];

function unit(overrides: Record<string, unknown> = {}) {
  return {
    global_id: 1,
    type_id: 1,
    unit_type: 'Troops',
    health: 100,
    max_health: 100,
    nation_id: 'A',
    is_active: false,
    inactive_facility: 12,
    ...overrides,
  };
}

const rowFor = (text: string) =>
  screen.getAllByRole('row').find(r => r.textContent?.includes(text))!;

beforeEach(() => {
  mockUseGameData.mockReturnValue({
    units: [
      unit({ global_id: 1, type_id: 1, unit_type: 'Troops' }),
      unit({ global_id: 2, type_id: 2, unit_type: 'Tank', health: 150 }),
    ],
    settlements: [],
    facilities: [{ global_id: 12, type_id: 1, facility_type: 'Military Base', is_active: true }],
    unitTypes,
    refreshData: vi.fn(),
  });
});

describe('DormantUnitsTable inline stats', () => {
  it('prints the combat stats in the row, without hovering', () => {
    render(<DormantUnitsTable />);

    const tank = rowFor('Tank');
    expect(tank).toHaveTextContent('DMG 40');
    expect(tank).toHaveTextContent('RNG 2');
    expect(tank).toHaveTextContent('SPD 3');
    expect(tank).toHaveTextContent('ATK 2');
  });

  it('shows health inline too — the reserve roster has no health column', () => {
    render(<DormantUnitsTable />);
    // max_health comes from the unit TYPE, the current value from the unit row.
    expect(rowFor('Tank')).toHaveTextContent('HP 150 / 200');
    expect(rowFor('Troops')).toHaveTextContent('HP 100 / 100');
  });

  it('degrades to "No data" when the unit type is unknown', () => {
    mockUseGameData.mockReturnValue({
      units: [unit({ unit_type: 'Mystery' })],
      settlements: [],
      facilities: [],
      unitTypes,
      refreshData: vi.fn(),
    });
    render(<DormantUnitsTable />);
    expect(rowFor('Mystery')).toHaveTextContent('No data');
  });

  it('still resolves each unit\'s storage location', () => {
    render(<DormantUnitsTable />);
    expect(rowFor('Tank')).toHaveTextContent('Military Base 1');
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<DormantUnitsTable />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
