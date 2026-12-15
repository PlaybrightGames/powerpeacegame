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
const mockUseGameData = useGameData as unknown as Mock;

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
