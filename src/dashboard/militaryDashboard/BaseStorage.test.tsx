// The units in your Military Bases (founder's military rules, 2026-12-15). Replaces the old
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

const baseCard = (name: string) => screen.getByRole('heading', { name }).parentElement as HTMLElement;
const unitRow = (label: string) => screen.getByText(label).closest('li') as HTMLElement;

describe('BaseStorage lists the pieces in each base', () => {
  it('groups stored units under their base, and lists an empty base too', () => {
    render(<BaseStorage />);
    const ada = baseCard('Fort Ada (Military Base #1)');
    expect(within(ada).getByText('Tank #1')).toBeInTheDocument();
    expect(within(ada).getByText('Battleship #2')).toBeInTheDocument();
    expect(within(ada).getByText('Cruise Missile #3')).toBeInTheDocument();
    expect(within(baseCard('Military Base #2')).getByText('Nothing stored here.')).toBeInTheDocument();
  });

  it('leaves out units on the board', () => {
    render(<BaseStorage />);
    expect(screen.queryByText('Tank #6')).not.toBeInTheDocument();
  });

  it('says which pieces are dormant and which are activated', () => {
    render(<BaseStorage />);
    expect(unitRow('Tank #1')).toHaveTextContent('Dormant');
    expect(unitRow('Battleship #2')).toHaveTextContent('Activated');
  });

  it('shows a rider under its host, and a radar attached to the base on the base', () => {
    render(<BaseStorage />);
    expect(unitRow('Battleship #2')).toHaveTextContent('Carrying: Cruise Missile');
    expect(baseCard('Fort Ada (Military Base #1)')).toHaveTextContent('Attached to the base: Defense Radar #5');
  });

  it('notes a base that is switched off', () => {
    render(<BaseStorage />);
    expect(baseCard('Military Base #2')).toHaveTextContent('Inactive');
  });

  it('shows the stored unit\'s health against its maximum', () => {
    render(<BaseStorage />);
    expect(within(unitRow('Tank #1')).getByText('Health').nextElementSibling).toHaveTextContent('150 / 200');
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
});

describe('BaseStorage actions', () => {
  it('activates a dormant unit with set_unit_active and re-reads the game', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: 'SUCCESS: Tank #1 is activated.', error: null });
    render(<BaseStorage />);

    await user.click(screen.getByRole('button', { name: 'Activate Tank #1' }));

    expect(rpc).toHaveBeenCalledWith('set_unit_active', { p_unit_id: 1, p_active: true });
    expect(refresh).toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent('Tank #1 is activated.');
  });

  it('deactivates an activated unit', async () => {
    const user = userEvent.setup();
    render(<BaseStorage />);
    await user.click(screen.getByRole('button', { name: 'Deactivate Battleship #2' }));
    expect(rpc).toHaveBeenCalledWith('set_unit_active', { p_unit_id: 2, p_active: false });
  });

  it('shows the server\'s refusal word for word, and does not re-read', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: null, error: { message: 'That unit is not in one of your bases.' } });
    render(<BaseStorage />);

    await user.click(screen.getByRole('button', { name: 'Activate Tank #1' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Error: That unit is not in one of your bases.');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('detaches a rider from a host stored in the base with detach_rider', async () => {
    const user = userEvent.setup();
    render(<BaseStorage />);
    await user.click(screen.getByRole('button', { name: 'Detach Cruise Missile #4 from Battleship #2' }));
    expect(rpc).toHaveBeenCalledWith('detach_rider', { p_rider_id: 4 });
    expect(refresh).toHaveBeenCalled();
  });

  // Founder, 2026-12-16 (R2-5): a radar detached from a Military Base — "Let's give an option for
  // either". Back into the base is here; the cell beside it is on the board.
  it('puts a radar attached to the base back into its storage with detach_radar_to_base', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: 'SUCCESS: Defense Radar #5 is back in Fort Ada, activated.', error: null });
    render(<BaseStorage />);
    const ada = baseCard('Fort Ada (Military Base #1)');
    expect(ada).toHaveTextContent('open the base on the board to put it on a free cell next to it');

    await user.click(within(ada).getByRole('button', { name: 'Put Defense Radar #5 back into Fort Ada (Military Base #1)' }));

    expect(rpc).toHaveBeenCalledWith('detach_radar_to_base', { p_rider_id: 5 });
    expect(refresh).toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent('Defense Radar #5 is back in Fort Ada, activated.');
  });

  it('shows the server’s refusal to put the radar back word for word', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: null, error: { message: 'That base is switched off.' } });
    render(<BaseStorage />);
    await user.click(screen.getByRole('button', { name: /Put Defense Radar #5 back into/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Error: That base is switched off.');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('offers Attach only for an ACTIVATED missile, ICBM or radar', () => {
    render(<BaseStorage />);
    expect(screen.getByRole('button', { name: 'Attach Cruise Missile #3' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Attach Tank #1' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Attach Battleship #2' })).not.toBeInTheDocument();
  });

  it('attaches an activated missile to an activated host in the same base', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: 'SUCCESS: Cruise Missile #3 is attached to Battleship #2.', error: null });
    render(<BaseStorage />);

    await user.click(screen.getByRole('button', { name: 'Attach Cruise Missile #3' }));
    const dialog = screen.getByRole('dialog', { name: 'Attach Cruise Missile #3' });
    await user.click(within(dialog).getByRole('radio', { name: 'Battleship #2' }));
    await user.click(within(dialog).getByRole('button', { name: 'Attach' }));

    expect(rpc).toHaveBeenCalledWith('attach_rider', { p_rider_id: 3, p_host_kind: 'unit', p_host_id: 2 });
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent('Cruise Missile #3 is attached to Battleship #2.');
  });

  it('renames a stored unit through the ownership-checked server function', async () => {
    const user = userEvent.setup();
    render(<BaseStorage />);
    await user.click(screen.getByRole('button', { name: 'Rename Tank #1' }));
    await user.type(screen.getByLabelText('Name'), 'Old Ironsides');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(rpc).toHaveBeenCalledWith('rename_piece', { p_kind: 'unit', p_id: 1, p_name: 'Old Ironsides' });
  });

  it('has no WCAG A/AA accessibility violations after an action', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: null, error: { message: 'Refused.' } });
    const { container } = render(<BaseStorage />);
    await user.click(screen.getByRole('button', { name: 'Activate Tank #1' }));
    await screen.findByRole('alert');
    expect(await axe(container)).toHaveNoViolations();
  });
});

// Founder, 2026-12-16 (R2-7): "Troops should be able to combine into a larger troups that can move
// as one and attack as one … Up to four pieces would be a good limit." In a base: two activated
// units of one type combine; a group splits, the members split off staying stored with it.
describe('BaseStorage groups of Troops', () => {
  const troopsTypes = [...unitTypes, { unit_type: 'Troops', class: 'Army', max_health: 15, num_attacks: 1, damage: 10, attack_range: 2, speed: 2 }];
  const troopsUnits = [
    unit({ global_id: 20, type_id: 3, unit_type: 'Troops', inactive_facility: 10, health: 40, group_size: 3 }),
    unit({ global_id: 21, type_id: 4, unit_type: 'Troops', inactive_facility: 10, health: 15 }),
    unit({ global_id: 22, type_id: 5, unit_type: 'Troops', inactive_facility: 10, health: 15, is_active: false }),
  ];
  beforeEach(() => {
    mockUseGameData.mockReturnValue({ units: troopsUnits, facilities, unitTypes: troopsTypes, hostingCompat, nationId: 'A', refresh });
  });

  it('shows a group with its size, its pooled health and its whole damage', () => {
    render(<BaseStorage />);
    const row = unitRow('Troops #3 ×3');
    expect(within(row).getByText('Health').nextElementSibling).toHaveTextContent('40 / 45');
    expect(within(row).getByText('Damage').nextElementSibling).toHaveTextContent('30 (3 × 10)');
  });

  it('offers Combine on an activated unit another can join, and Split on a group', () => {
    render(<BaseStorage />);
    expect(screen.getByRole('button', { name: 'Combine Troops #3 ×3' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Split Troops #3 ×3' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Combine Troops #4' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Split Troops #4' })).not.toBeInTheDocument();
    // Dormant: it must be activated before it combines.
    expect(screen.queryByRole('button', { name: 'Combine Troops #5' })).not.toBeInTheDocument();
    // A Tank never groups.
    expect(screen.queryByRole('button', { name: /^Combine Tank/ })).not.toBeInTheDocument();
  });

  it('combines through combine_units and re-reads the game', async () => {
    const user = userEvent.setup();
    render(<BaseStorage />);
    await user.click(screen.getByRole('button', { name: 'Combine Troops #4' }));
    expect(screen.getByRole('dialog', { name: 'Combine Troops #4' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Combine' }));
    expect(rpc).toHaveBeenCalledWith('combine_units', { p_unit_id: 21, p_other_id: 20 });
    expect(refresh).toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent('done');
  });

  it('splits a group in the base through split_group, with no cell', async () => {
    const user = userEvent.setup();
    render(<BaseStorage />);
    await user.click(screen.getByRole('button', { name: 'Split Troops #3 ×3' }));
    await user.click(screen.getByRole('button', { name: 'Split off 1' }));
    expect(rpc).toHaveBeenCalledWith('split_group', { p_unit_id: 20, p_count: 1 });
  });

  // R3-9 (founder, 2026-12-16): combining and splitting in a base is "fine as long as they are
  // activated in the base". A dormant group offers neither, and says why.
  it('a dormant group in the base offers no Combine or Split, and says to activate it first', async () => {
    mockUseGameData.mockReturnValue({
      units: [...troopsUnits, unit({ global_id: 23, type_id: 6, unit_type: 'Troops', inactive_facility: 10, health: 30, group_size: 2, is_active: false })],
      facilities, unitTypes: troopsTypes, hostingCompat, nationId: 'A', refresh,
    });
    const { container } = render(<BaseStorage />);
    expect(screen.queryByRole('button', { name: 'Split Troops #6 ×2' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Combine Troops #6 ×2' })).not.toBeInTheDocument();
    expect(within(unitRow('Troops #6 ×2')).getByText('To combine or split, activate these Troops in the base first.')).toBeInTheDocument();
    expect(within(unitRow('Troops #5')).getByText('To combine or split, activate this Troops in the base first.')).toBeInTheDocument();
    // An activated one shows no such line.
    expect(within(unitRow('Troops #4')).queryByText(/activate .* in the base first/)).not.toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no WCAG A/AA accessibility violations with the Split window open', async () => {
    const user = userEvent.setup();
    const { baseElement } = render(<BaseStorage />);
    await user.click(screen.getByRole('button', { name: 'Split Troops #3 ×3' }));
    expect(await axe(baseElement)).toHaveNoViolations();
  });
});

describe('BaseStorage card width', () => {
  // Founder, 2026-12-03: the stacked panels are the same width whether or not they hold anything.
  it('fills the panel rather than shrinking to its contents', () => {
    const { container } = render(<BaseStorage />);
    expect(container.querySelector('section')).toHaveStyle({ width: '100%' });
  });
});
