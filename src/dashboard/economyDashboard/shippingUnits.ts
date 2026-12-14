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

export interface ShippingUnit {
  /** The unit's global_id — what the pickers use as the <option> value. */
  id: number;
  unit_type: string;
  /** The per-type id the shipment RPCs take. */
  type_id: number;
  display_name: string;
}

type UnitRow = Pick<Unit, 'global_id' | 'unit_type' | 'type_id' | 'is_active'>;
type UnitTypeRow = Pick<UnitType, 'unit_type'> & { is_shipment_enabled?: boolean | null };

/**
 * Active units whose type is shipment-enabled, in the order given. `excludeGlobalId` drops one
 * unit — a transfer cannot hand cargo to the truck it is already on.
 */
export function shippingUnits(
  units: readonly UnitRow[] | null | undefined,
  unitTypes: readonly UnitTypeRow[] | null | undefined,
  excludeGlobalId?: number | null,
): ShippingUnit[] {
  if (!units || !unitTypes) return [];
  return units
    .filter(u => {
      if (!u.is_active || u.global_id === excludeGlobalId) return false;
      return !!unitTypes.find(t => t.unit_type === u.unit_type)?.is_shipment_enabled;
    })
    .map(u => ({
      id: u.global_id,
      unit_type: u.unit_type,
      type_id: u.type_id,
      display_name: unitNameWithType(u),
    }));
}
