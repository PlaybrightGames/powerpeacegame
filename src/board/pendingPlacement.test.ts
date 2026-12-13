import { describe, it, expect } from 'vitest';
import {
  beginPlacement,
  isPendingAt,
  isPendingPiece,
  movePlacement,
  pendingLivePiece,
  pendingVerbs,
  shouldDropPending,
  type PlaceablePiece,
} from './pendingPlacement';

const factory: PlaceablePiece = { key: 'facility:7', kind: 'facility', typeKey: 'Coal Power Plant', globalId: 7 };
const truck: PlaceablePiece = { key: 'unit:3', kind: 'unit', typeKey: 'Truck', globalId: 3 };

describe('putting a piece down', () => {
  it('remembers which piece, and where', () => {
    expect(beginPlacement(factory, 1, 2, -3)).toEqual({
      key: 'facility:7',
      kind: 'facility',
      typeKey: 'Coal Power Plant',
      slot: 1,
      q: 2,
      r: -3,
    });
  });

  it('moves to another cell without becoming another piece', () => {
    const moved = movePlacement(beginPlacement(factory, 1, 2, -3), 0, 5, 5);
    expect(moved).toMatchObject({ key: 'facility:7', typeKey: 'Coal Power Plant', slot: 0, q: 5, r: 5 });
  });

  it('knows which cell it is on', () => {
    const p = beginPlacement(factory, 1, 2, -3);
    expect(isPendingAt(p, 1, 2, -3)).toBe(true);
    expect(isPendingAt(p, 1, 2, -2)).toBe(false);
    expect(isPendingAt(p, 0, 2, -3)).toBe(false);
    expect(isPendingAt(null, 1, 2, -3)).toBe(false);
  });
});

describe('what is on offer', () => {
  it('offers a structure the turn as well', () => {
    expect(pendingVerbs(beginPlacement(factory, 0, 0, 0))).toEqual(['confirm', 'rotate', 'cancel']);
  });

  it('does NOT offer a unit the turn — its heading comes from its route', () => {
    expect(pendingVerbs(beginPlacement(truck, 0, 0, 0))).toEqual(['confirm', 'cancel']);
  });

  it('offers nothing when nothing is pending', () => {
    expect(pendingVerbs(null)).toEqual([]);
  });
});

describe('when the pending placement is dropped', () => {
  const pending = beginPlacement(factory, 0, 0, 0);
  const ok = { selectedKey: 'facility:7', mode: 'place', paused: false };

  it('survives while the same piece is being placed', () => {
    expect(shouldDropPending(pending, ok)).toBe(false);
  });

  it('goes when the player chooses a different piece', () => {
    expect(shouldDropPending(pending, { ...ok, selectedKey: 'facility:8' })).toBe(true);
    expect(shouldDropPending(pending, { ...ok, selectedKey: null })).toBe(true);
  });

  it('goes when the board leaves placing', () => {
    for (const mode of ['ship', 'move', 'adminMove']) {
      expect(shouldDropPending(pending, { ...ok, mode })).toBe(true);
    }
  });

  it('goes when the game pauses, because confirming would be refused anyway', () => {
    expect(shouldDropPending(pending, { ...ok, paused: true })).toBe(true);
  });

  it('is a no-op when nothing is pending', () => {
    expect(shouldDropPending(null, { selectedKey: null, mode: 'ship', paused: true })).toBe(false);
  });
});

describe('drawn as a board piece', () => {
  it('stands on the pending cell, in the placing nation’s colour, at the chosen facing', () => {
    const drawn = pendingLivePiece(beginPlacement(factory, 2, 1, -1), 'C', 180);
    expect(drawn).toMatchObject({ slot: 2, q: 1, r: -1, nationId: 'C', typeKey: 'Coal Power Plant', facing: 180 });
  });

  it('draws a unit at 0°, exactly as a placed unit is drawn', () => {
    expect(pendingLivePiece(beginPlacement(truck, 0, 0, 0), 'A', 270).facing).toBe(0);
  });

  it('can never be mistaken for a row the database returned', () => {
    const drawn = pendingLivePiece(beginPlacement(factory, 0, 0, 0), 'A', 0);
    expect(drawn.globalId).toBeLessThan(0);
    expect(drawn.key.startsWith('pending:')).toBe(true);
    expect(isPendingPiece(drawn)).toBe(true);
    expect(isPendingPiece({ globalId: 7 })).toBe(false);
  });
});
