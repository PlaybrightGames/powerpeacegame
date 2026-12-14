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

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: vi.fn().mockResolvedValue({ data: null, error: null }) } }));

import {
  ActiveUnitsTable,
  planCorpsAttack,
  runCorpsAttack,
  summarizeCorpsAttack,
  unitLabel,
  type CorpsAttackOutcome,
  isShippingUnit,
} from './ActiveUnitTable';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
const mockUseGameData = useGameData as unknown as Mock;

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
    ...overrides,
  };
}

const unitTypes = [
  { unit_type: 'Troops', max_health: 100, num_attacks: 1, damage: 10, attack_range: 1, speed: 2 },
  { unit_type: 'Tank', max_health: 200, num_attacks: 2, damage: 40, attack_range: 2, speed: 3 },
];

const facilities = [
  { global_id: 10, type_id: 1, facility_type: 'Military Base', is_active: true, owner_nation: 'A' },
  { global_id: 11, type_id: 2, facility_type: 'Military Base', is_active: false, owner_nation: 'A' },
  { global_id: 12, type_id: 3, facility_type: 'Copper Mine', is_active: true, owner_nation: 'A' },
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

  it('reaches the Demobilize modal from the bottom row menu', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await user.click(screen.getByRole('button', { name: 'Actions for Troops #3' }));
    // Regression: the portalled menu must not be torn down by the click-outside
    // handler before its own click lands.
    await user.click(screen.getByRole('menuitem', { name: /Demobilize/ }));

    expect(screen.getByText('Demobilize Troops #3')).toBeInTheDocument();
    expect(screen.getByLabelText('Target Military Base')).toBeInTheDocument();
  });

  it('disables the attack item when the unit has no attacks left', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await user.click(screen.getByRole('button', { name: 'Actions for Troops #3' }));
    expect(screen.getByRole('menuitem', { name: /All attacks used/ })).toBeDisabled();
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

  it('has no WCAG A/AA accessibility violations (demobilize modal open)', async () => {
    const user = userEvent.setup();
    const { container } = render(<ActiveUnitsTable />);

    await user.click(screen.getByRole('button', { name: 'Actions for Troops #1' }));
    await user.click(screen.getByRole('menuitem', { name: /Demobilize/ }));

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

  it('names the attacker by its name in the attack window', async () => {
    const user = userEvent.setup();
    named();
    render(<ActiveUnitsTable />);
    await user.click(screen.getByRole('button', { name: 'Actions for Old Ironsides' }));
    await user.click(screen.getByRole('menuitem', { name: /Attack Target/ }));
    expect(screen.getByText(/Aggressor: Old Ironsides \(Tank #2\)/)).toBeInTheDocument();
  });
});

// Playtest: "Dropdowns (in shipment and target popups) for piece/facility ID numbers."
describe('ActiveUnitsTable demobilize base picker', () => {
  const openDemobilize = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: 'Actions for Troops #1' }));
    await user.click(screen.getByRole('menuitem', { name: /Demobilize/ }));
  };

  it('offers the nation\'s military bases as a labelled dropdown instead of a typed ID', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);
    await openDemobilize(user);

    const select = screen.getByLabelText('Target Military Base');
    expect(select.tagName).toBe('SELECT');
    expect(screen.getByRole('option', { name: 'Military Base #1' })).toBeInTheDocument();
  });

  it('lists only Military Bases — no other facility can receive a demobilized unit', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);
    await openDemobilize(user);

    expect(screen.queryByRole('option', { name: /Copper Mine/ })).not.toBeInTheDocument();
  });

  it('disables an inactive base, because toggle_unit rejects it', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);
    await openDemobilize(user);

    expect(screen.getByRole('option', { name: 'Military Base #2 (inactive)' })).toBeDisabled();
  });

  it('sends the picked base type_id to toggle_unit', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);
    await openDemobilize(user);

    await user.selectOptions(screen.getByLabelText('Target Military Base'), '1');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(supabase.rpc).toHaveBeenCalledWith('toggle_unit', expect.objectContaining({
      p_military_base_type_id: 1,
      p_type_id: 1,
      p_unit_type: 'Troops',
    }));
  });

  it('says so when the nation has no military base at all', async () => {
    mockUseGameData.mockReturnValue({
      units: [unit()],
      unitTypes,
      facilities: [],
      refresh: vi.fn(),
    });
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);
    await openDemobilize(user);

    expect(screen.getByRole('option', { name: 'No military bases available' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
  });

  it('survives a context with no facilities loaded yet', async () => {
    mockUseGameData.mockReturnValue({ units: [unit()], unitTypes, refresh: vi.fn() });
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);
    await openDemobilize(user);

    expect(screen.getByLabelText('Target Military Base')).toBeInTheDocument();
  });
});

// ─────────────────────────── Corps attack (multiselect) ──────────────────────
// Playtest: "Multiselect: group units into corps, which can all attack a target
// at once." There is no batch RPC, so a corps attack is N `attack_piece` calls
// and PARTIAL FAILURE IS THE NORMAL CASE. These tests pin down that the batch
// never aborts early, never fires-and-forgets, and always reports per unit.

describe('planCorpsAttack (pure)', () => {
  const troops = { global_id: 1, type_id: 1, unit_type: 'Troops', nation_id: 'A', is_active: true, attacks_remaining: 1 };
  const spent = { global_id: 2, type_id: 2, unit_type: 'Tank', nation_id: 'A', is_active: true, attacks_remaining: 0 };
  const gone = { global_id: 3, type_id: 3, unit_type: 'Troops', nation_id: 'A', is_active: false, attacks_remaining: 2 };

  it('keeps only the selected units', () => {
    const { attackers, blocked } = planCorpsAttack([troops, spent, gone], [1]);
    expect(attackers.map(u => u.global_id)).toEqual([1]);
    expect(blocked).toEqual([]);
  });

  it('blocks a unit with no attacks remaining, with a reason, without calling anything', () => {
    const { attackers, blocked } = planCorpsAttack([troops, spent], [1, 2]);
    expect(attackers.map(u => u.global_id)).toEqual([1]);
    expect(blocked).toEqual([
      { globalId: 2, label: 'Tank #2', status: 'blocked', reason: 'No attacks remaining this interval' },
    ]);
  });

  it('blocks a unit that is no longer active', () => {
    const { attackers, blocked } = planCorpsAttack([gone], [3]);
    expect(attackers).toEqual([]);
    expect(blocked[0].reason).toBe('Unit is no longer active');
  });

  it('treats a missing attacks_remaining as zero rather than assuming it can fire', () => {
    const { attackers, blocked } = planCorpsAttack(
      [{ global_id: 9, type_id: 9, unit_type: 'Troops', nation_id: 'A' }],
      [9],
    );
    expect(attackers).toEqual([]);
    expect(blocked).toHaveLength(1);
  });

  it('handles an empty selection', () => {
    expect(planCorpsAttack([troops], [])).toEqual({ attackers: [], blocked: [] });
  });

  it('labels units the way the player sees them', () => {
    expect(unitLabel({ unit_type: 'Tank', type_id: 7 })).toBe('Tank #7');
    expect(unitLabel({ unit_type: 'Tank', type_id: 7, custom_name: 'Old Ironsides' })).toBe('Old Ironsides');
  });
});

describe('runCorpsAttack (batching)', () => {
  const a = { global_id: 1, type_id: 1, unit_type: 'Troops', nation_id: 'A', is_active: true, attacks_remaining: 1 };
  const b = { global_id: 2, type_id: 2, unit_type: 'Tank', nation_id: 'A', is_active: true, attacks_remaining: 1 };
  const c = { global_id: 3, type_id: 3, unit_type: 'Plane', nation_id: 'A', is_active: true, attacks_remaining: 1 };

  it('calls the RPC once per attacker', async () => {
    const attack = vi.fn().mockResolvedValue({ error: null });
    const outcomes = await runCorpsAttack([a, b], [], attack);

    expect(attack).toHaveBeenCalledTimes(2);
    expect(outcomes.every(o => o.status === 'attacked')).toBe(true);
  });

  it('does NOT abort the batch when one call returns an error', async () => {
    const attack = vi.fn(async (u: { global_id: number }) =>
      u.global_id === 2 ? { error: { message: 'Victim piece not found' } } : { error: null },
    );
    const outcomes = await runCorpsAttack([a, b, c], [], attack);

    expect(attack).toHaveBeenCalledTimes(3);
    expect(outcomes.map(o => o.status)).toEqual(['attacked', 'failed', 'attacked']);
    expect(outcomes[1].reason).toBe('Victim piece not found');
  });

  it('does NOT abort the batch when one call THROWS (attack_piece RAISEs on auth failure)', async () => {
    const attack = vi.fn(async (u: { global_id: number }) => {
      if (u.global_id === 1) throw new Error('Nation A is not at war with B');
      return { error: null };
    });
    const outcomes = await runCorpsAttack([a, b], [], attack);

    expect(attack).toHaveBeenCalledTimes(2);
    expect(outcomes[0]).toMatchObject({ status: 'failed', reason: 'Nation A is not at war with B' });
    expect(outcomes[1].status).toBe('attacked');
  });

  it('never leaves a unit without an outcome — blocked units are carried through', async () => {
    const blocked: CorpsAttackOutcome[] = [
      { globalId: 9, label: 'Troops #9', status: 'blocked', reason: 'No attacks remaining this interval' },
    ];
    const outcomes = await runCorpsAttack([a], blocked, vi.fn().mockResolvedValue({ error: null }));

    expect(outcomes).toHaveLength(2);
    expect(outcomes.map(o => o.globalId).sort()).toEqual([1, 9]);
  });

  it('fires sequentially, so each outcome is attributable to one unit', async () => {
    const order: number[] = [];
    let inFlight = 0;
    const attack = vi.fn(async (u: { global_id: number }) => {
      expect(inFlight).toBe(0);
      inFlight += 1;
      await Promise.resolve();
      inFlight -= 1;
      order.push(u.global_id);
      return { error: null };
    });

    await runCorpsAttack([a, b, c], [], attack);
    expect(order).toEqual([1, 2, 3]);
  });

  it('still records a failure when the error carries no message', async () => {
    const outcomes = await runCorpsAttack([a], [], vi.fn().mockResolvedValue({ error: {} }));
    expect(outcomes[0]).toMatchObject({ status: 'failed', reason: 'Unknown error' });
  });
});

describe('summarizeCorpsAttack (pure)', () => {
  const ok = (id: number, label: string): CorpsAttackOutcome => ({ globalId: id, label, status: 'attacked' });

  it('reports a clean volley as a success', () => {
    const s = summarizeCorpsAttack([ok(1, 'Troops #1'), ok(2, 'Tank #2')], 'Tank #7');
    expect(s).toMatchObject({ attacked: 2, total: 2, severity: 'success', problems: [], retryIds: [] });
    expect(s.headline).toBe('All 2 units attacked Tank #7.');
  });

  it('says how many attacked AND names the ones that did not, with reasons', () => {
    const s = summarizeCorpsAttack(
      [
        ok(1, 'Troops #1'),
        { globalId: 2, label: 'Tank #2', status: 'failed', reason: 'Victim piece not found' },
        { globalId: 3, label: 'Troops #3', status: 'blocked', reason: 'No attacks remaining this interval' },
      ],
      'Tank #7',
    );

    expect(s.severity).toBe('partial');
    expect(s.headline).toBe('1 of 3 units attacked Tank #7 — 2 did not.');
    expect(s.attackedLabels).toEqual(['Troops #1']);
    expect(s.problems).toEqual([
      'Tank #2 — Victim piece not found',
      'Troops #3 — No attacks remaining this interval',
    ]);
    expect(s.attacked).toBe(1);
    expect(s.failed).toBe(1);
    expect(s.blocked).toBe(1);
    expect(s.retryIds).toEqual([2, 3]);
  });

  it('is explicit when nothing at all happened', () => {
    const s = summarizeCorpsAttack(
      [{ globalId: 1, label: 'Troops #1', status: 'blocked', reason: 'No attacks remaining this interval' }],
      'Tank #7',
    );
    expect(s.severity).toBe('none');
    expect(s.headline).toBe('No attack was made on Tank #7: all 1 unit were stopped.');
  });

  it('handles an empty batch without claiming success', () => {
    const s = summarizeCorpsAttack([], 'Tank #7');
    expect(s.severity).toBe('none');
    expect(s.headline).toMatch(/No units were selected/);
  });

  it('falls back to a reason rather than an empty bullet', () => {
    const s = summarizeCorpsAttack([{ globalId: 1, label: 'Troops #1', status: 'failed' }], 'Tank #7');
    expect(s.problems).toEqual(['Troops #1 — Unknown error']);
  });
});

describe('ActiveUnitsTable corps attack UI', () => {
  const selectUnits = async (user: ReturnType<typeof userEvent.setup>, labels: string[]) => {
    for (const label of labels) await user.click(screen.getByLabelText(label));
  };
  const openCorps = async (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole('button', { name: 'Attack with Selected' }));
  const fillTarget = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(screen.getByLabelText('Victim Nation ID'), 'B');
    await user.type(screen.getByLabelText('Victim Piece Type'), 'Tank');
    await user.type(screen.getByLabelText('Victim Type ID'), '7');
  };

  it('offers a keyboard-reachable, labelled checkbox per unit (selection is not mouse-only)', () => {
    render(<ActiveUnitsTable />);
    expect(screen.getByLabelText('Select Troops #1')).toBeInTheDocument();
    expect(screen.getByLabelText('Select Tank #2')).toBeInTheDocument();
    expect(screen.getByLabelText('Select all visible units')).toBeInTheDocument();
  });

  it('select-all picks up every visible unit', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await user.click(screen.getByLabelText('Select all visible units'));
    expect(screen.getByText('3 Selected')).toBeInTheDocument();
  });

  it('hides the corps button until something is selected', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    expect(screen.queryByRole('button', { name: 'Attack with Selected' })).not.toBeInTheDocument();
    await selectUnits(user, ['Select Troops #1']);
    expect(screen.getByRole('button', { name: 'Attack with Selected' })).toBeInTheDocument();
  });

  it('warns up front which selected units cannot fire', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await selectUnits(user, ['Select Troops #1', 'Select Troops #3']);
    await openCorps(user);

    expect(screen.getByText(/Corps: 1 of 2 selected units can attack/)).toBeInTheDocument();
    expect(screen.getByText(/Will not fire: Troops #3 \(No attacks remaining this interval\)/)).toBeInTheDocument();
  });

  it('sends one attack_piece call per eligible unit against the single target', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await selectUnits(user, ['Select Troops #1', 'Select Tank #2', 'Select Troops #3']);
    await openCorps(user);
    await fillTarget(user);
    await user.click(screen.getByRole('button', { name: /Execute Corps Attack \(2\)/ }));

    expect(supabase.rpc).toHaveBeenCalledTimes(2);
    expect(supabase.rpc).toHaveBeenCalledWith('attack_piece', {
      p_aggressor_nation: 'A',
      p_victim_nation: 'B',
      p_aggressor_type_id: 1,
      p_aggressor_piece_type: 'Troops',
      p_victim_type_id: 7,
      p_victim_piece_type: 'Tank',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('attack_piece', expect.objectContaining({
      p_aggressor_type_id: 2,
      p_aggressor_piece_type: 'Tank',
    }));
  });

  it('announces a clean volley politely and keeps the modal up until dismissed', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await selectUnits(user, ['Select Troops #1', 'Select Tank #2']);
    await openCorps(user);
    await fillTarget(user);
    await user.click(screen.getByRole('button', { name: /Execute Corps Attack/ }));

    // 'Done' only exists once the volley has resolved — a deterministic wait.
    await screen.findByRole('button', { name: 'Done' });
    const region = screen.getByRole('status');
    expect(region).toHaveTextContent('All 2 units attacked Tank #7.');
    expect(region).toHaveTextContent('Attacked: Troops #1, Tank #2');

    // The result must not vanish on its own.
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByText('Command Corps Attack')).not.toBeInTheDocument();
  });

  it('surfaces a PARTIAL failure per unit instead of one vague error', async () => {
    (supabase.rpc as unknown as Mock).mockImplementation((_fn: string, args: Record<string, unknown>) =>
      args.p_aggressor_type_id === 2
        ? Promise.resolve({ data: null, error: { message: 'Victim piece not found' } })
        : Promise.resolve({ data: null, error: null }),
    );

    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await selectUnits(user, ['Select Troops #1', 'Select Tank #2', 'Select Troops #3']);
    await openCorps(user);
    await fillTarget(user);
    await user.click(screen.getByRole('button', { name: /Execute Corps Attack/ }));

    // Anything less than a clean volley is announced assertively.
    // 'Done' only exists once the volley has resolved — a deterministic wait.
    await screen.findByRole('button', { name: 'Done' });
    const region = screen.getByRole('status');
    expect(region).toHaveTextContent('1 of 3 units attacked Tank #7 — 2 did not.');
    expect(region).toHaveTextContent('Attacked: Troops #1');
    expect(region).toHaveTextContent('Tank #2 — Victim piece not found');
    expect(region).toHaveTextContent('Troops #3 — No attacks remaining this interval');
  });

  it('reports a thrown authorization failure without losing the units that did attack', async () => {
    (supabase.rpc as unknown as Mock).mockImplementation((_fn: string, args: Record<string, unknown>) =>
      args.p_aggressor_type_id === 1
        ? Promise.reject(new Error('Nations are not at war'))
        : Promise.resolve({ data: null, error: null }),
    );

    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await selectUnits(user, ['Select Troops #1', 'Select Tank #2']);
    await openCorps(user);
    await fillTarget(user);
    await user.click(screen.getByRole('button', { name: /Execute Corps Attack/ }));

    // 'Done' only exists once the volley has resolved — a deterministic wait.
    await screen.findByRole('button', { name: 'Done' });
    const region = screen.getByRole('status');
    expect(region).toHaveTextContent('1 of 2 units attacked Tank #7 — 1 did not.');
    expect(region).toHaveTextContent('Troops #1 — Nations are not at war');
    expect(supabase.rpc).toHaveBeenCalledTimes(2);
  });

  it('leaves the units that did not fire selected, ready to retry', async () => {
    (supabase.rpc as unknown as Mock).mockImplementation((_fn: string, args: Record<string, unknown>) =>
      args.p_aggressor_type_id === 2
        ? Promise.resolve({ data: null, error: { message: 'Rejected' } })
        : Promise.resolve({ data: null, error: null }),
    );

    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await selectUnits(user, ['Select Troops #1', 'Select Tank #2']);
    await openCorps(user);
    await fillTarget(user);
    await user.click(screen.getByRole('button', { name: /Execute Corps Attack/ }));
    await screen.findByRole('button', { name: 'Done' });
    await user.click(screen.getByRole('button', { name: 'Done' }));

    expect(screen.getByText('1 Selected')).toBeInTheDocument();
    expect(screen.getByLabelText('Select Tank #2')).toBeChecked();
    expect(screen.getByLabelText('Select Troops #1')).not.toBeChecked();
  });

  it('will not fire until a full target is given', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await selectUnits(user, ['Select Troops #1']);
    await openCorps(user);
    expect(screen.getByRole('button', { name: /Execute Corps Attack/ })).toBeDisabled();

    await user.type(screen.getByLabelText('Victim Nation ID'), 'B');
    await user.type(screen.getByLabelText('Victim Piece Type'), 'Tank');
    expect(screen.getByRole('button', { name: /Execute Corps Attack/ })).toBeDisabled();

    await user.type(screen.getByLabelText('Victim Type ID'), '7');
    expect(screen.getByRole('button', { name: /Execute Corps Attack/ })).toBeEnabled();
  });

  it('reports plainly when every selected unit was blocked, and sends nothing', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await selectUnits(user, ['Select Troops #3']);
    await openCorps(user);
    await fillTarget(user);
    await user.click(screen.getByRole('button', { name: /Execute Corps Attack \(0\)/ }));

    // 'Done' only exists once the volley has resolved — a deterministic wait.
    await screen.findByRole('button', { name: 'Done' });
    const region = screen.getByRole('status');
    expect(region).toHaveTextContent('No attack was made on Tank #7');
    expect(region).toHaveTextContent('Troops #3 — No attacks remaining this interval');
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('has no WCAG A/AA accessibility violations (corps modal open)', async () => {
    const user = userEvent.setup();
    const { container } = render(<ActiveUnitsTable />);

    await selectUnits(user, ['Select Troops #1', 'Select Troops #3']);
    await openCorps(user);

    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no WCAG A/AA accessibility violations (corps outcome shown)', async () => {
    const user = userEvent.setup();
    const { container } = render(<ActiveUnitsTable />);

    await selectUnits(user, ['Select Troops #1', 'Select Troops #3']);
    await openCorps(user);
    await fillTarget(user);
    await user.click(screen.getByRole('button', { name: /Execute Corps Attack/ }));
    await screen.findByRole('button', { name: 'Done' });

    expect(await axe(container)).toHaveNoViolations();
  });
});

// The corps path must not have disturbed the one-unit-at-a-time path.
describe('ActiveUnitsTable single-unit attack (regression)', () => {
  it('still sends exactly one attack_piece for the unit whose menu was used', async () => {
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await user.click(screen.getByRole('button', { name: 'Actions for Tank #2' }));
    await user.click(screen.getByRole('menuitem', { name: /Attack Target/ }));

    expect(screen.getByText('Aggressor: Tank #2')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Victim Nation ID'), 'B');
    await user.type(screen.getByLabelText('Victim Piece Type'), 'Troops');
    await user.type(screen.getByLabelText('Victim Type ID'), '5');
    await user.click(screen.getByRole('button', { name: 'Execute Attack' }));

    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledWith('attack_piece', {
      p_aggressor_nation: 'A',
      p_victim_nation: 'B',
      p_aggressor_type_id: 2,
      p_aggressor_piece_type: 'Tank',
      p_victim_type_id: 5,
      p_victim_piece_type: 'Troops',
    });
    // Single attack still closes itself on success.
    expect(screen.queryByText('Command Attack')).not.toBeInTheDocument();
  });

  it('shows the single-attack error in the modal, unchanged', async () => {
    (supabase.rpc as unknown as Mock).mockResolvedValue({ data: null, error: { message: 'Out of range' } });
    const user = userEvent.setup();
    render(<ActiveUnitsTable />);

    await user.click(screen.getByRole('button', { name: 'Actions for Tank #2' }));
    await user.click(screen.getByRole('menuitem', { name: /Attack Target/ }));
    await user.type(screen.getByLabelText('Victim Nation ID'), 'B');
    await user.type(screen.getByLabelText('Victim Piece Type'), 'Troops');
    await user.type(screen.getByLabelText('Victim Type ID'), '5');
    await user.click(screen.getByRole('button', { name: 'Execute Attack' }));

    expect(await screen.findByText('Out of range')).toBeInTheDocument();
    // No corps live region should appear for a single attack.
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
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
