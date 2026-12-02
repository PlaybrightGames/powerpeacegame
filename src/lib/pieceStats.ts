/**
 * pieceStats.ts — piece facts the database does not carry yet, in ONE place.
 *
 * `facility_types` has no max-health column, so the Economy tab has always hard-coded one, and it
 * words what each factory tier refines itself. Both now live here so the board's piece card and
 * the Economy tab cannot disagree. Move max health into `facility_types` when that column exists.
 *
 * Pure: no React, no I/O.
 */

/** A facility's full health: a Military Base takes 300, everything else 50. */
export function facilityMaxHealth(facilityType: string | null | undefined): number {
  return facilityType === 'Military Base' ? 300 : 50;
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
