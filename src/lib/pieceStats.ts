/**
 * pieceStats.ts — piece facts the board's piece card and the Economy tab share, in ONE place.
 *
 * A facility's full health now comes from the database (`facility_types.max_health`, added by
 * 20261215182911): Military Base 300 (founder default D11), Launcher 30 (founder, 2026-12-16 —
 * R2-4; it was 20). Nothing here names a number per type: the card shows whatever the row
 * holds, so a change of the founder's mind is a data change only. It used to be hard-coded
 * here as "300 for a Military Base, 50 for everything else" because the column did not exist; the
 * screens said 300 while the database gave a base 50. Reading the column makes the two agree.
 *
 * Pure: no React, no I/O.
 */
import type { FacilityType } from '../types';

/**
 * What a facility starts with when its type has no `max_health` — the `facilities.health` column
 * default, which is exactly what `add_piece` falls back to (it omits `health` from the insert).
 * Not a per-type guess: it is the server's own default, mirrored.
 */
export const DEFAULT_FACILITY_HEALTH = 50;

/** The two columns {@link facilityMaxHealth} reads — any facility-type row will do. */
export type FacilityHealthRow = Pick<FacilityType, 'facility_type' | 'max_health'>;

/**
 * A facility's full health: its type's `facility_types.max_health`, or
 * {@link DEFAULT_FACILITY_HEALTH} when the type has none (or is not in `facilityTypes`).
 *
 * `max_health` is a smallint, but tolerate a numeric string from the wire rather than show a
 * health bar out of NaN.
 */
export function facilityMaxHealth(
  facilityType: string | null | undefined,
  facilityTypes: readonly FacilityHealthRow[],
): number {
  if (!facilityType) return DEFAULT_FACILITY_HEALTH;
  const raw = facilityTypes.find((t) => t.facility_type === facilityType)?.max_health;
  const max = typeof raw === 'string' ? Number(raw) : raw;
  return typeof max === 'number' && Number.isFinite(max) && max > 0 ? max : DEFAULT_FACILITY_HEALTH;
}

/**
 * What a factory refines, in the Economy tab's words — null for anything that is not a factory.
 * Checked from the highest tier down, because "Tier I" is a substring of every other tier.
 */
export function refinesLabel(facilityType: string | null | undefined): string | null {
  const t = facilityType ?? '';
  if (!t.includes('Factory')) return null;
  if (t.includes('Tier IV')) return 'Refines Platinum & Uranium';
  if (t.includes('Tier III')) return 'Refines Aluminum & Titanium';
  if (t.includes('Tier II')) return 'Refines Iron & Diamonds';
  if (t.includes('Tier I')) return 'Refines Copper & Gold';
  return null;
}
