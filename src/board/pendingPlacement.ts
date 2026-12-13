/**
 * pendingPlacement.ts — "confirm placement": look before you commit.
 *
 * Founder, 2026-12-12: "I want to make a 'confirm placement' option when a nation is placing a
 * piece, so they can actually see what it looks like placed, and if they want to change orientation
 * or move they can before confirming."
 *
 * The thumbnail (`PiecePreview`) answers "which way is it pointing". It cannot answer "does this
 * belong HERE" — next to the neighbour, on that ridge, facing the road. Only the board can, and
 * until now the only way to ask it was to place the piece for real and live with the answer: a
 * nation cannot move or turn its own piece once it is down (founder, 2026-12-11), so a misplaced
 * building needed the host.
 *
 * NOTHING IS WRITTEN UNTIL CONFIRM. The pending placement is local state and the piece on the board
 * is drawn from it, so turning and moving cost no round trips, walking away leaves no half-placed
 * row, and `place_piece` is still called exactly once per piece. That is also what keeps the
 * can't-move-your-own-piece rule intact: all the adjusting happens before the row exists.
 *
 * FACING LIVES IN THE BOARD, not here. The placement bar's rotate control already drives it and
 * deliberately holds its value between placements (a row of buildings usually faces one way), so a
 * copy here would be a second truth to keep in step.
 *
 * Pure: no three.js, no React, no Supabase.
 */
import type { LivePiece, PieceKind } from './livePieces';

/** A piece the player has put down on the board but not yet committed. */
export interface PendingPlacement {
  /** The unplaced piece's key, as `PlacementBar` lists it — what `place_piece` will be called for. */
  key: string;
  kind: PieceKind;
  /** DB type key, for the art. */
  typeKey: string | null;
  slot: number;
  q: number;
  r: number;
}

/** What the player can do with a pending placement. */
export type PendingVerb = 'confirm' | 'rotate' | 'cancel';

export const PENDING_LABEL: Record<PendingVerb, string> = {
  confirm: 'Place it here',
  rotate: 'Rotate 90°',
  cancel: 'Cancel',
};

/**
 * The piece the player chose, as the placement bar describes it. Structural, so this module does
 * not depend on the bar's own types.
 */
export interface PlaceablePiece {
  key: string;
  kind: PieceKind;
  typeKey: string | null;
  globalId: number;
}

/** Put `piece` down on a cell, pending confirmation. */
export function beginPlacement(
  piece: PlaceablePiece,
  slot: number,
  q: number,
  r: number,
): PendingPlacement {
  return { key: piece.key, kind: piece.kind, typeKey: piece.typeKey, slot, q, r };
}

/**
 * Move a pending placement to another cell.
 *
 * There is no separate "move mode" for this: while a placement is pending, clicking another cell
 * IS the move. A second mode would make the player say what they are about to do before doing it,
 * for a gesture that is unambiguous — nothing else on the board is waiting for that click.
 */
export function movePlacement(pending: PendingPlacement, slot: number, q: number, r: number): PendingPlacement {
  return { ...pending, slot, q, r };
}

/** Is `pending` sitting on this cell? */
export function isPendingAt(pending: PendingPlacement | null, slot: number, q: number, r: number): boolean {
  return pending !== null && pending.slot === slot && pending.q === q && pending.r === r;
}

/**
 * What to offer for a pending placement.
 *
 * Rotate is structures only, for the same reason the placement bar hides it: a unit's heading comes
 * from its route, so turning one would promise something the board does not keep.
 */
export function pendingVerbs(pending: PendingPlacement | null): PendingVerb[] {
  if (!pending) return [];
  return pending.kind === 'unit' ? ['confirm', 'cancel'] : ['confirm', 'rotate', 'cancel'];
}

/**
 * Should the pending placement be dropped?
 *
 * It belongs to one chosen piece on one board. Change the piece, leave placing, or have the board
 * pause under you, and what is on screen no longer describes what confirming would do.
 */
export function shouldDropPending(
  pending: PendingPlacement | null,
  next: { selectedKey: string | null; mode: string; paused: boolean },
): boolean {
  if (!pending) return false;
  return next.selectedKey !== pending.key || next.mode !== 'place' || next.paused;
}

/**
 * The pending placement as a board piece, so the board draws it through the SAME path as every
 * placed piece — same art, same shared scale, same ownership ring, same facing.
 *
 * Drawing it any other way would defeat the point: the player is asking what it will look like
 * placed, and a bespoke ghost renderer would answer a slightly different question.
 *
 * `globalId` is negative so it can never collide with a real row, and `key` is prefixed for the
 * same reason — nothing should mistake this for something the database knows about.
 */
export function pendingLivePiece(
  pending: PendingPlacement,
  nationId: string | null,
  facing: number,
): LivePiece {
  return {
    key: `pending:${pending.key}`,
    kind: pending.kind,
    globalId: -1,
    slot: pending.slot,
    q: pending.q,
    r: pending.r,
    layer: null,
    nationId,
    typeKey: pending.typeKey,
    planetId: null,
    // A unit is always drawn at 0°, exactly as a placed one is.
    facing: pending.kind === 'unit' ? 0 : facing,
  };
}

/** True for a piece this module invented — never one the database returned. */
export function isPendingPiece(piece: Pick<LivePiece, 'globalId'>): boolean {
  return piece.globalId < 0;
}
