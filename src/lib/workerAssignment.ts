/**
 * workerAssignment.ts — where a worker can be moved to, for the Reassign dialog's two dropdowns
 * (founder, 2026-12-17: "The 'reassign worker' button needs help with dropdowns"). It used to be
 * two text boxes: the player typed a facility type and its number by hand.
 *
 * A worker can go to any facility of ITS OWN nation whose type takes workers
 * (`facility_types.needs_workers`), except the one it already works at. `reassign_workers` checks
 * the nation and the type on the server; this only decides what the dropdowns offer.
 *
 * Pure: no React, no Supabase.
 */
import { facilityNameWithType } from './pieceNames';

export interface AssignableFacility {
  global_id: number;
  facility_type: string | null;
  type_id: number | string | null;
  owner_nation: string | null;
  custom_name?: string | null;
  workers_assigned?: number | string | null;
}

export interface WorkerTypeRule {
  facility_type: string;
  needs_workers: boolean | null;
}

export interface MovableWorker {
  nation_id: string | null;
  worked_facility?: number | null;
}

/** One facility in the second dropdown. */
export interface FacilityChoice {
  /** `facilities.type_id` — what `reassign_workers` looks the target up by, with its type. */
  typeId: number;
  label: string;
}

/** Every facility the worker may move to, grouped by type; types and facilities in a fixed order. */
export function reassignChoices(
  facilities: readonly AssignableFacility[],
  types: readonly WorkerTypeRule[],
  worker: MovableWorker,
): Map<string, FacilityChoice[]> {
  const takesWorkers = new Set(types.filter((t) => t.needs_workers === true).map((t) => t.facility_type));
  const byType = new Map<string, FacilityChoice[]>();
  const sorted = [...facilities].sort(
    (a, b) => (a.facility_type ?? '').localeCompare(b.facility_type ?? '') || Number(a.type_id) - Number(b.type_id),
  );
  for (const f of sorted) {
    const type = f.facility_type;
    const typeId = Number(f.type_id);
    if (!type || !takesWorkers.has(type) || !Number.isInteger(typeId)) continue;
    if (f.owner_nation !== worker.nation_id || f.global_id === worker.worked_facility) continue;
    const working = Number(f.workers_assigned ?? 0) || 0;
    const label = `${facilityNameWithType(f)} — ${working === 0 ? 'nobody working' : `${working} working`}`;
    byType.set(type, [...(byType.get(type) ?? []), { typeId, label }]);
  }
  return byType;
}
