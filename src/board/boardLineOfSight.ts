/**
 * boardLineOfSight.ts — the board's line-of-sight lookup for the attack preview (R3-5).
 *
 * Built from what the board already has: its maps (the art's layers, with the host's painted water
 * applied) and every placed building (`board_pieces`). Heights count only when the server holds the
 * SAME heights for the map on screen (`serverHasHeights`); otherwise height is unknown here exactly
 * as it is on the server, and only buildings block. So the sentence a player sees before firing is
 * the one `attack_cell` would give.
 *
 * Pure: no React, no I/O.
 */
import type { Axial } from '../lib/hex';
import type { PlanetMap } from '../lib/mapData';
import { buildingIndex, lineOfSightBlock } from '../lib/lineOfSight';
import { groundFromMap } from '../lib/planetHeights';
import type { BoardPieceRow } from './livePieces';

export interface BoardLosInput {
  /** The board slot a planet is in. */
  slotOf: (planetId: string) => number | undefined;
  /** The map the rules read for a slot (painted labels applied). */
  mapFor: (slot: number) => PlanetMap | null | undefined;
  /** Whether the server judges height on this slot from the heights this board shows. */
  heightsKnown: (slot: number) => boolean;
  /** Every placed piece, every nation. */
  rows: readonly BoardPieceRow[];
}

/** `(planetId, from, to) → "Blocked: …" | null` for `CombatContext.lineOfSight`. */
export function boardLineOfSight(input: BoardLosInput): (planetId: string, from: Axial, to: Axial) => string | null {
  const buildings = new Map<string, (q: number, r: number) => string | null>();
  return (planetId, from, to) => {
    const slot = input.slotOf(planetId);
    const map = slot === undefined ? null : input.mapFor(slot);
    const ground = map && slot !== undefined && input.heightsKnown(slot) ? groundFromMap(map) : () => undefined;
    let buildingAt = buildings.get(planetId);
    if (!buildingAt) {
      buildingAt = buildingIndex(input.rows, planetId);
      buildings.set(planetId, buildingAt);
    }
    return lineOfSightBlock(from, to, { groundAt: ground, buildingAt })?.reason ?? null;
  };
}
