// Tests for the Store (FactoryStore).
//
// Regression under test (playtest): "Store should save view when players go to
// another game tab". Dashboard.tsx renders each panel conditionally, so switching
// tabs unmounts the Store and both view selections (what to build, and at which
// factory) were reset. The view is now persisted to sessionStorage; unmounting and
// remounting must restore it.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: vi.fn().mockResolvedValue({ error: null }) } }));

import { FactoryStore, readStoreView, writeStoreView, STORE_VIEW_STORAGE_KEY } from './Store';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
const mockUseGameData = useGameData as unknown as Mock;
const rpc = supabase.rpc as unknown as Mock;

const factories = [
  { global_id: 10, type_id: 1, facility_type: 'Factory', is_active: true, steel: 5000, aluminum: 5000 },
  { global_id: 20, type_id: 2, facility_type: 'Heavy Factory', is_active: true, steel: 5000, aluminum: 5000 },
];

const facilityTypes = [
  { facility_type: 'Factory', mfg_level: 3, factory_lvl: 1, is_purchasable: true, output_type: 'Steel', build_time: 2, steel_cost: 100 },
  { facility_type: 'Heavy Factory', mfg_level: 3, factory_lvl: 1, is_purchasable: true, output_type: 'Steel', build_time: 4, steel_cost: 200 },
];

const unitTypes = [
  { unit_type: 'Troops', class: 'Infantry', factory_lvl: 1, build_time: 1, treasury_cost: 100 },
  { unit_type: 'Tank', class: 'Armor', factory_lvl: 2, build_time: 3, steel_cost: 300 },
];

function context(overrides: Record<string, unknown> = {}) {
  return {
    facilities: factories,
    facilityTypes,
    unitTypes,
    nation: { id: 'A', treasury: 100000 },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: null, error: null });
  sessionStorage.clear();
  mockUseGameData.mockReturnValue(context());
});

describe('Store view persistence helpers', () => {
  it('returns defaults when nothing is stored', () => {
    expect(readStoreView()).toEqual({ selectedType: 'unit', selectedFactoryId: null });
  });

  it('round-trips a stored view', () => {
    writeStoreView({ selectedType: 'facility', selectedFactoryId: 20 });
    expect(readStoreView()).toEqual({ selectedType: 'facility', selectedFactoryId: 20 });
  });

  it('falls back to defaults on corrupt or unexpected stored data', () => {
    sessionStorage.setItem(STORE_VIEW_STORAGE_KEY, 'not json');
    expect(readStoreView()).toEqual({ selectedType: 'unit', selectedFactoryId: null });

    sessionStorage.setItem(STORE_VIEW_STORAGE_KEY, JSON.stringify({ selectedType: 'weapon', selectedFactoryId: 'abc' }));
    expect(readStoreView()).toEqual({ selectedType: 'unit', selectedFactoryId: null });
  });

  it('does not throw when storage is unavailable', () => {
    expect(() => writeStoreView({ selectedType: 'unit', selectedFactoryId: 1 }, null)).not.toThrow();
    expect(readStoreView(null)).toEqual({ selectedType: 'unit', selectedFactoryId: null });
  });
});

describe('FactoryStore view is restored across tab switches', () => {
  it('defaults to building a unit at the first factory', () => {
    render(<FactoryStore />);
    expect(screen.getByLabelText('What to build')).toHaveValue('unit');
    expect(screen.getByLabelText('Build location (factory)')).toHaveValue('10');
  });

  it('restores the selected type and factory after unmount/remount', async () => {
    const user = userEvent.setup();
    const first = render(<FactoryStore />);

    await user.selectOptions(screen.getByLabelText('What to build'), 'facility');
    await user.selectOptions(screen.getByLabelText('Build location (factory)'), '20');

    // Switching game tabs unmounts the panel entirely.
    first.unmount();
    render(<FactoryStore />);

    expect(screen.getByLabelText('What to build')).toHaveValue('facility');
    expect(screen.getByLabelText('Build location (factory)')).toHaveValue('20');
  });

  it('falls back to the first factory when the remembered one is gone', () => {
    writeStoreView({ selectedType: 'facility', selectedFactoryId: 999 });
    render(<FactoryStore />);

    expect(screen.getByLabelText('What to build')).toHaveValue('facility');
    expect(screen.getByLabelText('Build location (factory)')).toHaveValue('10');
  });

  it('keeps the remembered factory while game data is still loading', () => {
    writeStoreView({ selectedType: 'unit', selectedFactoryId: 20 });
    mockUseGameData.mockReturnValue(context({ facilities: [] }));

    render(<FactoryStore />);
    // No factories yet — the remembered id must survive until the data arrives.
    expect(readStoreView().selectedFactoryId).toBe(20);
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<FactoryStore />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('FactoryStore leaves tabled facilities out', () => {
  it('does not offer a facility tabled for this game', () => {
    // Founder, 2026-12-15: the Asteroid Miner is not part of this playtest. The server refuses the
    // order anyway; the store must not offer it in the first place.
    writeStoreView({ selectedType: 'facility', selectedFactoryId: 10 });
    mockUseGameData.mockReturnValue(
      context({
        facilityTypes: [
          ...facilityTypes,
          { facility_type: 'Barn', mfg_level: 0, factory_lvl: 1, is_purchasable: true, output_type: 'Food', build_time: 1, is_available: true },
          { facility_type: 'Asteroid Miner', mfg_level: 0, factory_lvl: 1, is_purchasable: true, output_type: 'Platinum', build_time: 1, is_available: false },
        ],
      }),
    );
    render(<FactoryStore />);
    expect(screen.getAllByText('Barn').length).toBeGreaterThan(0);
    expect(screen.queryByText('Asteroid Miner')).not.toBeInTheDocument();
  });
});

// Founder's military rules (2026-12-15), rule 1: a military piece built in the store either goes
// straight into a Military Base as a dormant unit, or is placed on the board like any other piece.
// A tabled type (Nuclear Warhead) is not in the game at all. Troops are an ordinary factory build:
// 1 Worker -> 2 Troops, no money (founder, 2026-12-17).
describe('FactoryStore and military units', () => {
  const militaryTypes = [
    { unit_type: 'Tank', class: 'Army', factory_lvl: 1, build_time: 3, steel_cost: 300 },
    { unit_type: 'Truck', class: 'Trade', factory_lvl: 1, build_time: 1, steel_cost: 50 },
    { unit_type: 'Troops', class: 'Army', factory_lvl: 1, build_time: 1, worker_cost: 1, units_per_order: 2 },
    { unit_type: 'Nuclear Warhead', class: 'Projectile', factory_lvl: 1, build_time: 4, treasury_cost: 100, is_available: false },
  ];
  const withBases = [
    ...factories,
    { global_id: 30, type_id: 1, facility_type: 'Military Base', custom_name: 'Fort Ada', is_active: true, planet_id: 'p1', q: 0, r: 0 },
    { global_id: 31, type_id: 2, facility_type: 'Military Base', custom_name: null, is_active: true, planet_id: 'p1', q: 5, r: 0 },
    // Not on the board: stores nothing (founder, 2026-12-25), so it is listed but cannot be picked.
    { global_id: 32, type_id: 3, facility_type: 'Military Base', custom_name: null, is_active: true, planet_id: null, q: null, r: null },
  ];

  beforeEach(() => {
    mockUseGameData.mockReturnValue(context({ unitTypes: militaryTypes, facilities: withBases }));
  });

  const openCard = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(screen.getByRole('button', { name: new RegExp(`^${name}\\b`) }));
  };

  it('hides unit types that are not for sale or not in this game', () => {
    render(<FactoryStore />);
    expect(screen.getByText('Tank')).toBeInTheDocument();
    expect(screen.queryByText('Nuclear Warhead')).not.toBeInTheDocument();
  });

  // Founder, 2026-12-17: "there is no need for this troop/worker message at all. the troop should
  // show up as a unit as it did before, being built by whatever tier factory before. ... the worker
  // should not be currently placed in a facility, but it is fine if they were before."
  const workers = [
    { global_id: 70, unit_type: 'Worker', worked_facility: 1 },                      // working: never used
    { global_id: 71, unit_type: 'Worker', worked_facility: null, planet_id: 'p1', q: 1, r: 1 }, // on the board: fine
  ];

  it('regression: Troops are an ordinary factory card, 2 per order, costing 1 Worker', () => {
    mockUseGameData.mockReturnValue(context({ unitTypes: militaryTypes, facilities: withBases, units: workers }));
    render(<FactoryStore />);
    const troops = screen.getByRole('button', { name: /^Troops ×2\b/ });
    expect(troops).toHaveAttribute('aria-disabled', 'false');
    expect(troops).toHaveTextContent('Workers 1 / 1');
    expect(screen.queryByText(/1 Worker → 2 Troops/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No Worker is free/)).not.toBeInTheDocument();
  });

  it('cannot be bought when every Worker is working at a facility', () => {
    mockUseGameData.mockReturnValue(context({ unitTypes: militaryTypes, facilities: withBases, units: [workers[0]] }));
    render(<FactoryStore />);
    const troops = screen.getByRole('button', { name: /^Troops ×2\b/ });
    expect(troops).toHaveAttribute('aria-disabled', 'true');
    expect(troops).toHaveTextContent('Workers 0 / 1');
  });

  it('orders them through the factory like any unit, saying what it uses', async () => {
    const user = userEvent.setup();
    mockUseGameData.mockReturnValue(context({ unitTypes: militaryTypes, facilities: withBases, units: workers }));
    render(<FactoryStore />);
    await user.click(screen.getByRole('button', { name: /^Troops ×2\b/ }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Order 2x Troops?');
    expect(dialog).toHaveTextContent('Uses up 1 Worker not working at a facility.');
  });

  it('leaves Troops out of the factory list when they are not in this game', () => {
    mockUseGameData.mockReturnValue(
      context({ unitTypes: militaryTypes.map((t) => (t.unit_type === 'Troops' ? { ...t, is_available: false } : t)), facilities: withBases, units: workers }),
    );
    render(<FactoryStore />);
    expect(screen.queryByRole('button', { name: /^Troops\b/ })).not.toBeInTheDocument();
  });

  it('offers "Send to base" for each own base, or placing on the board, for a military unit', async () => {
    const user = userEvent.setup();
    render(<FactoryStore />);
    await openCard(user, 'Tank');

    const choice = screen.getByLabelText('When it is built');
    expect(choice).toHaveValue('');
    expect(screen.getByRole('option', { name: 'Place on the board when built' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Send to base: Fort Ada (Military Base #1)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Send to base: Military Base #2' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Send to base: Military Base #3 (not on the board)' })).toBeDisabled();
  });

  it('sends the picked base to create_order', async () => {
    const user = userEvent.setup();
    render(<FactoryStore />);
    await openCard(user, 'Tank');
    await user.selectOptions(screen.getByLabelText('When it is built'), '31');
    await user.click(screen.getByRole('button', { name: 'Authorize Production' }));

    expect(rpc).toHaveBeenCalledWith('create_order', {
      p_piece_type: 'Tank',
      p_nation_id: 'A',
      p_factory_global_id: 10,
      p_base_id: 31,
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('leaves p_base_id out when the unit is to be placed on the board', async () => {
    const user = userEvent.setup();
    render(<FactoryStore />);
    await openCard(user, 'Tank');
    await user.click(screen.getByRole('button', { name: 'Authorize Production' }));

    expect(rpc).toHaveBeenCalledWith('create_order', { p_piece_type: 'Tank', p_nation_id: 'A', p_factory_global_id: 10 });
  });

  it('offers no base for a non-military unit (default D8)', async () => {
    const user = userEvent.setup();
    render(<FactoryStore />);
    await openCard(user, 'Truck');
    expect(screen.getByRole('dialog', { name: 'Confirm Construction' })).toBeInTheDocument();
    expect(screen.queryByLabelText('When it is built')).not.toBeInTheDocument();
  });

  it('shows the server\'s refusal in the window, word for word, instead of a browser alert', async () => {
    const user = userEvent.setup();
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    rpc.mockResolvedValue({ data: null, error: { message: 'Only your own Military Base can receive a new unit.' } });
    render(<FactoryStore />);
    await openCard(user, 'Tank');
    await user.click(screen.getByRole('button', { name: 'Authorize Production' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Only your own Military Base can receive a new unit.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(alertSpy).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('opens a card from the keyboard', async () => {
    const user = userEvent.setup();
    render(<FactoryStore />);
    screen.getByRole('button', { name: /^Tank\b/ }).focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('dialog', { name: 'Confirm Construction' })).toBeInTheDocument();
  });

  it('does not open a card the nation cannot afford', async () => {
    const user = userEvent.setup();
    mockUseGameData.mockReturnValue(
      context({ unitTypes: [{ unit_type: 'Tank', class: 'Army', factory_lvl: 1, build_time: 3, steel_cost: 999999 }], facilities: withBases }),
    );
    render(<FactoryStore />);
    const card = screen.getByRole('button', { name: /^Tank\b/ });
    expect(card).toHaveAttribute('aria-disabled', 'true');
    await user.click(card);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations with the base choice open', async () => {
    const user = userEvent.setup();
    const { container } = render(<FactoryStore />);
    await openCard(user, 'Tank');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no WCAG A/AA accessibility violations with a refusal shown', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: null, error: { message: 'Refused.' } });
    const { container } = render(<FactoryStore />);
    await openCard(user, 'Tank');
    await user.click(screen.getByRole('button', { name: 'Authorize Production' }));
    await screen.findByRole('alert');
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('FactoryStore build times (founder, 2026-12-24)', () => {
  it('shows each piece’s time at the chosen factory, halved per tier above the piece’s', () => {
    // The 'Factory' is tier 3. Troops: tier 1, 1 interval → 1/4. Tank: tier 2, 3 intervals → 1 1/2.
    render(<FactoryStore />);
    const card = (name: string) => screen.getByText(name).closest('.purchase-card') as HTMLElement;
    expect(card('Troops')).toHaveTextContent('1/4 interval');
    expect(card('Tank')).toHaveTextContent('1 1/2 intervals');
  });
});
