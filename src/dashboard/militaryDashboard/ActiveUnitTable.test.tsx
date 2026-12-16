// Component + regression tests for the Active Combat Units table.
//
// Regression under test (playtest): "the bottom unit in the active units table has
// their demobilize button cut off". Cause: the table sits inside a <section>, and
// App.css's global `section { overflow-x: auto }` turns that section into a scroll
// container on BOTH axes (per the CSS overflow spec, `visible` on the other axis
// computes to `auto`). The row's action menu was an absolutely-positioned child, so
// on the last row it opened past the section's box and was clipped.
//
// The fix portals the menu to document.body with fixed coordinates. These tests pin
// that down: the menu must NOT be a descendant of the clipping section, and clicking
// through to Demobilize must still work (the portal must not break click-outside).
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

// `useLiveBoard` would fetch the whole board (scaling invariant 1). This table must never call it:
// it has no attack window any more (R3-8).
const mockLiveBoard = vi.fn();
vi.mock('../../GameContext', () => ({ useGameData: vi.fn(), useLiveBoard: () => mockLiveBoard() }));
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: vi.fn().mockResolvedValue({ data: null, error: null }) } }));

import { ActiveUnitsTable } from './ActiveUnitTable';
import { isShippingUnit } from './militaryRoster';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
const mockUseGameData = useGameData as unknown as Mock;

/** A unit standing on the board, on a cell touching Military Base #1 (at 0,0), unless overridden. */
function unit(overrides: Record<string, unknown> = {}) {
  return {
    global_id: 1,
    type_id: 1,
    unit_type: 'Troops',
    health: 100,
    max_health: 100,
    nation_id: 'A',
    is_active: true,
    attacks_remaining: 1,
    planet_id: 'p1',
    q: 1,
    r: 0,
    hosting: null,
    host_unit: null,
    host_facility: null,
    inactive_facility: null,
    ...overrides,
  };
}

/** The shared board (`board_pieces`) — in the context, but this table never reads it. */
const boardPieces = [
  { kind: 'unit', id: 70, nation: 'B', type_key: 'Tank', type_id: 7, planet_id: 'p1', q: 3, r: 1, layer: 0, riders: [] },
  { kind: 'facility', id: 80, nation: 'B', type_key: 'Copper Mine', type_id: 2, planet_id: 'p1', q: 4, r: 0, layer: 0, riders: [] },
  // Our own piece: never a target (D31).
  { kind: 'unit', id: 2, nation: 'A', type_key: 'Tank', type_id: 2, planet_id: 'p1', q: 1, r: 1, layer: 0, riders: [] },
];
const planets = [{ planet_id: 'p1', slot: 1, name: 'Magister' }];
const gameState = { interval: 10, is_active: true, next_interval_time: null, paused_remaining_ms: null };

const unitTypes = [
  { unit_type: 'Troops', class: 'Army', max_health: 100, num_attacks: 1, damage: 10, attack_range: 1, speed: 2 },
  { unit_type: 'Tank', class: 'Army', max_health: 200, num_attacks: 2, damage: 40, attack_range: 2, speed: 3 },
];

const facilities = [
  { global_id: 10, type_id: 1, facility_type: 'Military Base', is_active: true, owner_nation: 'A', planet_id: 'p1', q: 0, r: 0 },
  { global_id: 11, type_id: 2, facility_type: 'Military Base', is_active: false, owner_nation: 'A', planet_id: 'p1', q: 5, r: 5 },
  { global_id: 12, type_id: 3, facility_type: 'Copper Mine', is_active: true, owner_nation: 'A', planet_id: 'p1', q: 2, r: 2 },
  { global_id: 13, type_id: 4, facility_type: 'Military Base', is_active: true, owner_nation: 'A', planet_id: null, q: null, r: null },
];

beforeEach(() => {
  vi.clearAllMocks();
  (supabase.rpc as unknown as Mock).mockResolvedValue({ data: null, error: null });
  mockUseGameData.mockReturnValue({
    units: [
      unit({ global_id: 1, type_id: 1, unit_type: 'Troops' }),
      unit({ global_id: 2, type_id: 2, unit_type: 'Tank', health: 120, max_health: 200 }),
      // The bottom row — the one whose menu used to get clipped.
      unit({ global_id: 3, type_id: 3, unit_type: 'Troops', attacks_remaining: 0 }),
    ],
    unitTypes,
    facilities,
    refresh: vi.fn(),
    nationId: 'A',
    boardPieces,
    planets,
    gameState,
    hostingCompat: [],
  });
});

describe('ActiveUnitsTable action menu', () => {
  it('renders one action menu button per active unit', () => {
    render(<ActiveUnitsTable />);
    expect(screen.getAllByRole('button', { name: /^Actions for/ })).toHaveLength(3);
  });

  it('opens the bottom row menu OUTSIDE the clipping section, so it cannot be cut off', async () => {
    const user = userEvent.setup();
    const { container } = render(<ActiveUnitsTable />);

    // The section is the element that clips (App.css `section { overflow-x: auto }`).
    const section = container.querySelector('section');
    expect(section).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Actions for Troops #3' }));

    const menu = screen.getByRole('menu', { name: 'Actions for Troops #3' });
    expect(menu).toBeInTheDocument();
    // Regression: the menu must be portalled out of the overflow container.
    expect(section!.contains(menu)).toBe(false);
    expect(document.body.contains(menu)).toBe(true);
    expect(getComputedStyle(menu).position).toBe('fixed');
  });

  it('reaches the Store in base window from the bottom row menu', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await user.click(screen.getByRole('button', { name: 'Actions for Troops #3' }));
    // Regression: the portalled menu must not be torn down by the click-outside
    // handler before its own click lands.
    await user.click(screen.getByRole('menuitem', { name: /^Store in base$/ }));

    expect(screen.getByRole('dialog', { name: 'Store Troops #3 in a Base' })).toBeInTheDocument();
    expect(screen.getByLabelText('Military Base')).toBeInTheDocument();
  });

  it('closes the menu on Escape', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await user.click(screen.getByRole('button', { name: 'Actions for Tank #2' }));
    expect(screen.getByRole('menu', { name: 'Actions for Tank #2' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu', { name: 'Actions for Tank #2' })).not.toBeInTheDocument();
  });

  it('closes the menu when a click lands outside it', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await user.click(screen.getByRole('button', { name: 'Actions for Tank #2' }));
    await user.click(screen.getByLabelText('Search units by type or ID'));
    expect(screen.queryByRole('menu', { name: 'Actions for Tank #2' })).not.toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations (store window open)', async () => {
    const user = userEvent.setup();
    const { container } = render(<ActiveUnitsTable />);

    await user.click(screen.getByRole('button', { name: 'Actions for Troops #1' }));
    await user.click(screen.getByRole('menuitem', { name: /^Store in base$/ }));

    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no WCAG A/AA accessibility violations (menu closed)', async () => {
    const { container } = render(<ActiveUnitsTable />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no WCAG A/AA accessibility violations (menu open)', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);
    await user.click(screen.getByRole('button', { name: 'Actions for Troops #1' }));
    // The menu is portalled, so axe has to run over the whole document body.
    expect(await axe(document.body)).toHaveNoViolations();
  });
});

// Playtest: "Military page, show stats instead of hovering over those things to see them."
// Then (founder, 2026-12-14): "the tooltip actually spells the words out, and has more info, so
// put what's in the tooltip in the place of its current stats" (it used to say DMG / RNG / SPD /
// ATK, with the written-out version behind an info button).
describe('ActiveUnitsTable inline stats', () => {
  const rowFor = (unitType: string) =>
    screen.getAllByRole('row').find(r => r.textContent?.includes(unitType))!;
  const stat = (row: HTMLElement, name: string) => within(row).getByText(name).nextElementSibling?.textContent;

  it('prints every stat the old tooltip had, written out in full, in the row', () => {
    render(<ActiveUnitsTable />);

    const tank = rowFor('Tank');
    expect(stat(tank, 'Damage')).toBe('40');
    expect(stat(tank, 'Attacks / interval')).toBe('2');
    expect(stat(tank, 'Attack range')).toBe('2');
    expect(stat(tank, 'Speed')).toBe('3');
    expect(stat(tank, 'Max health')).toBe('200');
    expect(tank).not.toHaveTextContent('DMG');
  });

  it('shows each unit type its own stats', () => {
    render(<ActiveUnitsTable />);
    expect(stat(rowFor('Troops'), 'Damage')).toBe('10');
  });

  it('has nothing left to hover: the stats button is gone', () => {
    render(<ActiveUnitsTable />);
    expect(screen.queryByRole('button', { name: /Full stats/ })).not.toBeInTheDocument();
  });

  // Founder, 2026-12-16 (R2-7): a group is one row — "Troops ×4", pooled health, every member's
  // damage in one attack.
  it('shows a group as one row with its size, its pooled health and its whole damage', () => {
    mockUseGameData.mockReturnValue({
      units: [unit({ global_id: 5, type_id: 3, unit_type: 'Troops', health: 250, group_size: 4 })],
      unitTypes,
      facilities,
      refresh: vi.fn(),
    });
    render(<ActiveUnitsTable />);
    const row = rowFor('Troops');
    expect(row).toHaveTextContent('Troops ×4');
    expect(row).toHaveTextContent('250 / 400');
    expect(stat(row, 'Damage')).toBe('40 (4 × 10)');
    expect(stat(row, 'Max health')).toBe('400');
    expect(screen.getByRole('button', { name: 'Actions for Troops #3 ×4' })).toBeInTheDocument();
  });

  // Founder, 2026-12-16 (R3-2, "Count ready members"): a group shows how many of its members can
  // still attack this interval.
  it('shows how many of a group’s members are still ready to attack', async () => {
    mockUseGameData.mockReturnValue({
      units: [
        unit({ global_id: 5, type_id: 3, unit_type: 'Troops', health: 250, group_size: 4, attacks_remaining: 3 }),
        unit({ global_id: 6, type_id: 4, unit_type: 'Troops', health: 200, group_size: 2, attacks_remaining: null as unknown as number }),
      ],
      unitTypes,
      facilities,
      refresh: vi.fn(),
    });
    const { container } = render(<ActiveUnitsTable />);
    const rows = screen.getAllByRole('row');
    expect(rows.find((r) => r.textContent?.includes('Troops ×4'))).toHaveTextContent('3 of 4 ready');
    expect(rows.find((r) => r.textContent?.includes('Troops ×2'))).toHaveTextContent('2 of 2 ready');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('degrades to "No data" when the unit type is unknown', () => {
    mockUseGameData.mockReturnValue({
      units: [unit({ unit_type: 'Mystery' })],
      unitTypes,
      facilities,
      refresh: vi.fn(),
    });
    render(<ActiveUnitsTable />);
    expect(rowFor('Mystery')).toHaveTextContent('No data');
  });
});

// Playtest note (2026-12-14): players can name their units, as they can their facilities.
describe('ActiveUnitsTable unit names', () => {
  const named = () =>
    mockUseGameData.mockReturnValue({
      units: [
        unit({ global_id: 1, type_id: 1, unit_type: 'Troops' }),
        unit({ global_id: 2, type_id: 2, unit_type: 'Tank', custom_name: 'Old Ironsides' }),
      ],
      unitTypes,
      facilities,
      refresh: vi.fn(),
    });

  it('shows a named unit by its name, and uses it for the row\'s controls', () => {
    named();
    render(<ActiveUnitsTable />);
    expect(screen.getByText('Old Ironsides')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Select Old Ironsides' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Actions for Old Ironsides' })).toBeInTheDocument();
  });

  it('renames a unit from its action menu, through the ownership-checked server function', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await user.click(screen.getByRole('button', { name: 'Actions for Tank #2' }));
    await user.click(screen.getByRole('menuitem', { name: /Rename/ }));
    await user.type(screen.getByLabelText('Name'), 'Old Ironsides');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(supabase.rpc).toHaveBeenCalledWith('rename_piece', { p_kind: 'unit', p_id: 2, p_name: 'Old Ironsides' });
  });

  it('finds a unit by its name in the search box', async () => {
    const user = userEvent.setup();
    named();
    render(<ActiveUnitsTable />);
    await user.type(screen.getByPlaceholderText('Search name, type or ID...'), 'ironsides');
    expect(screen.queryByText('Troops')).not.toBeInTheDocument();
    expect(screen.getByText('Old Ironsides')).toBeInTheDocument();
  });

});

// Playtest: "Dropdowns (in shipment and target popups) for piece/facility ID numbers."
// Founder's military rules (2026-12-15): Demobilize became "Store in base" — `store_unit` with the
// base's global_id. R3-9 renamed it "Deactivate"; R3-10 (founder, 2026-12-16) corrected that: a
// placed unit is STORED from a cell touching a base, "as an active or dormant unit".
describe('ActiveUnitsTable store in base (R3-10)', () => {
  const openStore = async (user: ReturnType<typeof userEvent.setup>, unitLabel = 'Troops #1') => {
    await user.click(screen.getByRole('button', { name: `Actions for ${unitLabel}` }));
    await user.click(screen.getByRole('menuitem', { name: /^Store in base$/ }));
  };

  it('offers the nation\'s military bases as a labelled dropdown instead of a typed ID', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);
    await openStore(user);

    const select = screen.getByLabelText('Military Base');
    expect(select.tagName).toBe('SELECT');
    expect(screen.getByRole('option', { name: 'Military Base #1' })).toBeInTheDocument();
  });

  it('for a placed unit, offers ONLY the bases it touches — no far, switched-off or unplaced base, no other facility', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);
    await openStore(user);

    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['Select a base…', 'Military Base #1']);
    expect(screen.queryByRole('option', { name: /Copper Mine/ })).not.toBeInTheDocument();
  });

  it('for a unit not placed yet, lists every base and disables the ones store_unit refuses', async () => {
    const user = userEvent.setup();
    mockUseGameData.mockReturnValue({
      ...mockUseGameData(),
      units: [unit({ global_id: 1, planet_id: null, q: null, r: null })],
    });
    render(<ActiveUnitsTable />);
    await openStore(user);

    expect(screen.getByRole('option', { name: 'Military Base #2 (inactive)' })).toBeDisabled();
    expect(screen.getByRole('option', { name: 'Military Base #4 (not on the board)' })).toBeDisabled();
    expect(screen.getByRole('option', { name: 'Military Base #1' })).toBeEnabled();
  });

  it('asks active or dormant, dormant picked by default', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);
    await openStore(user);

    expect(screen.getByRole('group', { name: 'Store as' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Store dormant/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Store active/ })).not.toBeChecked();
  });

  it('sends the unit, the base and p_active false (dormant) to store_unit', async () => {
    const user = userEvent.setup();
    const refresh = vi.fn().mockResolvedValue(undefined);
    mockUseGameData.mockReturnValue({ ...mockUseGameData(), refresh });
    (supabase.rpc as unknown as Mock).mockResolvedValue({ data: 'SUCCESS: Troops #1 is stored dormant in Military Base #1.', error: null });
    render(<ActiveUnitsTable />);
    await openStore(user);

    await user.selectOptions(screen.getByLabelText('Military Base'), '10');
    await user.click(screen.getByRole('button', { name: 'Store dormant' }));

    expect(supabase.rpc).toHaveBeenCalledWith('store_unit', { p_unit_id: 1, p_base_id: 10, p_active: false });
    expect(supabase.rpc).not.toHaveBeenCalledWith('set_unit_active', expect.anything());
    expect(refresh).toHaveBeenCalled();
    // A clean store closes the window.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('sends p_active true when Store active is picked', async () => {
    const user = userEvent.setup();
    (supabase.rpc as unknown as Mock).mockResolvedValue({ data: 'SUCCESS: Troops #1 is stored activated in Military Base #1.', error: null });
    render(<ActiveUnitsTable />);
    await openStore(user);

    await user.selectOptions(screen.getByLabelText('Military Base'), '10');
    await user.click(screen.getByRole('radio', { name: /Store active/ }));
    await user.click(screen.getByRole('button', { name: 'Store active' }));

    expect(supabase.rpc).toHaveBeenCalledWith('store_unit', { p_unit_id: 1, p_base_id: 10, p_active: true });
  });

  it('greys out Store in base for a unit that touches no base, and says why', async () => {
    const user = userEvent.setup();
    mockUseGameData.mockReturnValue({
      ...mockUseGameData(),
      units: [unit({ global_id: 1, q: 3, r: 0 })],
    });
    render(<ActiveUnitsTable />);
    await user.click(screen.getByRole('button', { name: 'Actions for Troops #1' }));

    const item = screen.getByRole('menuitem', { name: /Store in base/ });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    expect(item).toHaveTextContent('Move it next to a Military Base first');
    await user.click(item);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('shows the server\'s refusal word for word and keeps the window open', async () => {
    const user = userEvent.setup();
    (supabase.rpc as unknown as Mock).mockResolvedValue({
      data: null,
      error: { message: 'That Military Base is on loan, so it cannot take in stored pieces.' },
    });
    render(<ActiveUnitsTable />);
    await openStore(user);
    await user.selectOptions(screen.getByLabelText('Military Base'), '10');
    await user.click(screen.getByRole('button', { name: 'Store dormant' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Troops #1: That Military Base is on loan, so it cannot take in stored pieces.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('stores a selection one unit at a time and leaves only the refused ones selected', async () => {
    const user = userEvent.setup();
    (supabase.rpc as unknown as Mock).mockImplementation((_fn: string, args: Record<string, unknown>) =>
      Promise.resolve(
        args.p_unit_id === 2
          ? { data: null, error: { message: 'That Tank is still moving. Store it once it has stopped.' } }
          : { data: 'SUCCESS: stored', error: null },
      ),
    );
    render(<ActiveUnitsTable />);
    await user.click(screen.getByLabelText('Select Troops #1'));
    await user.click(screen.getByLabelText('Select Tank #2'));
    await user.click(screen.getByRole('button', { name: 'Store Selected in Base' }));
    expect(screen.getByRole('dialog', { name: 'Store 2 Units in a Base' })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Military Base'), '10');
    await user.click(screen.getByRole('button', { name: 'Store dormant' }));

    expect(supabase.rpc).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole('alert')).toHaveTextContent('Tank #2: That Tank is still moving. Store it once it has stopped.');
    expect(screen.getByText('1 Selected')).toBeInTheDocument();
  });

  it('bulk keeps the rule: greyed out while a selected unit on the board touches no base', async () => {
    const user = userEvent.setup();
    mockUseGameData.mockReturnValue({
      ...mockUseGameData(),
      units: [unit({ global_id: 1 }), unit({ global_id: 2, type_id: 2, unit_type: 'Tank', q: 4, r: 0 })],
    });
    render(<ActiveUnitsTable />);
    await user.click(screen.getByLabelText('Select Troops #1'));
    await user.click(screen.getByLabelText('Select Tank #2'));

    const btn = screen.getByRole('button', { name: 'Store Selected in Base' });
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(btn).toHaveAccessibleDescription(/Move it next to a Military Base first/);
    await user.click(btn);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('bulk offers only the bases every selected unit touches', async () => {
    const user = userEvent.setup();
    mockUseGameData.mockReturnValue({
      ...mockUseGameData(),
      facilities: [...facilities, { global_id: 14, type_id: 5, facility_type: 'Military Base', is_active: true, owner_nation: 'A', planet_id: 'p1', q: 2, r: 0 }],
      units: [unit({ global_id: 1, q: 1, r: 0 }), unit({ global_id: 2, type_id: 2, unit_type: 'Tank', q: 0, r: 1 })],
    });
    render(<ActiveUnitsTable />);
    // (1,0) touches #1 and #5; (0,1) touches only #1.
    await user.click(screen.getByLabelText('Select Troops #1'));
    await user.click(screen.getByLabelText('Select Tank #2'));
    await user.click(screen.getByRole('button', { name: 'Store Selected in Base' }));

    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['Select a base…', 'Military Base #1']);
  });

  it('does not offer Store in base for a unit that is not military (default D8)', async () => {
    const user = userEvent.setup();
    mockUseGameData.mockReturnValue({
      units: [unit({ unit_type: 'Scout' })],
      unitTypes: [{ unit_type: 'Scout', class: 'Trade', max_health: 10, num_attacks: 0, damage: 0, attack_range: 0, speed: 1 }],
      facilities,
      refresh: vi.fn(),
    });
    render(<ActiveUnitsTable />);
    await user.click(screen.getByRole('button', { name: 'Actions for Scout #1' }));
    expect(screen.queryByRole('menuitem', { name: /Store in base/ })).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Rename/ })).toBeInTheDocument();
  });

  it('says so when the nation has no military base at all (unit not placed yet)', async () => {
    mockUseGameData.mockReturnValue({
      units: [unit({ planet_id: null, q: null, r: null })],
      unitTypes,
      facilities: [],
      refresh: vi.fn(),
    });
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);
    await openStore(user);

    expect(screen.getByRole('option', { name: 'No military bases available' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Store dormant' })).toBeDisabled();
  });

  it('survives a context with no facilities loaded yet', async () => {
    mockUseGameData.mockReturnValue({ units: [unit({ planet_id: null, q: null, r: null })], unitTypes, refresh: vi.fn() });
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);
    await openStore(user);

    expect(screen.getByLabelText('Military Base')).toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations with a refusal listed', async () => {
    const user = userEvent.setup();
    (supabase.rpc as unknown as Mock).mockResolvedValue({ data: null, error: { message: 'That base is inactive.' } });
    const { container } = render(<ActiveUnitsTable />);
    await openStore(user);
    await user.selectOptions(screen.getByLabelText('Military Base'), '10');
    await user.click(screen.getByRole('radio', { name: /Store active/ }));
    await user.click(screen.getByRole('button', { name: 'Store active' }));
    await screen.findByRole('alert');

    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no WCAG A/AA accessibility violations with a greyed-out item in an open menu', async () => {
    const user = userEvent.setup();
    mockUseGameData.mockReturnValue({ ...mockUseGameData(), units: [unit({ global_id: 1, q: 3, r: 0 })] });
    render(<ActiveUnitsTable />);
    await user.click(screen.getByRole('button', { name: 'Actions for Troops #1' }));
    expect(await axe(document.body)).toHaveNoViolations();
  });
});

// R3-10 (founder, 2026-12-16): "A unit that was in the base as a dormant unit gets activated and it
// is still in the base until placed". "Deactivate" is for those: it stays in the base.
describe('ActiveUnitsTable in base (R3-10)', () => {
  beforeEach(() => {
    mockUseGameData.mockReturnValue({
      ...mockUseGameData(),
      units: [
        unit({ global_id: 1, type_id: 1, unit_type: 'Troops' }),
        unit({ global_id: 2, type_id: 2, unit_type: 'Tank', planet_id: null, q: null, r: null, inactive_facility: 10 }),
        unit({ global_id: 3, type_id: 3, unit_type: 'Tank', planet_id: null, q: null, r: null, inactive_facility: 10 }),
        unit({ global_id: 4, type_id: 4, unit_type: 'Tank', planet_id: null, q: null, r: null }),
      ],
    });
  });

  it('shows three labelled groups: In base, Placed on board, Not placed yet', () => {
    render(<ActiveUnitsTable />);
    const inBase = screen.getByRole('table', { name: /In base/ });
    const placed = screen.getByRole('table', { name: /Placed on board/ });
    const notPlaced = screen.getByRole('table', { name: /Not placed yet/ });
    expect(within(inBase).getByLabelText('Select Tank #2')).toBeInTheDocument();
    expect(within(inBase).getByLabelText('Select Tank #3')).toBeInTheDocument();
    expect(within(placed).getByLabelText('Select Troops #1')).toBeInTheDocument();
    expect(within(notPlaced).getByLabelText('Select Tank #4')).toBeInTheDocument();
    expect(within(inBase).getAllByText('In base — activated · Military Base #1')).toHaveLength(2);
  });

  it('leaves the Not placed yet group out when there is nothing in it', () => {
    mockUseGameData.mockReturnValue({ ...mockUseGameData(), units: [unit({ global_id: 1 })] });
    render(<ActiveUnitsTable />);
    expect(screen.getByRole('heading', { name: /In base/ })).toBeInTheDocument();
    expect(screen.getByText('No activated units in a base.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Not placed yet/ })).not.toBeInTheDocument();
  });

  it('Deactivate puts the unit to sleep in its base with set_unit_active — never store_unit', async () => {
    const user = userEvent.setup();
    const refresh = vi.fn().mockResolvedValue(undefined);
    mockUseGameData.mockReturnValue({ ...mockUseGameData(), refresh });
    (supabase.rpc as unknown as Mock).mockResolvedValue({ data: 'SUCCESS: Tank #2 is dormant in its base.', error: null });
    render(<ActiveUnitsTable />);
    await user.click(screen.getByRole('button', { name: 'Actions for Tank #2' }));
    expect(screen.queryByRole('menuitem', { name: /Store in base/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Deactivate' }));

    expect(supabase.rpc).toHaveBeenCalledWith('set_unit_active', { p_unit_id: 2, p_active: false });
    expect(supabase.rpc).not.toHaveBeenCalledWith('store_unit', expect.anything());
    expect(refresh).toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent('Tank #2 is dormant in its base.');
  });

  it('a placed unit offers Store in base, not Deactivate', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);
    await user.click(screen.getByRole('button', { name: 'Actions for Troops #1' }));
    expect(screen.getByRole('menuitem', { name: 'Store in base' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Deactivate' })).not.toBeInTheDocument();
  });

  it('Deactivate Selected acts only on the selected units in a base', async () => {
    const user = userEvent.setup();
    (supabase.rpc as unknown as Mock).mockResolvedValue({ data: 'SUCCESS: ok', error: null });
    render(<ActiveUnitsTable />);
    await user.click(screen.getByLabelText('Select all: In base'));
    await user.click(screen.getByLabelText('Select Troops #1'));
    expect(screen.getByRole('button', { name: 'Deactivate Selected' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Store Selected in Base' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Deactivate Selected' }));

    expect(supabase.rpc).toHaveBeenCalledTimes(2);
    expect(supabase.rpc).toHaveBeenCalledWith('set_unit_active', { p_unit_id: 2, p_active: false });
    expect(supabase.rpc).toHaveBeenCalledWith('set_unit_active', { p_unit_id: 3, p_active: false });
    expect(await screen.findByText('1 Selected')).toBeInTheDocument();
  });

  it('lists a refused Deactivate in the server\'s words', async () => {
    const user = userEvent.setup();
    (supabase.rpc as unknown as Mock).mockResolvedValue({ data: null, error: { message: 'That Tank is not stored in a Military Base.' } });
    render(<ActiveUnitsTable />);
    await user.click(screen.getByRole('button', { name: 'Actions for Tank #2' }));
    await user.click(screen.getByRole('menuitem', { name: 'Deactivate' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Tank #2: That Tank is not stored in a Military Base.');
  });

  it('has no WCAG A/AA accessibility violations (three groups)', async () => {
    const { container } = render(<ActiveUnitsTable />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

// Founder's military rules (2026-12-15): this table lists only pieces standing on their own. A
// DORMANT piece in a base is listed under its base; a rider goes wherever its host goes. An
// ACTIVATED piece in a base is listed here too, under "In base" (R3-10).
describe('ActiveUnitsTable lists pieces on their own only', () => {
  const placed = { planet_id: 'p1', q: 1, r: 1, layer: 0 };
  const roster = { planet_id: null, q: null, r: null };

  beforeEach(() => {
    mockUseGameData.mockReturnValue({
      units: [
        unit({ global_id: 1, type_id: 1, unit_type: 'Tank', ...placed, inactive_facility: null, hosting: null }),
        unit({ global_id: 2, type_id: 2, unit_type: 'Tank', ...roster, inactive_facility: null, hosting: null }),
        // Stored in a base, activated (is_active is TRUE for these now).
        unit({ global_id: 3, type_id: 3, unit_type: 'Tank', ...roster, inactive_facility: 10, hosting: null }),
        // Stored, dormant.
        unit({ global_id: 4, type_id: 4, unit_type: 'Tank', ...roster, inactive_facility: 10, is_active: false, hosting: null }),
        // Riders on Tank #1: attached and carried.
        unit({ global_id: 5, type_id: 1, unit_type: 'Cruise Missile', ...roster, inactive_facility: null, hosting: 'attachment', host_unit: 1 }),
        unit({ global_id: 6, type_id: 2, unit_type: 'Cruise Missile', ...roster, inactive_facility: null, hosting: 'attachment', host_unit: 1 }),
        unit({ global_id: 7, type_id: 3, unit_type: 'Cruise Missile', ...roster, inactive_facility: null, hosting: 'cargo', host_unit: 2 }),
      ],
      unitTypes,
      facilities,
      refresh: vi.fn(),
    });
  });

  it('shows placed, not-yet-placed and ACTIVATED-in-base units (R3-10), and nothing dormant, attached or carried', () => {
    render(<ActiveUnitsTable />);
    expect(screen.getByRole('button', { name: 'Actions for Tank #1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Actions for Tank #2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Actions for Tank #3' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Actions for Tank #4' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Actions for Cruise Missile/ })).not.toBeInTheDocument();
  });

  it('says where each unit is and what it carries', () => {
    render(<ActiveUnitsTable />);
    const rowOf = (label: string) => screen.getByRole('checkbox', { name: `Select ${label}` }).closest('tr')!;
    expect(rowOf('Tank #1')).toHaveTextContent('On the board');
    expect(rowOf('Tank #1')).toHaveTextContent('Carrying: Cruise Missile ×2');
    expect(rowOf('Tank #2')).toHaveTextContent('Not placed yet');
    // Cargo is not an attachment: Tank #2 carries nothing attached.
    expect(rowOf('Tank #2')).not.toHaveTextContent('Carrying');
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<ActiveUnitsTable />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

// ─────────────────────────── No attacking here (R3-8) ─────────────────────────────────────────
// Founder, 2026-12-16: "the military page on the dashboard should not have a way to attack at all,
// its only for activating/deactivating/attaching. Attacking must happen from the board". The
// selection stays: it drives "Store Selected in Base" and "Deactivate Selected" (R3-10).
describe('ActiveUnitsTable — no attacking here (R3-8)', () => {
  it('offers a keyboard-reachable, labelled checkbox per unit (selection is not mouse-only)', () => {
    render(<ActiveUnitsTable />);
    expect(screen.getByLabelText('Select Troops #1')).toBeInTheDocument();
    expect(screen.getByLabelText('Select Tank #2')).toBeInTheDocument();
    expect(screen.getByLabelText('Select all: Placed on board')).toBeInTheDocument();
  });

  it('a group\'s select-all picks up every unit in it', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await user.click(screen.getByLabelText('Select all: Placed on board'));
    expect(screen.getByText('3 Selected')).toBeInTheDocument();
  });

  it('has no corps attack: a selection offers storing, never attacking', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await user.click(screen.getByLabelText('Select Troops #1'));
    expect(screen.getByRole('button', { name: 'Store Selected in Base' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Attack/ })).not.toBeInTheDocument();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('has no Attack item in any unit\'s menu, and never reads the board', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    for (const label of ['Actions for Troops #1', 'Actions for Tank #2', 'Actions for Troops #3']) {
      await user.click(screen.getByRole('button', { name: label }));
      expect(screen.queryByRole('menuitem', { name: /Attack|Launch/ })).not.toBeInTheDocument();
      await user.keyboard('{Escape}');
    }
    expect(mockLiveBoard).not.toHaveBeenCalled();
  });

  it('still shows the attacks a unit has left, read-only', () => {
    render(<ActiveUnitsTable />);
    expect(screen.getByRole('columnheader', { name: 'Attacks' })).toBeInTheDocument();
  });
});

describe('shipping units are not combat units', () => {
  // Playtest: "Move shipping units out of the active combat units." The rule is keyed on
  // the same `is_shipment_enabled` flag the Shipping Fleet uses, so these tests also pin
  // the invariant that matters most: a unit must never be excluded from BOTH surfaces.
  it('treats a shipment-enabled type as a shipping unit', () => {
    const types = [{ unit_type: 'Truck', is_shipment_enabled: true }];
    expect(isShippingUnit({ unit_type: 'Truck' }, types)).toBe(true);
  });

  it('treats a combat type as not shipping', () => {
    const types = [{ unit_type: 'Tank', is_shipment_enabled: false }];
    expect(isShippingUnit({ unit_type: 'Tank' }, types)).toBe(false);
  });

  it('treats an UNKNOWN type as not shipping, so it stays visible somewhere', () => {
    // Hiding it here while the fleet also skips it would erase the unit from the whole UI.
    expect(isShippingUnit({ unit_type: 'Mystery Craft' }, [])).toBe(false);
  });

  it('treats a missing flag as not shipping', () => {
    expect(isShippingUnit({ unit_type: 'Truck' }, [{ unit_type: 'Truck' }])).toBe(false);
  });
});

/**
 * Founder, 2026-12-03: "the info button for stats on active units is cutoff, both the popup and
 * the button itself."
 *
 * Same cause as the action menu above — `tableWrap`'s `overflow-x: auto` computes to `auto` on
 * BOTH axes, so an absolutely-positioned panel inside it is clipped — except the old stats icon
 * was a hover-only `<div>`, which also made it unreachable by keyboard and unusable on a phone.
 */
describe('ActiveUnitsTable card width', () => {
  // Founder, 2026-12-03: "i want both containers to be the same size, regardless of if it is
  // filled or not." `fit-content` sized each card to its own rows, so the two stacked rosters
  // never lined up.
  it('fills the panel rather than shrinking to its contents', () => {
    const { container } = render(<ActiveUnitsTable />);
    expect(container.querySelector('section')).toHaveStyle({ width: '100%' });
  });
});

// R3-9 renamed a placed unit's "Store in base" to "Deactivate" while it still called store_unit.
// R3-10 (founder, 2026-12-16) corrected that: Deactivate is only for a unit already in a base.
describe('ActiveUnitsTable — R3-9 rename corrected (R3-10)', () => {
  it('a placed unit says "Store in base" again, and a selection of placed units is never "Deactivate"d', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);
    await user.click(screen.getByRole('button', { name: 'Actions for Troops #1' }));
    expect(screen.getByRole('menuitem', { name: 'Store in base' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /Deactivate/ })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByLabelText('Select all: Placed on board'));
    expect(screen.getByRole('button', { name: 'Store Selected in Base' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Deactivate/ })).not.toBeInTheDocument();
  });
});
