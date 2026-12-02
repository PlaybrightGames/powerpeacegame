/**
 * Pure helper for the `/board` 2×2 planet-tile layout.
 *
 * The board shows a fixed 2×2 grid of four planet tiles (see `ART_SPEC.md` §1).
 * This function decides *which nation occupies which slot* and *how it's tinted /
 * labelled*, from the same live `nationScores` the leaderboard uses — so the
 * numeric truth on each tile matches the tables. Keeping it here (no React, no
 * `three`) makes the selection/ordering trivially unit-testable and keeps the
 * 3D component a thin presentation layer.
 *
 * Deliberately NOT here (pending game-design, `ART_SPEC.md` §10): per-hex
 * placement, terrain, and which planet a nation actually lives on. These are
 * placeholder tiles — the slot mapping is just "top active nations by score".
 */
import { nationColors } from '../styleConstants';

/** How many tiles the 2×2 board shows. */
export const TILE_COUNT = 4;

/** Tint for a slot with no nation yet (signed-out / fewer than 4 nations). */
export const PLACEHOLDER_TILE_COLOR = '#33475a';

export interface PlanetTile {
  /** Grid slot 0..3 (row-major: 0=top-left, 1=top-right, 2=bottom-left, 3=bottom-right). */
  slot: number;
  /** Nation letter occupying this slot, or null for an empty placeholder slot. */
  nationId: string | null;
  /** Live score for the nation, or null when the slot is empty. */
  points: number | null;
  /** Tile tint — the nation colour, or the placeholder colour for an empty slot. */
  color: string;
  /** True when this slot is the signed-in player's own nation (for highlighting). */
  isYou: boolean;
}

/**
 * Build the four board tiles from live scores.
 *
 * Active nations are ranked by score (highest first; ties broken by nation id for
 * a stable, deterministic order) and the top four fill the slots. Any remaining
 * slots are neutral placeholder tiles. Inactive nations are ignored, matching the
 * leaderboard's `isactive` filter.
 *
 * @param nationScores  Live `nationScores` from `useGameData()`.
 * @param myNationId    The signed-in player's nation id, if any.
 */
export function planetTiles(
  nationScores: readonly { id: string; total_points: number; isactive?: boolean }[],
  myNationId: string | null | undefined,
): PlanetTile[] {
  const ranked = nationScores
    .filter((n) => n.isactive !== false)
    .slice()
    .sort((a, b) =>
      b.total_points - a.total_points || a.id.localeCompare(b.id),
    )
    .slice(0, TILE_COUNT);

  return Array.from({ length: TILE_COUNT }, (_, slot): PlanetTile => {
    const nation = ranked[slot];
    if (!nation) {
      return {
        slot,
        nationId: null,
        points: null,
        color: PLACEHOLDER_TILE_COLOR,
        isYou: false,
      };
    }
    return {
      slot,
      nationId: nation.id,
      points: nation.total_points,
      color: nationColors[nation.id] ?? PLACEHOLDER_TILE_COLOR,
      isYou: !!myNationId && nation.id === myNationId,
    };
  });
}
