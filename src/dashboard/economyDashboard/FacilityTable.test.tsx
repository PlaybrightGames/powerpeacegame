// Tests for the facility display order (playtest feedback).
//
// Ask: "Facilities need to sort by type/tier — factories first with the highest tier
// leftmost, then grouped by resource in the same order as the national resource table,
// except Energy which goes at the bottom."
//
// The ordering rules are pure functions (parseFacilityTier / facilityResourceRank /
// compareFacilityOrder) so they can be pinned here directly; the component test then
// proves the grid actually renders in that order.
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: vi.fn().mockResolvedValue({ data: null, error: null }) } }));

import {
  FacilityTable,
  parseFacilityTier,
  facilityResourceRank,
  compareFacilityOrder,
  orderFacilities,
  FACILITY_RESOURCE_ORDER,
  type FacilityOrderKey,
} from './FacilityTable';
import { useGameData } from '../../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

const key = (over: Partial<FacilityOrderKey> = {}): FacilityOrderKey => ({
  facilityType: 'Copper Mine',
  outputType: 'Copper Ore',
  isActive: true,
  typeId: 1,
  ...over,
});

describe('parseFacilityTier', () => {
  it('reads the tier out of the facility_type string', () => {
    expect(parseFacilityTier('Tier I Factory')).toBe(1);
    expect(parseFacilityTier('Tier II Factory')).toBe(2);
    expect(parseFacilityTier('Tier III Factory')).toBe(3);
    expect(parseFacilityTier('Tier IV Factory')).toBe(4);
  });

  it('does not mistake a longer numeral for a shorter one', () => {
    // The bug this guards: a naive `includes('Tier I')` matches "Tier III" too.
    expect(parseFacilityTier('Tier III Research Station')).toBe(3);
    expect(parseFacilityTier('Tier IV Research Station')).toBe(4);
  });

  it('is tolerant of case and spacing', () => {
    expect(parseFacilityTier('tier   iv factory')).toBe(4);
    expect(parseFacilityTier('TIER-II FACTORY')).toBe(2);
  });

  it('returns 0 for untiered, empty, or missing names', () => {
    expect(parseFacilityTier('Copper Mine')).toBe(0);
    expect(parseFacilityTier('')).toBe(0);
    expect(parseFacilityTier(null)).toBe(0);
    expect(parseFacilityTier(undefined)).toBe(0);
  });
});

describe('facilityResourceRank', () => {
  it('follows the national resource table order', () => {
    for (let i = 1; i < FACILITY_RESOURCE_ORDER.length; i++) {
      expect(facilityResourceRank(FACILITY_RESOURCE_ORDER[i - 1]))
        .toBeLessThan(facilityResourceRank(FACILITY_RESOURCE_ORDER[i]));
    }
  });

  it('sorts a raw output where its refined resource sits', () => {
    expect(facilityResourceRank('Iron Ore')).toBe(facilityResourceRank('Steel'));
    expect(facilityResourceRank('Copper Ore')).toBe(facilityResourceRank('Copper'));
    expect(facilityResourceRank('Oil')).toBe(facilityResourceRank('Fuel'));
  });

  it('puts Energy at the very bottom — below unknown and output-less facilities', () => {
    const energy = facilityResourceRank('Energy');
    expect(energy).toBeGreaterThan(facilityResourceRank('Fuel'));
    expect(energy).toBeGreaterThan(facilityResourceRank('Something Unlisted'));
    expect(energy).toBeGreaterThan(facilityResourceRank(null));
    // Energy feedstocks with no row of their own group with Energy.
    expect(facilityResourceRank('Gas')).toBe(energy);
    expect(facilityResourceRank('Methane')).toBe(energy);
    expect(facilityResourceRank('Coal')).toBe(energy);
  });

  it('ignores case and stray whitespace in the output type', () => {
    expect(facilityResourceRank('  iron   ore ')).toBe(facilityResourceRank('Iron Ore'));
  });
});

describe('compareFacilityOrder', () => {
  it('puts the highest tier first', () => {
    const t4 = key({ facilityType: 'Tier IV Factory', outputType: null });
    const t1 = key({ facilityType: 'Tier I Factory', outputType: null });
    expect(orderFacilities([t1, t4], k => k).map(k => k.facilityType))
      .toEqual(['Tier IV Factory', 'Tier I Factory']);
  });

  it('ranks tier above liveness — an inactive Tier IV still leads an active Tier I', () => {
    const t4 = key({ facilityType: 'Tier IV Factory', outputType: null, isActive: false });
    const t1 = key({ facilityType: 'Tier I Factory', outputType: null, isActive: true });
    expect(compareFacilityOrder(t4, t1)).toBeLessThan(0);
  });

  it('groups by resource in national-table order, Energy last', () => {
    const rows = [
      key({ facilityType: 'Solar Power Plant', outputType: 'Energy' }),
      key({ facilityType: 'Crop Field', outputType: 'Food' }),
      key({ facilityType: 'Iron Mine', outputType: 'Iron Ore' }),
      key({ facilityType: 'Copper Mine', outputType: 'Copper Ore' }),
    ];
    expect(orderFacilities(rows, k => k).map(k => k.facilityType))
      .toEqual(['Iron Mine', 'Copper Mine', 'Crop Field', 'Solar Power Plant']);
  });

  it('keeps active facilities ahead of inactive ones within the same resource', () => {
    const rows = [
      key({ typeId: 1, isActive: false }),
      key({ typeId: 2, isActive: true }),
    ];
    expect(orderFacilities(rows, k => k).map(k => k.typeId)).toEqual([2, 1]);
  });

  it('is deterministic for otherwise identical facilities', () => {
    const rows = [key({ typeId: 3 }), key({ typeId: 1 }), key({ typeId: 2 })];
    expect(orderFacilities(rows, k => k).map(k => k.typeId)).toEqual([1, 2, 3]);
  });

  it('does not mutate the input array', () => {
    const rows = [key({ typeId: 2 }), key({ typeId: 1 })];
    orderFacilities(rows, k => k);
    expect(rows.map(k => k.typeId)).toEqual([2, 1]);
  });
});

// --- component ------------------------------------------------------------

const facilityTypes = [
  { facility_type: 'Tier I Factory', output_type: null, oc_interval: 10000, needs_workers: true },
  { facility_type: 'Tier IV Factory', output_type: null, oc_interval: 40000, needs_workers: true },
  { facility_type: 'Iron Mine', output_type: 'Iron Ore', output_amount_interval: 25, oc_interval: 5000, needs_workers: true },
  { facility_type: 'Copper Mine', output_type: 'Copper Ore', output_amount_interval: 12, oc_interval: 2500, needs_workers: true },
  { facility_type: 'Crop Field', output_type: 'Food', output_amount_interval: 3, oc_interval: 500, needs_workers: true },
  { facility_type: 'Solar Power Plant', output_type: 'Energy', output_amount_interval: 5000, oc_interval: 800, needs_workers: false },
  { facility_type: 'Military Base', output_type: null, oc_interval: 4000, needs_workers: false },
];

function facility(facility_type: string, type_id: number, is_active = true) {
  return { global_id: type_id * 10, type_id, facility_type, is_active, owner_nation: 'A', health: 50, workers_assigned: 1 };
}

/** Card headers, in DOM order — i.e. the order the player reads the grid. */
function renderedOrder(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('.facility-card-header'))
    .map(el => (el.textContent || '').replace(/\s+/g, ' ').trim());
}

beforeEach(() => {
  mockUseGameData.mockReturnValue({
    facilities: [
      // Deliberately supplied in the "wrong" order.
      facility('Solar Power Plant', 1),
      facility('Tier I Factory', 2),
      facility('Crop Field', 3),
      facility('Tier IV Factory', 4),
      facility('Copper Mine', 5),
      facility('Iron Mine', 6),
      facility('Military Base', 7),
    ],
    facilityTypes,
    profile: { nation_id: 'A' },
    units: [],
    unitTypes: [],
    shipments: [],
  });
});

describe('FacilityTable ordering', () => {
  it('renders factories highest tier first', () => {
    const { container } = render(<FacilityTable />);
    const order = renderedOrder(container);
    expect(order[0]).toContain('Tier IV Factory');
    expect(order[1]).toContain('Tier I Factory');
  });

  it('renders producers grouped by resource in national-table order with Energy last', () => {
    const { container } = render(<FacilityTable />);
    const producers = renderedOrder(container).filter(t => !t.includes('Factory') && !t.includes('Military Base'));
    expect(producers).toEqual([
      expect.stringContaining('Iron Mine'),      // Steel
      expect.stringContaining('Copper Mine'),    // Copper
      expect.stringContaining('Crop Field'),     // Food
      expect.stringContaining('Solar Power Plant'), // Energy — bottom
    ]);
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<FacilityTable />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows each facility’s full health from facility_types.max_health', () => {
    // Regression: the card hard-coded 300 for a base while the database gave one 50. The type row
    // is the truth; a type with no max_health uses the facilities.health default (50).
    mockUseGameData.mockReturnValue({
      ...mockUseGameData(),
      facilities: [{ ...facility('Military Base', 7), health: 280 }, facility('Iron Mine', 6)],
      facilityTypes: facilityTypes.map(t => (t.facility_type === 'Military Base' ? { ...t, max_health: 300 } : t)),
    });
    render(<FacilityTable />);
    expect(screen.getByText('280 / 300 HP')).toBeInTheDocument();
    expect(screen.getByText('50 / 50 HP')).toBeInTheDocument();
  });

  it('still lets the player search facilities', () => {
    render(<FacilityTable />);
    expect(screen.getByLabelText('Search facilities')).toBeInTheDocument();
  });
});

// Playtest note: "Players can set custom names for facilities and military bases."
describe('FacilityTable naming', () => {
  it('shows a named facility by its name, and still says what it is', () => {
    mockUseGameData.mockReturnValue({
      ...mockUseGameData(),
      facilities: [{ ...facility('Military Base', 7), custom_name: 'Fort Ada' }],
    });
    const { container } = render(<FacilityTable />);
    expect(renderedOrder(container)[0]).toContain('Fort Ada');
    expect(screen.getByText('Military Base')).toBeInTheDocument();
  });

  it('opens a rename window from the card, for a Military Base too', async () => {
    const { fireEvent } = await import('@testing-library/react');
    render(<FacilityTable />);
    fireEvent.click(screen.getByRole('button', { name: 'Rename Military Base #7' }));
    expect(screen.getByRole('dialog', { name: 'Rename Military Base #7' })).toBeInTheDocument();
  });
});

// Founder, 2026-12-17: "hide the create/deliver shipment from everywhere on dashboard … only the
// board should show this option", and storage "list first instead of hiding it at the bottom".
describe('FacilityTable card', () => {
  it('offers no shipment buttons — shipping is done on the board', () => {
    render(<FacilityTable />);
    expect(screen.queryByRole('button', { name: /create shipment/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /deliver shipment/i })).toBeNull();
  });

  it('lists the storage before the health, output and costs', () => {
    mockUseGameData.mockReturnValue({
      ...mockUseGameData(),
      facilities: [{ ...facility('Iron Mine', 6), iron_ore: 40 }],
    });
    const { container } = render(<FacilityTable />);
    const body = container.querySelector('.card-body') as HTMLElement;
    expect(body.firstElementChild?.className).toContain('stored-resources-section');
    expect(body.firstElementChild?.textContent).toContain('Iron Ore:40');
  });

  it('shows no Storage at all on a building that stores nothing (the Launcher)', () => {
    mockUseGameData.mockReturnValue({
      ...mockUseGameData(),
      facilities: [facility('Launcher', 1)],
      facilityTypes: [{ facility_type: 'Launcher', output_type: null, oc_interval: 400, needs_workers: false, holds_resources: false }],
    });
    const { container } = render(<FacilityTable />);
    expect(container.querySelector('.stored-resources-section')).toBeNull();
  });
});
