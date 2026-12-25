/**
 * bridgeBoard.ts — the board's bridge sections, read out of its two piece lists, joined into bridges
 * (`../lib/bridges.ts`). The rows the rules read (`board_pieces`) and the pieces the tiles draw
 * (`LivePiece`, which includes a section still being placed) both come through here, so routing and
 * drawing join sections the same way.
 */
import {
  buildBridgeIndex,
  isBridgeType,
  type BridgeIndex,
  type BridgeSectionInfo,
  type BridgeSectionInput,
} from '../lib/bridges';
import { BRIDGE_ART_CUTS, roadHeightAt, type SectionShape } from '../lib/bridgeGeometry';
import type { PlanetMap } from '../lib/mapData';
import { facingOf, type BoardPieceRow, type LivePiece } from './livePieces';

/** The bridge sections among `board_pieces` rows standing on `planetId`. */
export function bridgeSectionsFromRows(rows: readonly BoardPieceRow[], planetId: string | null): BridgeSectionInput[] {
  const out: BridgeSectionInput[] = [];
  for (const p of rows ?? []) {
    if (p.kind !== 'facility' || !isBridgeType(p.type_key)) continue;
    if (p.planet_id !== planetId || p.q === null || p.r === null) continue;
    out.push({ key: `facility:${p.id}`, q: p.q, r: p.r, facing: facingOf(p.facing) });
  }
  return out;
}

/** The bridge sections among the pieces a tile draws (a section being placed included). */
export function bridgeSectionsFromLive(pieces: readonly LivePiece[]): BridgeSectionInput[] {
  return pieces
    .filter((p) => p.kind === 'facility' && isBridgeType(p.typeKey))
    .map((p) => ({ key: p.key, q: p.q, r: p.r, facing: p.facing }));
}

/** The bridges on one planet, from its `board_pieces` rows. */
export function bridgesOnPlanet(
  rows: readonly BoardPieceRow[],
  planetId: string | null,
  map: PlanetMap | null,
): BridgeIndex {
  return buildBridgeIndex(bridgeSectionsFromRows(rows, planetId), map);
}

/** A planet's ground height at a cell, in world units (`planet.field.get`). */
export type GroundAt = (q: number, r: number) => number;

/** How one section is placed and shaped on its planet. */
export interface DeckPlacement {
  /**
   * World height the bridge's ramp FEET stand at: the higher of the two banks it reaches (founder,
   * 2026-12-24: the deck is level with the higher end's land, and getting on is free). A bridge with
   * no land at either end yet stands at its highest cell.
   */
  base: number;
  /** The section's shape in the art's own units, for `composeSection` and `roadHeightAt`. */
  shape: SectionShape;
  /** World units per authored unit. */
  scale: number;
}

/**
 * Where one section stands and how it is shaped: one `cellStep` long (world units between
 * neighbouring cell centres), level at the higher bank, each ramp reaching down to its own bank.
 */
export function deckPlacement(info: BridgeSectionInfo, groundAt: GroundAt, cellStep: number, scale: number): DeckPlacement {
  const cells = info.landEnds.length > 0 ? info.landEnds : info.chain;
  const base = Math.max(...cells.map((c) => groundAt(c.q, c.r)));
  const first = info.chain[0];
  const last = info.chain[info.chain.length - 1];
  const dropTo = (q: number, r: number) => Math.max(0, base - groundAt(q, r)) / scale;
  return {
    base,
    scale,
    shape: {
      length: cellStep / scale,
      ends: info.ends,
      drop: {
        minus: info.ends.minus === 'ramp' ? dropTo(first.q - info.axis.q, first.r - info.axis.r) : 0,
        plus: info.ends.plus === 'ramp' ? dropTo(last.q + info.axis.q, last.r + info.axis.r) : 0,
      },
    },
  };
}

/**
 * World height of the road at `along` world units from the section's centre, in the direction of its
 * axis — where a driving piece on the bridge is drawn.
 */
export function roadWorldY(deck: DeckPlacement, along: number): number {
  return deck.base + (roadHeightAt(along / deck.scale, deck.shape) - BRIDGE_ART_CUTS.foot) * deck.scale;
}

/** World height of the deck's underside — the top of whatever passes beneath. */
export function undersideWorldY(deck: DeckPlacement): number {
  return deck.base + (BRIDGE_ART_CUTS.underside - BRIDGE_ART_CUTS.foot) * deck.scale;
}

/**
 * How far to LOWER a boat of world height `height` standing at `y` under a bridge so its top stays
 * beneath the deck (founder, 2026-12-24: it must never look like it is ploughing through the bridge).
 * 0 when it already fits.
 */
export function boatSink(deck: DeckPlacement, y: number, height: number): number {
  const clearance = deck.scale * 0.25; // a hair below the beams, so the two never touch
  return Math.max(0, y + height - (undersideWorldY(deck) - clearance));
}
