/**
 * Which of a nation's units can carry a shipment.
 *
 * Four panels offer a "shipping unit" picker (Management Actions, Facilities, Settlements,
 * Shipments). Each used to copy the same filter into component state from an effect, so the
 * list was only as fresh as the last time that effect happened to run. They now derive it
 * from the game-context rows with this one function.
 */
import type { Unit, UnitType } from '../../types';
import { unitNameWithType } from '../../lib/pieceNames';
import { unitState } from '../../lib/militaryState';

export interface ShippingUnit {
  /** The unit's global_id — what the pickers use as the <option> value. */
  id: number;
  unit_type: string;
  /** The per-type id the shipment RPCs take. */
  type_id: number;
  display_name: string;
}

type UnitRow = Pick<Unit, 'global_id' | 'unit_type' | 'type_id' | 'is_active' | 'q' | 'inactive_facility' | 'hosting'> &
  Partial<Pick<Unit, 'custom_name'>>;
type UnitTypeRow = Pick<UnitType, 'unit_type'> & { is_shipment_enabled?: boolean | null };

/**
 * Units of a shipment-enabled type that can take cargo, in the order given: on the board or not
 * placed yet — never one in a Military Base (an ACTIVATED one there has `is_active` true too, so
 * that flag alone let it through), riding a host or aboard another carrier. The server refuses the
 * same carriers (`shipments_carrier_on_board`, migration 20261215205000). `excludeGlobalId` drops
 * one unit — a transfer cannot hand cargo to the truck it is already on.
 */
export function canCarryShipment(u: UnitRow): boolean {
  if (!u.is_active) return false;
  const state = unitState(u);
  return state === 'placed' || state === 'roster';
}

/** {@link canCarryShipment} units whose type is shipment-enabled. */
export function shippingUnits(
  units: readonly UnitRow[] | null | undefined,
  unitTypes: readonly UnitTypeRow[] | null | undefined,
  excludeGlobalId?: number | null,
): ShippingUnit[] {
  if (!units || !unitTypes) return [];
  return units
    .filter(u => {
      if (!canCarryShipment(u) || u.global_id === excludeGlobalId) return false;
      return !!unitTypes.find(t => t.unit_type === u.unit_type)?.is_shipment_enabled;
    })
    .map(u => ({
      id: u.global_id,
      unit_type: u.unit_type,
      type_id: u.type_id,
      display_name: unitNameWithType(u),
    }));
}
