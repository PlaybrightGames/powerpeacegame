/**
 * Pure helper for the `/board` planet layout.
 *
 * The board draws four planets in a fixed 2×2 arrangement (see `ART_SPEC.md` §1). This module
 * supplies the slots, and nothing else.
 *
 * WHAT USED TO BE HERE, and why it is gone. This file used to rank every nation by live score and
 * assign the top four to the four slots, tinting and labelling each one — a leftover of the era
 * when the board WAS four coloured placeholder tiles, before real planets existed. It encoded a
 * rule the game does not have: that a nation owns a planet by being high on the leaderboard. The
 * real model is four named planets (Acra, Magister, Quoron, Moon Zy) that nations place pieces on
 * at planet-local `q,r`, with `nation.home_planet_id` saying where a nation lives.
 *
 * The ranking was only ever read by a caption over each planet. That caption never actually
 * rendered — it was gated on an active nation, and no nation has ever had `is_active = true` — so
 * turning on the admin feature that sets that flag would have made it appear, announcing something
 * untrue. Caption and ranking both removed 2026-12-09.
 *
 * The slots are a frozen constant rather than a function: they never vary, and handing the board a
 * fresh array on every render made `tiles` a new identity each time for no reason.
 */

/** How many planets the board shows. */
export const TILE_COUNT = 4;

/** Tint for a piece whose nation has no colour of its own. */
export const PLACEHOLDER_TILE_COLOR = '#33475a';

export interface PlanetTile {
  /** Grid slot 0..3 (row-major: 0=top-left, 1=top-right, 2=bottom-left, 3=bottom-right). */
  slot: number;
}

/**
 * The four board slots, in order.
 *
 * Everything a planet actually draws — its geometry, terrain, pieces, spin and click handling — is
 * looked up by this slot number, so the slot is the whole of what the board needs from here.
 */
export const PLANET_TILES: readonly PlanetTile[] = Object.freeze(
  Array.from({ length: TILE_COUNT }, (_, slot) => Object.freeze({ slot })),
);
