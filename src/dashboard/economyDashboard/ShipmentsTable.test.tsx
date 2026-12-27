// Tests for the shipping fleet shown in the Shipments panel.
//
// Playtest note: "Move shipping units out of the active combat units." Trucks and barges
// were listed among fighting units, which made the combat table noisy and hid the fleet
// from where a player actually thinks about logistics. The founder chose the Shipments
// panel as their home.
//
// What is pinned here is the CLASSIFICATION rule, because getting it wrong is silent and
// costly in both directions: miss a shipping unit and a player cannot find their truck;
// include a combat unit and the fleet fills with tanks.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { axe } from '../../test/axe';

// ShipmentsTable now mounts ShipmentHistory, which declares the feed with `useLiveFeed()`. The
// provider is mocked away here, so a no-op is all this suite needs from it.
vi.mock('../../GameContext', () => ({ useGameData: vi.fn(), useLiveFeed: () => {}, useLiveBoard: () => {} }));
const mockRpc = vi.fn();
vi.mock('../../supabaseClient', () => ({
  supabase: { from: vi.fn(), rpc: (...a: unknown[]) => mockRpc(...a) },
}));

import { ShipmentsTable, classifyShippingUnits } from './ShipmentsTable';
import { useGameData } from '../../GameContext';
import type { Mock } from 'vitest';
const mockUseGameData = useGameData as unknown as Mock;

const unit = (over: Record<string, unknown> = {}) =>
  ({ global_id: 1, type_id: 1, unit_type: 'Truck', nation_id: 'A', ...over }) as never;
const type = (name: string, shipping: boolean) =>
  ({ unit_type: name, is_shipment_enabled: shipping }) as never;
const shipment = (over: Record<string, unknown> = {}) =>
  ({ shipment_id: 12, unit_id: 1, origin_nation: 'A', destination: 'C', amount: 400, resource: 'Steel', ...over }) as never;

describe('classifyShippingUnits', () => {
  const types = [type('Truck', true), type('Barge', true), type('Tank', false)];

  it('includes only units whose TYPE is shipment-enabled', () => {
    const units = [
      unit({ global_id: 1, unit_type: 'Truck' }),
      unit({ global_id: 2, unit_type: 'Tank' }),
    ];
    const { busy, idle } = classifyShippingUnits(units, types, []);
    expect(busy).toHaveLength(0);
    expect(idle.map(u => u.global_id)).toEqual([1]); // the tank is not a shipping unit
  });

  it('marks a unit busy when a shipment references it, idle otherwise', () => {
    const units = [
      unit({ global_id: 1, unit_type: 'Truck' }),
      unit({ global_id: 2, unit_type: 'Barge' }),
    ];
    const { busy, idle } = classifyShippingUnits(units, types, [shipment({ unit_id: 1 })]);
    expect(busy).toHaveLength(1);
    expect(busy[0].unit.global_id).toBe(1);
    expect(busy[0].shipment.shipment_id).toBe(12);
    expect(idle.map(u => u.global_id)).toEqual([2]);
  });

  it('matches shipments on global_id, not type_id', () => {
    // These differ in real data, and confusing them is an existing bug class in this
    // codebase (a select keyed by global_id once wrote type_id back).
    const units = [unit({ global_id: 7, type_id: 2, unit_type: 'Truck' })];
    const { busy, idle } = classifyShippingUnits(units, types, [shipment({ unit_id: 2 })]);
    expect(busy).toHaveLength(0);
    expect(idle).toHaveLength(1);
  });

  it('treats an unknown unit type as not-shipping rather than guessing', () => {
    const units = [unit({ unit_type: 'Mystery Craft' })];
    const { busy, idle } = classifyShippingUnits(units, types, []);
    expect(busy).toHaveLength(0);
    expect(idle).toHaveLength(0);
  });

  it('handles empty inputs', () => {
    expect(classifyShippingUnits([], [], [])).toEqual({ busy: [], idle: [] });
  });
});

describe('ShippingFleet rendering', () => {
  const base = {
    shipments: [shipment({ unit_id: 1 })],
    // Cargo lives in the manifest now; the fleet view reads it through the shared helper.
    shipmentItems: [{ id: 1, shipment_id: 12, resource: 'Steel', amount: 400, created_at: '' }],
    units: [unit({ global_id: 1, unit_type: 'Truck' }), unit({ global_id: 2, type_id: 2, unit_type: 'Barge' })],
    unitTypes: [type('Truck', true), type('Barge', true)],
    facilityTypes: [],
    profile: { role: 'Player' },
  };

  it('lists carrying and idle units with a count', () => {
    mockUseGameData.mockReturnValue(base);
    render(<ShipmentsTable showCargoActions />);
    expect(screen.getByRole('heading', { name: 'Shipping Fleet' })).toBeInTheDocument();
    expect(screen.getByText('1 carrying · 1 idle')).toBeInTheDocument();
    expect(screen.getByText(/carrying #12/)).toBeInTheDocument();
    expect(screen.getByText('idle')).toBeInTheDocument();
  });

  it('prefers a custom name over the generated label', () => {
    mockUseGameData.mockReturnValue({
      ...base,
      units: [unit({ global_id: 2, type_id: 2, unit_type: 'Barge', custom_name: 'Old Reliable' })],
      shipments: [],
    });
    render(<ShipmentsTable showCargoActions />);
    // Still says what it is, so a named truck is not mistaken for a barge.
    expect(screen.getByText('Old Reliable (Barge #2)')).toBeInTheDocument();
  });

  // Playtest note (2026-12-14): "add this to the shipping fleet section too so trucks can have a name".
  it('renames a truck from the fleet, through the ownership-checked server function', async () => {
    const user = userEvent.setup();
    mockUseGameData.mockReturnValue({ ...base, refresh: vi.fn() });
    mockRpc.mockResolvedValue({ data: 'SUCCESS: renamed', error: null });
    render(<ShipmentsTable showCargoActions />);

    await user.click(screen.getByRole('button', { name: 'Rename Truck #1' }));
    await user.type(screen.getByLabelText('Name'), 'Old Reliable');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(mockRpc).toHaveBeenCalledWith('rename_piece', { p_kind: 'unit', p_id: 1, p_name: 'Old Reliable' });
  });

  it('offers Rename on every truck and barge, busy or idle', () => {
    mockUseGameData.mockReturnValue(base);
    render(<ShipmentsTable showCargoActions />);
    expect(screen.getAllByRole('button', { name: /^Rename / })).toHaveLength(2);
  });

  it('renders nothing when the nation has no shipping units', () => {
    mockUseGameData.mockReturnValue({ ...base, units: [], shipments: [] });
    render(<ShipmentsTable showCargoActions />);
    expect(screen.queryByRole('heading', { name: 'Shipping Fleet' })).not.toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    mockUseGameData.mockReturnValue(base);
    const { container } = render(<ShipmentsTable showCargoActions />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('Load Cargo — adding another resource to a shipment in flight', () => {
  // The feature this whole change exists for: a settlement holding several resources, or a
  // truck picking something up partway along its route, should stay ONE shipment instead of
  // spawning a second one in the shipments tab.
  const base = {
    shipments: [{ shipment_id: 12, unit_id: 1, origin_nation: 'A', destination: 'C' }],
    shipmentItems: [{ id: 1, shipment_id: 12, resource: 'Steel', amount: 400, created_at: '' }],
    units: [], unitTypes: [], facilityTypes: [],
    settlements: [{ type_id: 1, settlement_type: 'Capital', name: 'Aurora' }],
    facilities: [{ type_id: 3, facility_type: 'Steel Mill' }],
    profile: { role: 'Player', nation_id: 'A' },
  };

  beforeEach(() => {
    mockRpc.mockReset();
    mockRpc.mockResolvedValue({ data: 'SUCCESS: loaded 50 Fuel onto shipment 12', error: null });
    mockUseGameData.mockReturnValue(base as never);
  });

  const openAndFill = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: 'Load Cargo' }));
    await user.selectOptions(screen.getByLabelText('Shipment'), '12');
    await user.selectOptions(screen.getByLabelText('Load From'), 'Capital\u00001');
    await user.selectOptions(screen.getByLabelText('Resource'), 'Fuel');
    await user.type(screen.getByLabelText('Amount'), '50');
  };

  it('shows what the shipment already carries, so the player knows what they are adding to', async () => {
    const user = userEvent.setup();
    render(<ShipmentsTable showCargoActions />);
    await user.click(screen.getByRole('button', { name: 'Load Cargo' }));
    expect(screen.getByText(/carrying 400 Steel/)).toBeInTheDocument();
  });

  it('calls add_shipment_resource with the shipment, resource, amount and origin pair', async () => {
    const user = userEvent.setup();
    render(<ShipmentsTable showCargoActions />);
    await openAndFill(user);
    await user.click(screen.getByRole('button', { name: 'Load onto Shipment' }));

    expect(mockRpc).toHaveBeenCalledWith('add_shipment_resource', {
      p_shipment_id: 12,
      p_resource: 'Fuel',
      p_amount: 50,
      p_origin_id: 1,
      p_origin_type: 'Capital',
    });
  });

  it('treats a CRITICAL ERROR status string as a failure, not a success', async () => {
    // add_shipment_resource REPORTS refusals instead of raising, so a null `error` does not
    // mean the cargo was loaded. Missing this would tell a player their load worked when
    // they did not have the stock.
    mockRpc.mockResolvedValue({ data: 'CRITICAL ERROR: Insufficient Fuel. Have: 0, Need: 50.', error: null });
    const user = userEvent.setup();
    render(<ShipmentsTable showCargoActions />);
    await openAndFill(user);
    await user.click(screen.getByRole('button', { name: 'Load onto Shipment' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Insufficient Fuel/);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations with the modal open', async () => {
    const user = userEvent.setup();
    const { container } = render(<ShipmentsTable showCargoActions />);
    await user.click(screen.getByRole('button', { name: 'Load Cargo' }));
    expect(await axe(container)).toHaveNoViolations();
  });
});

// Cargo is moved from the 3D board now, so the three cargo buttons are off by default while the
// things worth LOOKING at stay. Pins both halves: what is hidden, and what must not be.

// Cargo is moved from the 3D board now, so the three cargo buttons are off by default while the
// things worth LOOKING at stay. Pins both halves: what is hidden, and what must not be.
describe('ShipmentsTable — cargo actions hidden by default', () => {
  const ctx = {
    shipments: [],
    shipmentItems: [],
    units: [],
    unitTypes: [],
    facilityTypes: [],
    settlements: [],
    facilities: [],
    settlementTypes: [],
    nation: { id: 'A' },
    profile: { role: 'Player' },
    gameFeed: [],
    feedHasMore: false,
    feedLoadingMore: false,
    loadMoreFeed: vi.fn(),
  };

  it('offers no cargo buttons, because shipments are handled on the board', () => {
    mockUseGameData.mockReturnValue(ctx);
    render(<ShipmentsTable />);
    expect(screen.queryByRole('button', { name: 'Load Cargo' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Transfer Units' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deliver Internationally' })).not.toBeInTheDocument();
  });

  it('still offers Send Payment — paying a nation is not a board action', () => {
    mockUseGameData.mockReturnValue(ctx);
    render(<ShipmentsTable />);
    expect(screen.getByRole('button', { name: 'Send Payment' })).toBeInTheDocument();
  });

  it('still shows the active shipments and the delivery record, the point of this tab', () => {
    mockUseGameData.mockReturnValue(ctx);
    render(<ShipmentsTable />);
    expect(screen.getByRole('heading', { name: 'Active Shipments' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Delivery History' })).toBeInTheDocument();
  });
});
