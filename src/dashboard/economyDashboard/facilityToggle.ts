import { supabase } from '../../supabaseClient';
import type { Facility, FacilityType, Unit } from '../../types';

/**
 * Enable or disable a facility — the ONE implementation, shared by the Economy tab and the board's
 * piece card, so the two can never disagree about what "Enable" does.
 *
 * Disabling is a plain toggle. Enabling a facility that needs workers and has none takes a free
 * worker of the same nation and assigns it (`reassign_workers` switches the facility on itself);
 * with no free worker it is refused with a reason, because such a facility cannot run.
 *
 * Returns a message for the player on failure, or null on success. The caller refreshes.
 */
export async function toggleFacility(
  facility: Pick<Facility, 'global_id' | 'type_id' | 'facility_type' | 'owner_nation' | 'is_active' | 'workers_assigned'>,
  facilityTypes: readonly FacilityType[],
  units: readonly Unit[],
): Promise<string | null> {
  if (facility.is_active) {
    const { error } = await supabase.rpc('toggle_facility', { p_global_id: facility.global_id });
    return error ? `Toggle failed: ${error.message}` : null;
  }

  const typeInfo = facilityTypes.find((t) => t.facility_type === facility.facility_type);
  const needsWorkers = !!typeInfo?.needs_workers;
  const currentWorkers = Number(facility.workers_assigned || 0);

  // A facility that needs no workers, or already has some, just switches on.
  if (!needsWorkers || currentWorkers > 0) {
    const { error } = await supabase.rpc('toggle_facility', { p_global_id: facility.global_id });
    return error ? `Toggle failed: ${error.message}` : null;
  }

  const freeWorker = units.find(
    (u) => u.unit_type === 'Worker' && !u.worked_facility && u.nation_id === facility.owner_nation,
  );
  if (!freeWorker) {
    return 'No free worker available. A facility that requires workers cannot be operational without one.';
  }

  // `reassign_workers` sets `is_active = true` on the target itself, so no toggle call follows.
  const { error } = await supabase.rpc('reassign_workers', {
    p_worker_id: freeWorker.type_id,
    p_nation_id: facility.owner_nation,
    p_new_facility_type: facility.facility_type,
    p_new_facility_id: facility.type_id,
    // `type_id` is only unique per (nation, unit_type), so the type has to travel with it.
    p_unit_type: freeWorker.unit_type,
  });
  return error ? `Enable failed: ${error.message}` : null;
}
