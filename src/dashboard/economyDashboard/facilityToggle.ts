import { supabase } from '../../supabaseClient';
import type { Facility, FacilityType, Unit } from '../../types';
import { WORKER_TYPE } from '../../lib/militaryState';

type ToggleFacility = Pick<Facility, 'global_id' | 'type_id' | 'facility_type' | 'owner_nation' | 'is_active' | 'workers_assigned'>;

/** What pressing Enable on a switched-off facility would do. */
export type EnablePlan =
  /** Switch it on: it needs no workers, or already has some. */
  | { kind: 'switch-on' }
  /** Switch it on by assigning this free worker to it. */
  | { kind: 'assign-worker'; worker: Unit }
  /** It needs a worker and none is free: it cannot run. */
  | { kind: 'no-worker' };

/** A worker of the facility's nation working nowhere, or undefined. */
export function freeWorkerFor(facility: Pick<Facility, 'owner_nation'>, units: readonly Unit[]): Unit | undefined {
  return units.find((u) => u.unit_type === WORKER_TYPE && !u.worked_facility && u.nation_id === facility.owner_nation);
}

/**
 * How a switched-off facility would be enabled — pure, so a button can be hidden when it would only
 * be refused (founder, 2026-12-17: "if no worker is available, the enable button should not appear").
 */
export function enablePlan(facility: ToggleFacility, facilityTypes: readonly FacilityType[], units: readonly Unit[]): EnablePlan {
  const needsWorkers = !!facilityTypes.find((t) => t.facility_type === facility.facility_type)?.needs_workers;
  if (!needsWorkers || Number(facility.workers_assigned || 0) > 0) return { kind: 'switch-on' };
  const worker = freeWorkerFor(facility, units);
  return worker ? { kind: 'assign-worker', worker } : { kind: 'no-worker' };
}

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
  facility: ToggleFacility,
  facilityTypes: readonly FacilityType[],
  units: readonly Unit[],
): Promise<string | null> {
  if (facility.is_active) {
    const { error } = await supabase.rpc('toggle_facility', { p_global_id: facility.global_id });
    return error ? `Toggle failed: ${error.message}` : null;
  }

  const plan = enablePlan(facility, facilityTypes, units);

  // A facility that needs no workers, or already has some, just switches on.
  if (plan.kind === 'switch-on') {
    const { error } = await supabase.rpc('toggle_facility', { p_global_id: facility.global_id });
    return error ? `Toggle failed: ${error.message}` : null;
  }
  if (plan.kind === 'no-worker') {
    return 'No free worker available. A facility that requires workers cannot be operational without one.';
  }
  const freeWorker = plan.worker;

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
