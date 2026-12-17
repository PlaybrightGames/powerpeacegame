// The units in your Military Bases (founder's military rules, 2026-12-15), one card per base, every
// action in the unit's "⋯" menu (founder, 2026-12-16 redesign). Replaces the old
// "Dormant Units" roster: a stored piece is now dormant OR activated, managed base by base, with
// Activate/Deactivate (`set_unit_active`), Attach (`attach_rider`) and Detach (`detach_rider`); a
// radar on the base goes back into storage with `detach_radar_to_base` (R2-5, 2026-12-16).
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('../../supabaseClient', () => ({
  supabase: { rpc: vi.fn().mockResolvedValue({ data: 'SUCCESS: done', error: null }) },
}));
// The links are read by the Attach window only when a Launcher is a choice; none is here.
vi.mock('../../board/useLinks', () => ({ useLinks: () => ({ links: [] }) }));

import { BaseStorage } from './BaseStorage';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
const mockUseGameData = useGameData as unknown as Mock;
const rpc = supabase.rpc as unknown as Mock;

const unitTypes = [
  { unit_type: 'Tank', class: 'Army', max_health: 200, num_attacks: 2, damage: 40, attack_range: 2, speed: 3 },
  { unit_type: 'Battleship', class: 'Navy', max_health: 40, num_attacks: 1, damage: 30, attack_range: 3, speed: 2 },
  { unit_type: 'Cruise Missile', class: 'Projectile', max_health: 0, num_attacks: 0, damage: 25, attack_range: 24, speed: 6 },
  { unit_type: 'Defense Radar', class: 'Projectile', max_health: 0, num_attacks: 0, damage: 0, attack_range: 0, speed: 0 },
];

const hostingCompat = [
  { rider_type: 'Cruise Missile', host_type: 'Battleship', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
  { rider_type: 'Defense Radar', host_type: 'Military Base', relationship: 'attachment', max_count: 1, exclusive_group: null },
];

const facilities = [
  { global_id: 10, type_id: 1, facility_type: 'Military Base', custom_name: 'Fort Ada', is_active: true, owner_nation: 'A', planet_id: 'p1', q: 0, r: 0 },
  { global_id: 11, type_id: 2, facility_type: 'Military Base', custom_name: null, is_active: false, owner_nation: 'A', planet_id: 'p1', q: 6, r: 0 },
];

function unit(over: Record<string, unknown> = {}) {
  return {
    global_id: 1, type_id: 1, unit_type: 'Tank', health: 150, max_health: 200, nation_id: 'A',
    is_active: true, inactive_facility: null, hosting: null, host_unit: null, host_facility: null,
    planet_id: null, q: null, r: null, route: null, custom_name: null,
    ...over,
  };
}

const units = [
  unit({ global_id: 1, type_id: 1, unit_type: 'Tank', inactive_facility: 10, is_active: false }),
  unit({ global_id: 2, type_id: 2, unit_type: 'Battleship', inactive_facility: 10 }),
  unit({ global_id: 3, type_id: 3, unit_type: 'Cruise Missile', inactive_facility: 10 }),
  unit({ global_id: 4, type_id: 4, unit_type: 'Cruise Missile', hosting: 'attachment', host_unit: 2 }),
  unit({ global_id: 5, type_id: 5, unit_type: 'Defense Radar', hosting: 'attachment', host_facility: 10 }),
  // On the board: not listed here.
  unit({ global_id: 6, type_id: 6, unit_type: 'Tank', planet_id: 'p1', q: 3, r: 3 }),
];

let refresh: Mock;
beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: 'SUCCESS: done', error: null });
  refresh = vi.fn().mockResolvedValue(undefined);
  mockUseGameData.mockReturnValue({ units, facilities, unitTypes, hostingCompat, nationId: 'A', refresh });
});

const baseCard = (name: string) => screen.getByRole('region', { name });
const unitRow = (label: string) => screen.getByText(label).closest('li') as HTMLElement;
const menuItems = async (user: ReturnType<typeof userEvent.setup>, label: string) => {
  await user.click(screen.getByRole('button', { name: `Actions for ${label}` }));
  return screen.getByRole('menu', { name: `Actions for ${label}` });
};
const pick = async (user: ReturnType<typeof userEvent.setup>, label: string, item: string) => {
  const menu = await menuItems(user, label);
  await user.click(within(menu).getByRole('menuitem', { name: item }));
};

describe('BaseStorage: one card per base', () => {
  it('groups stored units under their base, and lists an empty base too', () => {
    render(<BaseStorage />);
    const ada = baseCard('Fort Ada');
    expect(within(ada).getByText('Tank #1')).toBeInTheDocument();
    expect(within(ada).getByText('Battleship #2')).toBeInTheDocument();
    expect(within(ada).getByText('Cruise Missile #3')).toBeInTheDocument();
    expect(within(ada).getByText('3 stored')).toBeInTheDocument();
    expect(within(baseCard('Military Base #2')).getByText('Nothing stored here.')).toBeInTheDocument();
    expect(within(baseCard('Military Base #2')).getByText('empty')).toBeInTheDocument();
  });

  it('every base is its own card (a section of its own)', () => {
    const { container } = render(<BaseStorage />);
    expect(container.querySelectorAll('section')).toHaveLength(2);
  });

  it('leaves out units on the board', () => {
    render(<BaseStorage />);
    expect(screen.queryByText('Tank #6')).not.toBeInTheDocument();
  });

  it('tags each stored unit Active or Dormant — one word for each state', () => {
    render(<BaseStorage />);
    expect(unitRow('Tank #1')).toHaveTextContent('Dormant');
    expect(unitRow('Battleship #2')).toHaveTextContent('Active');
    expect(screen.queryByText('Activated')).not.toBeInTheDocument();
  });

  it('shows a rider under its host, and a radar attached to the base on the base', () => {
    render(<BaseStorage />);
    expect(unitRow('Battleship #2')).toHaveTextContent('Carrying Cruise Missile');
    expect(baseCard('Fort Ada')).toHaveTextContent('Defense Radar #5 is attached to the base');
  });

  it('notes a base that is switched off', () => {
    render(<BaseStorage />);
    expect(baseCard('Military Base #2')).toHaveTextContent('Inactive');
  });

  it('shows health against its maximum, and the stats as one line', () => {
    render(<BaseStorage />);
    expect(unitRow('Tank #1')).toHaveTextContent('150 / 200');
    expect(unitRow('Tank #1')).toHaveTextContent('Damage 40 · Range 2 · Speed 3');
  });

  it('a missile shows no health and no attacks of its own', () => {
    render(<BaseStorage />);
    expect(within(unitRow('Cruise Missile #3')).getByLabelText('No health')).toBeInTheDocument();
    expect(within(unitRow('Cruise Missile #3')).getByLabelText('No attacks')).toBeInTheDocument();
  });

  // Founder, 2026-12-16: the hint is a hidden tooltip, "like how other pages do it".
  it('keeps the base\'s hint behind a ? button, in the founder\'s words', async () => {
    const user = userEvent.setup();
    render(<BaseStorage />);
    expect(screen.queryByText(/Dormant units cost no upkeep/)).not.toBeInTheDocument();
    await user.click(within(baseCard('Fort Ada')).getByRole('button', { name: 'About Fort Ada' }));
    expect(screen.getByText('Activate units to be able to combine pieces and place on the board. Dormant units cost no upkeep.')).toBeInTheDocument();
  });

  it('says so when the nation has no Military Base', () => {
    mockUseGameData.mockReturnValue({ units: [], facilities: [], unitTypes, hostingCompat, nationId: 'A', refresh });
    render(<BaseStorage />);
    expect(screen.getByText(/You have no Military Base/)).toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<BaseStorage />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no WCAG A/AA accessibility violations with a menu open', async () => {
    const user = userEvent.setup();
    const { baseElement } = render(<BaseStorage />);
    await menuItems(user, 'Battleship #2');
    expect(await axe(baseElement)).toHaveNoViolations();
  });
});

describe('BaseStorage actions, from the unit menu', () => {
  it('a dormant unit offers Activate; an active one Deactivate', async () => {
    const user = userEvent.setup();
    render(<BaseStorage />);
    let menu = await menuItems(user, 'Tank #1');
    expect(within(menu).getByRole('menuitem', { name: 'Activate' })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: 'Deactivate' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    menu = await menuItems(user, 'Battleship #2');
    expect(within(menu).getByRole('menuitem', { name: 'Deactivate' })).toBeInTheDocument();
  });

  it('activates a dormant unit with set_unit_active, re-reads, and says so in that base\'s card', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: 'SUCCESS: Tank #1 is active.', error: null });
    render(<BaseStorage />);
    await pick(user, 'Tank #1', 'Activate');
    expect(rpc).toHaveBeenCalledWith('set_unit_active', { p_unit_id: 1, p_active: true });
    expect(refresh).toHaveBeenCalled();
    expect(await within(baseCard('Fort Ada')).findByText('Tank #1 is active.')).toBeInTheDocument();
  });

  it('deactivates an active unit', async () => {
    const user = userEvent.setup();
    render(<BaseStorage />);
    await pick(user, 'Battleship #2', 'Deactivate');
    expect(rpc).toHaveBeenCalledWith('set_unit_active', { p_unit_id: 2, p_active: false });
  });

  it('shows the server\'s refusal word for word, and does not re-read', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: null, error: { message: 'That unit is not in one of your bases.' } });
    render(<BaseStorage />);
    await pick(user, 'Tank #1', 'Activate');
    expect(await screen.findByRole('alert')).toHaveTextContent('Error: That unit is not in one of your bases.');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('detaches a rider from its host with detach_rider', async () => {
    const user = userEvent.setup();
    render(<BaseStorage />);
    await pick(user, 'Battleship #2', 'Detach Cruise Missile #4');
    expect(rpc).toHaveBeenCalledWith('detach_rider', { p_rider_id: 4 });
    expect(refresh).toHaveBeenCalled();
  });

  // Founder, 2026-12-16 (R2-5): a radar on the base goes back into its storage from here; onto a
  // free cell beside it from the board.
  it('puts a radar attached to the base back into its storage with detach_radar_to_base', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: 'SUCCESS: Defense Radar #5 is back in Fort Ada.', error: null });
    render(<BaseStorage />);
    await user.click(screen.getByRole('button', { name: 'Put Defense Radar #5 back into Fort Ada' }));
    expect(rpc).toHaveBeenCalledWith('detach_radar_to_base', { p_rider_id: 5 });
    expect(refresh).toHaveBeenCalled();
  });

  it('offers Attach only for an ACTIVE missile, ICBM or radar', async () => {
    const user = userEvent.setup();
    render(<BaseStorage />);
    expect(within(await menuItems(user, 'Cruise Missile #3')).getByRole('menuitem', { name: 'Attach' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(within(await menuItems(user, 'Tank #1')).queryByRole('menuitem', { name: 'Attach' })).not.toBeInTheDocument();
  });

  it('attaches an active missile to an active host in the same base', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: 'SUCCESS: Cruise Missile #3 is attached to Battleship #2.', error: null });
    render(<BaseStorage />);
    await pick(user, 'Cruise Missile #3', 'Attach');
    const dialog = screen.getByRole('dialog', { name: 'Attach Cruise Missile #3' });
    await user.click(within(dialog).getByRole('radio', { name: 'Battleship #2' }));
    await user.click(within(dialog).getByRole('button', { name: 'Attach' }));
    expect(rpc).toHaveBeenCalledWith('attach_rider', { p_rider_id: 3, p_host_kind: 'unit', p_host_id: 2 });
    expect(refresh).toHaveBeenCalled();
  });

  it('renames a stored unit through the ownership-checked server function', async () => {
    const user = userEvent.setup();
    render(<BaseStorage />);
    await pick(user, 'Tank #1', 'Rename');
    await user.type(screen.getByLabelText('Name'), 'Old Ironsides');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(rpc).toHaveBeenCalledWith('rename_piece', { p_kind: 'unit', p_id: 1, p_name: 'Old Ironsides' });
  });

  it('never offers an attack', async () => {
    const user = userEvent.setup();
    render(<BaseStorage />);
    expect(within(await menuItems(user, 'Battleship #2')).queryByRole('menuitem', { name: /attack|launch/i })).not.toBeInTheDocument();
  });
});

// Founder, 2026-12-16 (R2-7, R3-9): Troops combine up to four; in a base only while active.
describe('BaseStorage groups of Troops', () => {
  const troopsTypes = [...unitTypes, { unit_type: 'Troops', class: 'Army', max_health: 15, num_attacks: 1, damage: 10, attack_range: 2, speed: 2 }];
  const troopsUnits = [
    unit({ global_id: 20, type_id: 3, unit_type: 'Troops', inactive_facility: 10, health: 40, group_size: 3, attacks_remaining: 2 }),
    unit({ global_id: 21, type_id: 4, unit_type: 'Troops', inactive_facility: 10, health: 15 }),
    unit({ global_id: 22, type_id: 5, unit_type: 'Troops', inactive_facility: 10, health: 15, is_active: false }),
  ];
  beforeEach(() => {
    mockUseGameData.mockReturnValue({ units: troopsUnits, facilities, unitTypes: troopsTypes, hostingCompat, nationId: 'A', refresh });
  });

  it('shows a group with its size, its pooled health, its whole damage and its ready members', () => {
    render(<BaseStorage />);
    const row = unitRow('Troops #3 ×3');
    expect(row).toHaveTextContent('40 / 45');
    expect(row).toHaveTextContent('Damage 30 (3 × 10)');
    expect(within(row).getByRole('img', { name: '2 of 3 attacks left' })).toBeInTheDocument();
    expect(row).toHaveTextContent('2 of 3 ready');
  });

  it('offers Combine on an active unit another can join, and Split on a group', async () => {
    const user = userEvent.setup();
    render(<BaseStorage />);
    let menu = await menuItems(user, 'Troops #3 ×3');
    expect(within(menu).getByRole('menuitem', { name: 'Combine' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Split' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    menu = await menuItems(user, 'Troops #4');
    expect(within(menu).getByRole('menuitem', { name: 'Combine' })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: 'Split' })).not.toBeInTheDocument();
  });

  it('a dormant one offers Combine or split greyed out, saying to activate it first', async () => {
    const user = userEvent.setup();
    render(<BaseStorage />);
    const menu = await menuItems(user, 'Troops #5');
    const item = within(menu).getByRole('menuitem', { name: /Combine or split/ });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    expect(item).toHaveTextContent('To combine or split, activate this Troops in the base first.');
    await user.click(item);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('combines through combine_units and re-reads the game', async () => {
    const user = userEvent.setup();
    render(<BaseStorage />);
    await pick(user, 'Troops #4', 'Combine');
    const dialog = screen.getByRole('dialog', { name: 'Combine Troops #4' });
    await user.click(within(dialog).getByRole('button', { name: 'Combine' }));
    expect(rpc).toHaveBeenCalledWith('combine_units', { p_unit_id: 21, p_other_id: 20 });
    expect(refresh).toHaveBeenCalled();
  });

  it('splits a group in the base through split_group, with no cell', async () => {
    const user = userEvent.setup();
    render(<BaseStorage />);
    await pick(user, 'Troops #3 ×3', 'Split');
    await user.click(screen.getByRole('button', { name: 'Split off 1' }));
    expect(rpc).toHaveBeenCalledWith('split_group', { p_unit_id: 20, p_count: 1 });
  });

  it('has no WCAG A/AA accessibility violations with the Split window open', async () => {
    const user = userEvent.setup();
    const { baseElement } = render(<BaseStorage />);
    await pick(user, 'Troops #3 ×3', 'Split');
    expect(await axe(baseElement)).toHaveNoViolations();
  });
});
