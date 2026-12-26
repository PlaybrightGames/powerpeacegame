// The "Not placed yet" and "On the board" cards of the Military page (founder, 2026-12-16 redesign:
// each section its own card, every unit listed once, its actions in one "⋯" menu, "Store in base"
// only for a piece "parked in a cell next to a base").
//
// Regression kept from the old Active Units table (playtest): "the bottom unit … has their
// demobilize button cut off". App.css's global `section { overflow-x: auto }` makes every card a
// scroll container on both axes, so the menu is portalled to <body>; it must NOT be inside the card.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

// `useLiveBoard` would fetch the whole board (scaling invariant 1). These cards never call it.
const mockLiveBoard = vi.fn();
vi.mock('../../GameContext', () => ({ useGameData: vi.fn(), useLiveBoard: () => mockLiveBoard() }));
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: vi.fn().mockResolvedValue({ data: null, error: null }) } }));

import { UnitsCard } from './UnitsCard';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
const mockUseGameData = useGameData as unknown as Mock;
const rpc = supabase.rpc as unknown as Mock;

/** A unit on the board, on a cell touching Fort Ada (Military Base #1, at 0,0), unless overridden. */
function unit(overrides: Record<string, unknown> = {}) {
  return {
    global_id: 1, type_id: 1, unit_type: 'Troops', health: 100, max_health: 100, nation_id: 'A',
    is_active: true, attacks_remaining: 1, planet_id: 'p1', q: 1, r: 0,
    hosting: null, host_unit: null, host_facility: null, inactive_facility: null, custom_name: null,
    ...overrides,
  };
}
const roster = (over: Record<string, unknown> = {}) => unit({ planet_id: null, q: null, r: null, ...over });

const unitTypes = [
  { unit_type: 'Troops', class: 'Army', max_health: 100, num_attacks: 1, damage: 10, attack_range: 1, speed: 2 },
  { unit_type: 'Tank', class: 'Army', max_health: 200, num_attacks: 2, damage: 40, attack_range: 2, speed: 3 },
  { unit_type: 'Truck', class: 'Trade', max_health: 50, num_attacks: 0, damage: 0, attack_range: 0, speed: 4, is_shipment_enabled: true },
  { unit_type: 'Worker', class: 'Labor', max_health: 10, num_attacks: 0, damage: 0, attack_range: 0, speed: 1 },
  { unit_type: 'Cruise Missile', class: 'Projectile', max_health: 0, num_attacks: 0, damage: 25, attack_range: 24, speed: 6 },
];
const hostingCompat = [
  { rider_type: 'Cruise Missile', host_type: 'Tank', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
];
const facilities = [
  { global_id: 10, type_id: 1, facility_type: 'Military Base', custom_name: 'Fort Ada', is_active: true, owner_nation: 'A', planet_id: 'p1', q: 0, r: 0 },
  { global_id: 11, type_id: 2, facility_type: 'Military Base', is_active: false, owner_nation: 'A', planet_id: 'p1', q: 5, r: 5 },
  { global_id: 12, type_id: 3, facility_type: 'Copper Mine', is_active: true, owner_nation: 'A', planet_id: 'p1', q: 2, r: 2 },
];

let refresh: Mock;
const context = (units: unknown[]) => ({ units, unitTypes, facilities, hostingCompat, refresh });
beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: null, error: null });
  refresh = vi.fn().mockResolvedValue(undefined);
  mockUseGameData.mockReturnValue(context([
    unit({ global_id: 1, type_id: 1 }),                                  // next to Fort Ada
    unit({ global_id: 2, type_id: 2, unit_type: 'Tank', q: 4, r: 0, health: 120 }), // far from any base
    unit({ global_id: 3, type_id: 1, unit_type: 'Cruise Missile', planet_id: null, q: null, r: null, hosting: 'attachment', host_unit: 2 }),
    unit({ global_id: 4, type_id: 1, unit_type: 'Truck', q: 6, r: 0 }),
    unit({ global_id: 5, type_id: 1, unit_type: 'Worker', q: 7, r: 0 }),
    roster({ global_id: 6, type_id: 6 }),
    unit({ global_id: 7, type_id: 7, unit_type: 'Tank', planet_id: null, q: null, r: null, inactive_facility: 10 }),
  ]));
});

const card = (title: string) => screen.getByRole('region', { name: title });
const unitRow = (label: string) => screen.getByText(label).closest('li') as HTMLElement;
const openMenu = async (user: ReturnType<typeof userEvent.setup>, label: string) => {
  await user.click(screen.getByRole('button', { name: `Actions for ${label}` }));
  return screen.getByRole('menu', { name: `Actions for ${label}` });
};

describe('On the board card', () => {
  it('lists only units on the board — no workers, shipping units, riders, stored or unplaced units', () => {
    render(<UnitsCard group="placed" />);
    const list = within(card('On the board'));
    expect(list.getByText('Troops #1')).toBeInTheDocument();
    expect(list.getByText('Tank #2')).toBeInTheDocument();
    expect(list.queryByText(/Truck|Worker|Cruise Missile #1|Troops #6|Tank #7/)).not.toBeInTheDocument();
    expect(list.getByText('2')).toBeInTheDocument(); // the count
  });

  it('shows stats as one line, health, the attacks left, what it carries and the base it is next to', () => {
    render(<UnitsCard group="placed" />);
    const tank = unitRow('Tank #2');
    expect(tank).toHaveTextContent('Damage 40 · Range 2 · Speed 3');
    expect(tank).toHaveTextContent('120 / 200');
    expect(tank).toHaveTextContent('Carrying Cruise Missile');
    expect(within(tank).getByRole('img', { name: '1 of 2 attacks left' })).toBeInTheDocument();
    expect(unitRow('Troops #1')).toHaveTextContent('Next to Fort Ada');
  });

  it('shows one big sword and a count, not one mark per attack (founder: "even bigger")', () => {
    render(<UnitsCard group="placed" />);
    const attacks = within(unitRow('Tank #2')).getByRole('img', { name: '1 of 2 attacks left' });
    const swords = attacks.querySelectorAll('[data-sword]');
    expect(swords).toHaveLength(1);
    // A drawn icon at a fixed size: the ⚔ character drew small in phone fonts.
    expect(swords[0].tagName.toLowerCase()).toBe('svg');
    expect(swords[0]).toHaveAttribute('width', '24');
    expect(attacks).toHaveTextContent('1 of 2');
  });

  it('labels the Health and Attacks left columns with a heading row over the list', () => {
    const { container } = render(<UnitsCard group="placed" />);
    const head = container.querySelector('.unit-list-head');
    expect(head).toHaveTextContent('Health');
    expect(head).toHaveTextContent('Attacks left');
    // The rows label themselves for screen readers; the headings are visual only.
    expect(head).toHaveAttribute('aria-hidden', 'true');
  });

  it('offers "Store in Fort Ada" only to a unit parked next to it', async () => {
    const user = userEvent.setup();
    render(<UnitsCard group="placed" />);
    expect(within(await openMenu(user, 'Troops #1')).getByRole('menuitem', { name: 'Store in Fort Ada' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    const far = await openMenu(user, 'Tank #2');
    expect(within(far).queryByRole('menuitem', { name: /Store/ })).not.toBeInTheDocument();
    expect(within(far).getByRole('menuitem', { name: 'Rename' })).toBeInTheDocument();
  });

  it('never offers an attack (R3-8), and never reads the board', async () => {
    const user = userEvent.setup();
    render(<UnitsCard group="placed" />);
    expect(within(await openMenu(user, 'Tank #2')).queryByRole('menuitem', { name: /attack|launch/i })).not.toBeInTheDocument();
    expect(mockLiveBoard).not.toHaveBeenCalled();
  });

  it('says so when nothing is on the board', () => {
    mockUseGameData.mockReturnValue(context([roster()]));
    render(<UnitsCard group="placed" />);
    expect(screen.getByText('No units on the board.')).toBeInTheDocument();
  });

  it('opens the menu OUTSIDE the card, so a bottom row cannot be cut off', async () => {
    const user = userEvent.setup();
    const { container } = render(<UnitsCard group="placed" />);
    const menu = await openMenu(user, 'Tank #2');
    expect(container.querySelector('section')!.contains(menu)).toBe(false);
  });

  it('closes the menu on Escape and on a click outside it', async () => {
    const user = userEvent.setup();
    render(<UnitsCard group="placed" />);
    await openMenu(user, 'Tank #2');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    await openMenu(user, 'Tank #2');
    await user.click(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations (menu closed and open)', async () => {
    const user = userEvent.setup();
    const { baseElement } = render(<UnitsCard group="placed" />);
    expect(await axe(baseElement)).toHaveNoViolations();
    await openMenu(user, 'Troops #1');
    expect(await axe(baseElement)).toHaveNoViolations();
  });
});

describe('Not placed yet card', () => {
  it('lists units built but never placed, and can store them in any base', async () => {
    const user = userEvent.setup();
    render(<UnitsCard group="notPlaced" />);
    expect(within(card('Not placed yet')).getByText('Troops #6')).toBeInTheDocument();
    expect(within(await openMenu(user, 'Troops #6')).getByRole('menuitem', { name: 'Store in a base' })).toBeInTheDocument();
  });

  it('is left out entirely when nothing is waiting to be placed', () => {
    mockUseGameData.mockReturnValue(context([unit()]));
    const { container } = render(<UnitsCard group="notPlaced" />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Store in a base window', () => {
  // No active/dormant choice any more: everything stored is dormant (founder, 2026-12-25).
  it('for a unit next to one base: names the base, asks nothing more, stores', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: 'SUCCESS: Troops #1 is in Fort Ada.', error: null });
    render(<UnitsCard group="placed" />);
    await user.click(within(await openMenu(user, 'Troops #1')).getByRole('menuitem', { name: 'Store in Fort Ada' }));
    const dialog = screen.getByRole('dialog', { name: 'Store Troops #1' });
    expect(dialog).toHaveTextContent('Base: Fort Ada (Military Base #1)');
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument();
    expect(dialog).toHaveTextContent('costs no upkeep there');
    await user.click(within(dialog).getByRole('button', { name: 'Store' }));
    expect(rpc).toHaveBeenCalledWith('store_unit', { p_unit_id: 1, p_base_id: 10 });
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent('Troops #1 is in Fort Ada.');
  });

  it('for a unit not placed yet: picks from every base, the unusable ones disabled', async () => {
    const user = userEvent.setup();
    render(<UnitsCard group="notPlaced" />);
    await user.click(within(await openMenu(user, 'Troops #6')).getByRole('menuitem', { name: 'Store in a base' }));
    expect(screen.getByRole('option', { name: 'Fort Ada (Military Base #1)' })).toBeEnabled();
    expect(screen.getByRole('option', { name: 'Military Base #2 (inactive)' })).toBeDisabled();
    expect(screen.queryByRole('option', { name: /Copper Mine/ })).not.toBeInTheDocument();
  });

  it('shows the server\'s refusal word for word and keeps the window open', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: null, error: { message: 'That unit is still moving.' } });
    render(<UnitsCard group="placed" />);
    await user.click(within(await openMenu(user, 'Troops #1')).getByRole('menuitem', { name: 'Store in Fort Ada' }));
    await user.click(screen.getByRole('button', { name: 'Store' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not stored: That unit is still moving.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('has no WCAG A/AA accessibility violations with the window open', async () => {
    const user = userEvent.setup();
    const { baseElement } = render(<UnitsCard group="notPlaced" />);
    await user.click(within(await openMenu(user, 'Troops #6')).getByRole('menuitem', { name: 'Store in a base' }));
    expect(await axe(baseElement)).toHaveNoViolations();
  });
});

describe('Rename', () => {
  it('renames a unit from its menu, through the ownership-checked server function', async () => {
    const user = userEvent.setup();
    render(<UnitsCard group="placed" />);
    await user.click(within(await openMenu(user, 'Tank #2')).getByRole('menuitem', { name: 'Rename' }));
    await user.type(screen.getByLabelText('Name'), 'Old Ironsides');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(rpc).toHaveBeenCalledWith('rename_piece', { p_kind: 'unit', p_id: 2, p_name: 'Old Ironsides' });
  });

  it('shows a named unit by its name, with its type label beside it', () => {
    mockUseGameData.mockReturnValue(context([unit({ global_id: 2, type_id: 2, unit_type: 'Tank', custom_name: 'Old Ironsides' })]));
    render(<UnitsCard group="placed" />);
    expect(screen.getByText('Old Ironsides')).toBeInTheDocument();
    expect(screen.getByText('Tank #2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Actions for Old Ironsides' })).toBeInTheDocument();
  });
});

// Founder, 2026-12-16: each card's hint is a hidden tooltip, "like how other pages do it".
describe('card hints', () => {
  it.each([
    ['placed', 'On the board', 'Attack and move from the board. Park a unit next to a base to store it there.'],
    ['notPlaced', 'Not placed yet', 'Built but not on the board. Store it in any base or place it using the board.'],
  ] as const)('%s: hidden until its ? is clicked', async (group, title, hint) => {
    const user = userEvent.setup();
    render(<UnitsCard group={group} />);
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `About ${title}` }));
    expect(screen.getByText(hint)).toBeInTheDocument();
  });
});
