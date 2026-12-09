import { describe, expect, it } from 'vitest';
import { PLANET_TILES, TILE_COUNT, PLACEHOLDER_TILE_COLOR } from './boardLayout';

describe('PLANET_TILES', () => {
  it('is exactly four slots, in row-major order', () => {
    expect(PLANET_TILES).toHaveLength(TILE_COUNT);
    expect(PLANET_TILES.map((t) => t.slot)).toEqual([0, 1, 2, 3]);
  });

  // The board reads `tiles` on every render. A fresh array each time would hand every child a new
  // identity for a value that cannot change, which is the kind of churn that makes memoising
  // anything downstream pointless.
  it('is a stable identity — the same array and the same objects every time', () => {
    expect(PLANET_TILES).toBe(PLANET_TILES);
    expect(PLANET_TILES[0]).toBe(PLANET_TILES[0]);
  });

  it('is frozen, so a caller cannot reorder the board by accident', () => {
    expect(Object.isFrozen(PLANET_TILES)).toBe(true);
    expect(Object.isFrozen(PLANET_TILES[0])).toBe(true);
  });

  // Guard against the score-ranking layout returning: a tile carries a slot and nothing else.
  it('carries no nation, score or colour — a planet is not owned by the leaderboard', () => {
    for (const tile of PLANET_TILES) {
      expect(Object.keys(tile)).toEqual(['slot']);
    }
  });

  it('still exports the placeholder colour, which live pieces use for an unknown nation', () => {
    expect(PLACEHOLDER_TILE_COLOR).toMatch(/^#[0-9a-f]{6}$/i);
  });
});
