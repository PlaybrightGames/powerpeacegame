/**
 * labelledMaps.ts — which painted label set belongs to which planet on the board, right now.
 *
 * A label set is tied to the exact map it was painted on (`mapKey`), never just to a planet. A
 * slot backed by authored art uses that art's key (`acra_test`) — but only once the baked field
 * has actually loaded. Until then the slot is drawing its procedural stand-in, and labels painted
 * for the art would land on the wrong cells. So the key follows what is on screen, not what the
 * slot will eventually show.
 *
 * Pure: no React, no database.
 */
import { BAKED_SLOTS } from './bakedPlanets';
import type { LabelSet } from '../lib/cellLabels';

/** Map key for a slot drawing its procedural planet. Stable as long as the generator is. */
export const proceduralMapKey = (slot: number): string => `procedural-p${slot}`;

/**
 * The map a slot is showing: its baked art's key once that has loaded, else its procedural key.
 * `bakedLoaded` is whether the slot's baked field is the map in use.
 */
export function mapKeyForSlot(slot: number, bakedLoaded: boolean): string {
  const baked = BAKED_SLOTS[slot];
  return baked && bakedLoaded ? baked : proceduralMapKey(slot);
}

/** Every map key the board could be showing, for the one read that fetches labels. */
export function candidateMapKeys(slots: readonly number[]): string[] {
  const keys = new Set<string>();
  for (const slot of slots) {
    keys.add(proceduralMapKey(slot));
    const baked = BAKED_SLOTS[slot];
    if (baked) keys.add(baked);
  }
  return [...keys].sort();
}

/** The stored set for this planet on this map, if the host has painted one. */
export function labelSetFor(
  sets: readonly LabelSet[],
  planetId: string | null | undefined,
  mapKey: string,
): LabelSet | null {
  if (!planetId) return null;
  return sets.find((s) => s.planetId === planetId && s.mapKey === mapKey) ?? null;
}

/**
 * The map a slot SETTLES on, or null while an art slot is still drawing its procedural stand-in.
 * Heights are uploaded only for this map (`useHeightSync`): a stand-in's heights saved as the
 * planet's would become its newest set, and the server would judge line of sight on a planet
 * nobody is looking at.
 */
export function settledMapKey(slot: number, bakedLoaded: boolean): string | null {
  return BAKED_SLOTS[slot] && !bakedLoaded ? null : mapKeyForSlot(slot, bakedLoaded);
}
