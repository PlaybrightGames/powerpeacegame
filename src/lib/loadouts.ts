/**
 * loadouts.ts — the shape of a combination piece, and how to read one.
 *
 * A loadout is art for a HOST carrying RIDERS: a Battleship with two Cruise Missiles, a Missile
 * Satellite with a Defense Radar and an ICBM. Its manifest `key` is the one key in the pack that is
 * NOT a database primary key — "a satellite carrying a radar" is a state two rows are in, not a
 * type the DB has (see `PackManifest.loadouts`).
 *
 * Two things this file exists to get right, both of which the first shape got wrong:
 *
 *   • **Riders are a LIST.** The original entry had one `rider` and one `rider_count`, which could
 *     not describe the art the artist actually drew — six of the eight combinations delivered on
 *     2026-12-12 carry a Defense Radar *and* a missile. A list says that; a pair of fields cannot.
 *   • **A host is not always a unit.** `Military Base + Defense Radar` hangs a radar on a FACILITY.
 *     Nothing here assumes which table a part comes from; the caller checks the key against both.
 *
 * Pure: no three.js, no React, no fetch.
 */
import type { AssetEntry } from './assetResolver';

/** One kind of rider the host is carrying, and how many of it. */
export interface LoadoutRider {
  /** A `unit_types` key — the thing being carried. */
  type: string;
  /** How many of that rider the art shows. At least one. */
  count: number;
}

/** A manifest loadout entry, once its combination fields have been checked. */
export interface LoadoutEntry extends AssetEntry {
  /** A `unit_types` OR `facility_types` key — the thing doing the carrying. */
  host: string;
  riders: LoadoutRider[];
}

const isKey = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/**
 * Read an entry's combination fields, or explain what is wrong with them.
 *
 * Returns a message rather than throwing: the caller is usually a test listing every bad entry at
 * once, and the first failure is rarely the only one worth seeing.
 */
export function loadoutProblem(entry: AssetEntry): string | null {
  if (!isKey(entry.host)) return `host must be a non-empty key, got ${JSON.stringify(entry.host)}`;
  const riders = entry.riders;
  if (!Array.isArray(riders) || riders.length === 0) return 'riders must be a non-empty array';
  for (const [i, raw] of riders.entries()) {
    const rider = raw as Partial<LoadoutRider>;
    if (!isKey(rider?.type)) return `riders[${i}].type must be a non-empty key`;
    if (!Number.isInteger(rider.count) || (rider.count as number) < 1) {
      return `riders[${i}].count must be a whole number of at least 1, got ${JSON.stringify(rider.count)}`;
    }
  }
  // The same rider twice is two entries that should have been one, and it would quietly
  // under-report the count to anything that reads the first match.
  const types = riders.map((r) => (r as LoadoutRider).type);
  if (new Set(types).size !== types.length) return `riders repeat a type: ${types.join(', ')}`;
  return null;
}

/** True when `entry` carries a well-formed host and rider list. */
export function isLoadout(entry: AssetEntry): entry is LoadoutEntry {
  return loadoutProblem(entry) === null;
}

/**
 * Every type key a loadout names — the host first, then each rider.
 *
 * What a caller checks against the real type tables, so a typo in the manifest cannot sit there
 * looking plausible.
 */
export function loadoutParts(entry: LoadoutEntry): string[] {
  return [entry.host, ...entry.riders.map((r) => r.type)];
}

/**
 * A canonical string for the exact combination, COUNTS INCLUDED.
 *
 * `loadoutParts` deliberately drops the counts — it answers "which types does this name". That
 * makes it the wrong thing to compare two loadouts by: "Battleship + 1 Cruise Missile" and
 * "Battleship + 2 Cruise Missiles" are different art for the same two types. Rider order is not
 * meaningful, so it is sorted out of the signature.
 */
export function loadoutSignature(entry: LoadoutEntry): string {
  const riders = entry.riders
    .map((r) => `${r.count}x ${r.type}`)
    .sort((a, b) => a.localeCompare(b));
  return [entry.host, ...riders].join(' + ');
}

/** How many of `type` this loadout carries — 0 when it carries none. */
export function riderCount(entry: LoadoutEntry, type: string): number {
  return entry.riders.find((r) => r.type === type)?.count ?? 0;
}

/** Total riders on the host, however many kinds they are. */
export function totalRiders(entry: LoadoutEntry): number {
  return entry.riders.reduce((n, r) => n + r.count, 0);
}
