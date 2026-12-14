// Tests for the reserve (dormant) unit roster.
//
// Playtest feedback: "Military page, show stats instead of hovering over those things to
// see them." Every unit's stats used to live only inside a CSS :hover tooltip, so
// comparing two units meant hovering them one at a time. They are now printed inline.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: vi.fn().mockResolvedValue({ data: null, error: null }) } }));

import { DormantUnitsTable } from './DormantUnitTable';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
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
    refresh: vi.fn(),
  });
});

/** The value printed next to a stat's written-out name in a row: `stat(row, 'Damage')` → "40". */
const stat = (row: HTMLElement, name: string) => within(row).getByText(name).nextElementSibling?.textContent;

describe('DormantUnitsTable inline stats', () => {
  // Founder, 2026-12-14: "the tooltip actually spells the words out, and has more info, so put
  // what's in the tooltip in the place of its current stats" (it used to say DMG / RNG / SPD / ATK).
  it('prints every stat in the row, written out in full, without hovering', () => {
    render(<DormantUnitsTable />);

    const tank = rowFor('Tank');
    expect(stat(tank, 'Damage')).toBe('40');
    expect(stat(tank, 'Attacks / interval')).toBe('2');
    expect(stat(tank, 'Attack range')).toBe('2');
    expect(stat(tank, 'Speed')).toBe('3');
    expect(tank).not.toHaveTextContent('DMG');
  });

  it('shows current health against the maximum — the reserve roster has no health column', () => {
    render(<DormantUnitsTable />);
    // max_health comes from the unit TYPE, the current value from the unit row.
    expect(stat(rowFor('Tank'), 'Health')).toBe('150 / 200');
    expect(stat(rowFor('Troops'), 'Health')).toBe('100 / 100');
  });

  it('has nothing left to hover: the stats button is gone', () => {
    render(<DormantUnitsTable />);
    expect(screen.queryByRole('button', { name: /Full stats/ })).not.toBeInTheDocument();
  });

  it('degrades to "No data" when the unit type is unknown', () => {
    mockUseGameData.mockReturnValue({
      units: [unit({ unit_type: 'Mystery' })],
      settlements: [],
      facilities: [],
      unitTypes,
      refresh: vi.fn(),
    });
    render(<DormantUnitsTable />);
    expect(rowFor('Mystery')).toHaveTextContent('No data');
  });

  it('still resolves each unit\'s storage location', () => {
    render(<DormantUnitsTable />);
    expect(rowFor('Tank')).toHaveTextContent('Military Base #1');
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<DormantUnitsTable />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

// Playtest note (2026-12-14): players can name their units, as they can their facilities.
describe('DormantUnitsTable unit names', () => {
  it('shows a named unit by its name, above its type', () => {
    mockUseGameData.mockReturnValue({
      units: [unit({ global_id: 2, type_id: 2, unit_type: 'Tank', custom_name: 'Old Ironsides' })],
      settlements: [], facilities: [], unitTypes, refresh: vi.fn(),
    });
    render(<DormantUnitsTable />);
    expect(rowFor('Old Ironsides')).toHaveTextContent('Tank');
  });

  it('renames a unit from its action menu, through the ownership-checked server function', async () => {
    const user = userEvent.setup();
    render(<DormantUnitsTable />);

    await user.click(screen.getByRole('button', { name: 'Actions for Tank #2' }));
    await user.click(screen.getByRole('menuitem', { name: /Rename/ }));
    await user.type(screen.getByLabelText('Name'), 'Old Ironsides');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(supabase.rpc).toHaveBeenCalledWith('rename_piece', { p_kind: 'unit', p_id: 2, p_name: 'Old Ironsides' });
  });

  it('finds a unit by its name in the search box', async () => {
    const user = userEvent.setup();
    mockUseGameData.mockReturnValue({
      units: [
        unit({ global_id: 1, type_id: 1, unit_type: 'Troops' }),
        unit({ global_id: 2, type_id: 2, unit_type: 'Tank', custom_name: 'Old Ironsides' }),
      ],
      settlements: [], facilities: [], unitTypes, refresh: vi.fn(),
    });
    render(<DormantUnitsTable />);
    await user.type(screen.getByPlaceholderText('Search reserve...'), 'ironsides');
    expect(screen.queryByText('Troops')).not.toBeInTheDocument();
    expect(screen.getByText('Old Ironsides')).toBeInTheDocument();
  });

  it('has a keyboard-reachable action menu (real buttons, named for the unit)', async () => {
    const user = userEvent.setup();
    render(<DormantUnitsTable />);
    await user.click(screen.getByRole('button', { name: 'Actions for Tank #2' }));
    const items = screen.getAllByRole('menuitem');
    expect(items.map(i => i.tagName)).toEqual(['BUTTON', 'BUTTON']);
  });
});

// Regression (2026-12-14): both unit tables asked the game data for `refreshData`, which never
// existed, so after a mobilize nothing was re-read and the screen lagged behind the database.
describe('DormantUnitsTable after a change', () => {
  it('re-reads the game data once a unit is mobilized', async () => {
    const user = userEvent.setup();
    const refresh = vi.fn().mockResolvedValue(undefined);
    mockUseGameData.mockReturnValue({ ...mockUseGameData(), refresh });
    render(<DormantUnitsTable />);

    await user.click(screen.getByRole('button', { name: 'Actions for Tank #2' }));
    await user.click(screen.getByRole('menuitem', { name: /Mobilize/ }));

    expect(refresh).toHaveBeenCalled();
  });
});

describe('DormantUnitsTable card width', () => {
  // Founder, 2026-12-03: both rosters are the same size whether or not they hold any units.
  it('fills the panel rather than shrinking to its contents', () => {
    const { container } = render(<DormantUnitsTable />);
    expect(container.querySelector('section')).toHaveStyle({ width: '100%' });
  });

  it('keeps that width when there is nothing in reserve', () => {
    mockUseGameData.mockReturnValue({
      units: [], settlements: [], facilities: [], unitTypes, refresh: vi.fn(),
    });
    const { container } = render(<DormantUnitsTable />);
    expect(container.querySelector('section')).toHaveStyle({ width: '100%' });
  });
});
