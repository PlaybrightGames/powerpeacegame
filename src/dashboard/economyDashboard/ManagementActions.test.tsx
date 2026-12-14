// Tests for the Logistics & Command action modals.
//
// Playtest feedback: "Dropdowns (in shipment and target popups) for piece/facility ID
// numbers." Creating a shipment used to make the player type BOTH halves of a piece's
// identity — the type string ("Steel Mill") and its type_id — from memory, and the same
// for a delivery target. Both are now picked from a list of pieces the nation owns.
//
// Cross-nation delivery is still possible (complete_shipment allows it) and we hold no
// rows for other nations, so the manual fields must survive for a foreign destination.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: vi.fn() } }));

import { ManagementActions, encodePieceValue, decodePieceValue } from './ManagementActions';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
const mockUseGameData = useGameData as unknown as Mock;
const mockRpc = supabase.rpc as unknown as Mock;

const gameData = () => ({
  profile: { nation_id: 'A' },
  shipments: [
    { shipment_id: 7, unit_id: 100, unit_type: 'Truck', destination: 'B Capital' },
  ],
  // Cargo moved out of `shipments` into the manifest: a shipment can carry several
  // resources, so delivery now names which one is being dropped off.
  shipmentItems: [
    { id: 1, shipment_id: 7, resource: 'Steel', amount: 40, created_at: '' },
  ],
  settlements: [
    { global_id: 50, type_id: 1, name: 'Aurora', settlement_type: 'Capital', owner_nation: 'A' },
  ],
  facilities: [
    { global_id: 60, type_id: 3, facility_type: 'Iron Mine', owner_nation: 'A', is_active: true },
  ],
  units: [
    { global_id: 100, type_id: 2, unit_type: 'Truck', is_active: true, nation_id: 'A' },
    // Not shipment-enabled: must not be offered as a cargo origin/destination.
    { global_id: 101, type_id: 5, unit_type: 'Tank', is_active: true, nation_id: 'A' },
  ],
  unitTypes: [
    { unit_type: 'Truck', is_shipment_enabled: true },
    { unit_type: 'Tank', is_shipment_enabled: false },
  ],
});

const openAction = async (user: ReturnType<typeof userEvent.setup>, label: string) => {
  await user.click(screen.getByText(label));
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRpc.mockResolvedValue({ data: null, error: null });
  mockUseGameData.mockReturnValue(gameData());
});

describe('piece value encoding', () => {
  // A piece needs TWO RPC arguments (type string + type_id) but a <select> carries one
  // value, so the pair is encoded into the option value and decoded on change.
  it('round-trips a piece type and id', () => {
    expect(decodePieceValue(encodePieceValue('Iron Mine', 3))).toEqual({ pieceType: 'Iron Mine', typeId: '3' });
  });

  it('survives a piece type that itself contains the separator', () => {
    expect(decodePieceValue(encodePieceValue('Odd|Name', 9))).toEqual({ pieceType: 'Odd|Name', typeId: '9' });
  });

  it('decodes an empty selection to empty fields', () => {
    expect(decodePieceValue('')).toEqual({ pieceType: '', typeId: '' });
  });
});

describe('Create Shipment origin picker', () => {
  it('offers own settlements, facilities and shipping units instead of typed ids', async () => {
    const user = userEvent.setup();
    render(<ManagementActions />);
    await openAction(user, 'Create Shipment');

    // Scoped to the Origin control — "Truck #2" is also offered as the *carrier* below.
    const origin = screen.getByLabelText('Origin');
    expect(origin.tagName).toBe('SELECT');
    const options = within(origin).getAllByRole('option').map(o => o.textContent);
    expect(options).toEqual(expect.arrayContaining(['Aurora (Capital #1)', 'Iron Mine #3', 'Truck #2']));
  });

  it('no longer asks the player to type the origin type or type_id', async () => {
    const user = userEvent.setup();
    render(<ManagementActions />);
    await openAction(user, 'Create Shipment');

    expect(screen.queryByLabelText('Origin type_id')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Origin Type (e.g. City)')).not.toBeInTheDocument();
  });

  it('omits units that are not shipment-enabled', async () => {
    const user = userEvent.setup();
    render(<ManagementActions />);
    await openAction(user, 'Create Shipment');

    expect(screen.queryByRole('option', { name: /Tank/ })).not.toBeInTheDocument();
  });

  // Regression: the carrier list was copied into state by an effect that bailed out
  // early when the nation had no units, so a carrier that had just been lost (or
  // demobilised) stayed on offer while the modal was open.
  it('drops a carrier from the list when the nation no longer has it', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ManagementActions />);
    await openAction(user, 'Create Shipment');
    const carrier = () => screen.getByLabelText('Select Shipping Unit');
    expect(within(carrier()).getByRole('option', { name: 'Truck #2' })).toBeInTheDocument();

    mockUseGameData.mockReturnValue({ ...gameData(), units: [] });
    rerender(<ManagementActions />);

    expect(within(carrier()).queryByRole('option', { name: 'Truck #2' })).not.toBeInTheDocument();
  });

  it('sends the picked origin to create_shipment as (type, type_id)', async () => {
    const user = userEvent.setup();
    render(<ManagementActions />);
    await openAction(user, 'Create Shipment');

    await user.selectOptions(screen.getByLabelText('Resource'), 'Steel');
    await user.type(screen.getByLabelText('Amount'), '25');
    await user.selectOptions(screen.getByLabelText('Origin'), encodePieceValue('Iron Mine', 3));
    await user.selectOptions(screen.getByLabelText('Select Shipping Unit'), '100');
    await user.type(screen.getByLabelText('Destination Label'), 'B Capital');
    await user.click(screen.getByRole('button', { name: 'Create Shipment' }));

    expect(mockRpc).toHaveBeenCalledWith('create_shipment', expect.objectContaining({
      p_origin_type: 'Iron Mine',
      p_origin_id: 3,
      p_unit_type: 'Truck',
      p_unit_id: 2,
      p_resource: 'Steel',
      p_amount: 25,
    }));
  });

  it('keeps the chosen shipping unit selected', async () => {
    // Regression: the <select> options are keyed by global_id but the form stored the
    // unit's type_id back into `value`, so the control blanked out after choosing.
    const user = userEvent.setup();
    render(<ManagementActions />);
    await openAction(user, 'Create Shipment');

    const unitSelect = screen.getByLabelText('Select Shipping Unit') as HTMLSelectElement;
    await user.selectOptions(unitSelect, '100');
    expect(unitSelect.value).toBe('100');
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const user = userEvent.setup();
    const { container } = render(<ManagementActions />);
    await openAction(user, 'Create Shipment');
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('Complete Shipment destination picker', () => {
  it('defaults the destination nation to the player\'s own and offers a piece picker', async () => {
    const user = userEvent.setup();
    render(<ManagementActions />);
    await openAction(user, 'Complete Shipment');

    expect(screen.getByLabelText('Dest. Nation (A-Z)')).toHaveValue('A');
    expect(screen.getByLabelText('Destination Piece').tagName).toBe('SELECT');
    expect(screen.queryByLabelText('Target type_id / Unit ID')).not.toBeInTheDocument();
  });

  it('sends the picked destination to complete_shipment as (type, type_id)', async () => {
    const user = userEvent.setup();
    render(<ManagementActions />);
    await openAction(user, 'Complete Shipment');

    await user.selectOptions(screen.getByLabelText('Select Active Shipment'), '7');
    await user.selectOptions(screen.getByLabelText('Resource to Deposit'), 'Steel');
    await user.selectOptions(screen.getByLabelText('Destination Piece'), encodePieceValue('Capital', 1));
    await user.click(screen.getByRole('button', { name: 'Finalize Delivery' }));

    expect(mockRpc).toHaveBeenCalledWith('complete_shipment', expect.objectContaining({
      p_shipment_id: 7,
      p_destination_type: 'Capital',
      p_destination_id: 1,
      p_destination_nation: 'A',
    }));
  });

  it('falls back to manual entry for another nation, whose pieces we cannot list', async () => {
    const user = userEvent.setup();
    render(<ManagementActions />);
    await openAction(user, 'Complete Shipment');

    const nation = screen.getByLabelText('Dest. Nation (A-Z)');
    await user.clear(nation);
    await user.type(nation, 'B');

    expect(screen.queryByLabelText('Destination Piece')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Destination Type')).toBeInTheDocument();
    expect(screen.getByLabelText('Target type_id / Unit ID')).toBeInTheDocument();
  });

  it('clears a piece picked for our own nation when the nation is changed', async () => {
    // Otherwise a (type, id) pair from nation A would be posted against nation B.
    const user = userEvent.setup();
    render(<ManagementActions />);
    await openAction(user, 'Complete Shipment');

    // No shipment is selected in this test, so there is no manifest to pick a resource
    // from — this case is only about the destination fields.
    await user.selectOptions(screen.getByLabelText('Destination Piece'), encodePieceValue('Capital', 1));
    const nation = screen.getByLabelText('Dest. Nation (A-Z)');
    await user.clear(nation);
    await user.type(nation, 'B');

    expect(screen.getByLabelText('Destination Type')).toHaveValue('');
    expect(screen.getByLabelText('Target type_id / Unit ID')).toHaveValue(null);
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const user = userEvent.setup();
    const { container } = render(<ManagementActions />);
    await openAction(user, 'Complete Shipment');
    expect(await axe(container)).toHaveNoViolations();
  });
});
