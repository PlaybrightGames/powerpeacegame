/**
 * tabledTypes.ts — which facility types are part of the current game.
 *
 * Founder, 2026-12-15: Military Headquarters, Food Processing Plant and Asteroid Miner are TABLED
 * for this playtest — "it will be added later but not for this playtest". The database marks them
 * `facility_types.is_available = false` and refuses to order or build them; this is the client's
 * half, so the store and the host's add-pieces list never offer something the server would refuse.
 *
 * Deliberately NOT `is_purchasable`: mines are not for sale but are in the game (the host hands them
 * out), so "can a player buy it" and "is it in this game" are different questions.
 */

/** True when a type has been taken out of the current game. A missing flag means it is in play. */
export function isTabled(type: { is_available?: boolean | null }): boolean {
  return type.is_available === false;
}

/** The types that are part of the current game, in their original order. */
export function typesInPlay<T extends { is_available?: boolean | null }>(types: readonly T[]): T[] {
  return types.filter((t) => !isTabled(t));
}
