import { describe, it, expect } from 'vitest';
import {
  planetTiles,
  TILE_COUNT,
  PLACEHOLDER_TILE_COLOR,
} from './boardLayout';
import { nationColors } from '../styleConstants';

const score = (id: string, total_points: number, isactive = true) => ({
  id,
  total_points,
  isactive,
});

describe('planetTiles', () => {
  it('always returns exactly four slots', () => {
    expect(planetTiles([], null)).toHaveLength(TILE_COUNT);
    expect(planetTiles([score('A', 10)], null)).toHaveLength(TILE_COUNT);
    expect(
      planetTiles(
        [score('A', 1), score('B', 2), score('C', 3), score('D', 4), score('E', 5)],
        null,
      ),
    ).toHaveLength(TILE_COUNT);
  });

  it('ranks nations by score, highest first, into the slots', () => {
    const tiles = planetTiles(
      [score('A', 30), score('B', 90), score('C', 60)],
      null,
    );
    expect(tiles.map((t) => t.nationId)).toEqual(['B', 'C', 'A', null]);
    expect(tiles.map((t) => t.points)).toEqual([90, 60, 30, null]);
    expect(tiles.map((t) => t.slot)).toEqual([0, 1, 2, 3]);
  });

  it('breaks score ties deterministically by nation id', () => {
    const tiles = planetTiles([score('D', 50), score('A', 50)], null);
    expect(tiles.slice(0, 2).map((t) => t.nationId)).toEqual(['A', 'D']);
  });

  it('keeps only the top four when more than four nations exist', () => {
    const tiles = planetTiles(
      [
        score('A', 10),
        score('B', 20),
        score('C', 30),
        score('D', 40),
        score('E', 50),
      ],
      null,
    );
    expect(tiles.map((t) => t.nationId)).toEqual(['E', 'D', 'C', 'B']);
  });

  it('ignores inactive nations, matching the leaderboard filter', () => {
    const tiles = planetTiles(
      [score('A', 99, false), score('B', 5, true)],
      null,
    );
    expect(tiles[0].nationId).toBe('B');
    expect(tiles[1].nationId).toBeNull();
  });

  it('tints occupied tiles with the nation colour and empties with the placeholder', () => {
    const tiles = planetTiles([score('A', 10)], null);
    expect(tiles[0].color).toBe(nationColors['A']);
    expect(tiles[1].color).toBe(PLACEHOLDER_TILE_COLOR);
  });

  it('flags the signed-in player’s own nation and no other', () => {
    const tiles = planetTiles([score('A', 10), score('B', 20)], 'A');
    const you = tiles.filter((t) => t.isYou);
    expect(you).toHaveLength(1);
    expect(you[0].nationId).toBe('A');
  });

  it('flags no tile as “you” when signed out or the nation is absent', () => {
    expect(planetTiles([score('A', 10)], null).some((t) => t.isYou)).toBe(false);
    expect(planetTiles([score('A', 10)], 'Z').some((t) => t.isYou)).toBe(false);
  });

  it('returns all placeholder tiles when there are no scores (signed out)', () => {
    const tiles = planetTiles([], null);
    expect(tiles.every((t) => t.nationId === null && t.points === null)).toBe(true);
    expect(tiles.every((t) => t.color === PLACEHOLDER_TILE_COLOR)).toBe(true);
  });
});
