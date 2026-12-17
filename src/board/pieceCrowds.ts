/**
 * pieceCrowds.ts — the board's side of `lib/cellCrowd.ts`: which drawn pieces share a cell, and
 * how a piece eases into its spot.
 *
 * Only Troops and Tanks STANDING on the ground crowd (founder, 2026-12-16: "Only troops and tanks
 * should ever be placed in the same cell"). A piece on the move is in no crowd — it drives the cell
 * centres of its road — and eases out of its spot as it sets off and into its new one when it
 * arrives ({@link easeToward}). Everything else is drawn at its cell's centre as it always was.
 *
 * Visual only: hits are resolved by the server by CELL (`attack_cell`).
 *
 * Pure: no React, no three.js.
 */
import { crowds, planCrowds, type CrowdPlan } from '../lib/cellCrowd';
import type { LivePiece } from './livePieces';

/** The cell a piece crowds on, or null when it is in no crowd (not Troops/Tank, moving, airborne, in open space). */
export function crowdCell(
  piece: Pick<LivePiece, 'kind' | 'typeKey' | 'journey' | 'crossJourney' | 'planetId' | 'q' | 'r' | 'hover'>,
): string | null {
  if (piece.kind !== 'unit' || !crowds(piece.typeKey)) return null;
  if (piece.journey || piece.crossJourney) return null;
  if (piece.planetId === null || (piece.hover ?? 0) > 0) return null;
  return `${piece.planetId}:${piece.q}:${piece.r}`;
}

/**
 * Lay out every crowded cell among `pieces` — live pieces and the red ghosts of the destroyed
 * together, so a ghost stays exactly where its piece was drawn.
 */
export function boardCrowds(pieces: readonly LivePiece[]): CrowdPlan<LivePiece> {
  return planCrowds(pieces, (piece) => {
    const cell = crowdCell(piece);
    return cell === null
      ? null
      : { cell, key: piece.key, nationId: piece.nationId, typeKey: piece.typeKey, id: piece.globalId };
  });
}

/** How quickly a piece eases to its spot: about 95% of the way in 0.4 s. */
export const CROWD_EASE_RATE = 7.5;

/**
 * One frame of easing from `current` toward `target` (any number of axes), frame-rate independent.
 * Snaps when `dt` is not a usable step, and once within a hair of the target.
 */
export function easeToward(
  current: readonly number[],
  target: readonly number[],
  dt: number,
  rate: number = CROWD_EASE_RATE,
): number[] {
  if (!(dt > 0) || !Number.isFinite(dt)) return [...target];
  const k = 1 - Math.exp(-rate * dt);
  const next = current.map((c, i) => c + (target[i] - c) * k);
  return next.every((v, i) => Math.abs(v - target[i]) < 1e-4) ? [...target] : next;
}
