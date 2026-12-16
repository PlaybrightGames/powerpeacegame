/**
 * operatingCosts.ts — what a nation pays each interval, as the server bills it.
 *
 * The server (`process_treasury_debt`, run by the interval update) charges every ACTIVE facility its
 * type's `oc_interval`, and every ACTIVE unit its type's `oc_interval` once per member of a group
 * (20261216102000, R2-7: "Troops #3 ×4" pays four Troops' upkeep). Costs live on the TYPE: units and
 * facilities carry none of their own. Inactive pieces cost nothing.
 *
 * The Economy screen's Operating Costs card used to charge a group once (review finding,
 * 2026-12-16), so a nation with groups was billed more than the screen said. This is the one sum it
 * reads now.
 *
 * Pure: no React, no I/O.
 */
import { groupSizeOf } from './unitGroups';

/** The fields of a unit the bill reads. */
export interface CostedUnit {
  unit_type: string;
  is_active?: boolean | null;
  group_size?: number | null;
}

/** The fields of a facility the bill reads. */
export interface CostedFacility {
  facility_type: string;
  is_active?: boolean | null;
}

/** A unit or facility type's upkeep per interval. */
export interface UnitTypeCost {
  unit_type: string;
  oc_interval?: number | string | null;
}
export interface FacilityTypeCost {
  facility_type: string;
  oc_interval?: number | string | null;
}

export interface OperatingCosts {
  /** Every active unit's upkeep, a group's once per member. */
  units: number;
  /** Every active facility's upkeep. */
  facilities: number;
  /** units + facilities: what leaves the treasury each interval. */
  total: number;
}

const amount = (value: unknown): number => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value !== '' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : 0;
};

/** One unit's upkeep per interval: its type's `oc_interval` × its group size (0 while inactive). */
export function unitOperatingCost(unit: CostedUnit, unitTypes: readonly UnitTypeCost[]): number {
  if (!unit.is_active) return 0;
  const type = unitTypes.find((t) => t.unit_type === unit.unit_type);
  return amount(type?.oc_interval) * groupSizeOf(unit);
}

/** One facility's upkeep per interval: its type's `oc_interval` (0 while inactive). */
export function facilityOperatingCost(facility: CostedFacility, facilityTypes: readonly FacilityTypeCost[]): number {
  if (!facility.is_active) return 0;
  const type = facilityTypes.find((t) => t.facility_type === facility.facility_type);
  return amount(type?.oc_interval);
}

/** A nation's bill per interval, as `process_treasury_debt` charges it. */
export function operatingCosts(
  units: readonly CostedUnit[],
  facilities: readonly CostedFacility[],
  unitTypes: readonly UnitTypeCost[],
  facilityTypes: readonly FacilityTypeCost[],
): OperatingCosts {
  const unitsTotal = (units ?? []).reduce((sum, u) => sum + unitOperatingCost(u, unitTypes), 0);
  const facilitiesTotal = (facilities ?? []).reduce((sum, f) => sum + facilityOperatingCost(f, facilityTypes), 0);
  return { units: unitsTotal, facilities: facilitiesTotal, total: unitsTotal + facilitiesTotal };
}
