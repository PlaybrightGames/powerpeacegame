/**
 * linkLines.ts — turning stored links into something the board can draw, and answering "may this
 * piece join anything here?" while a placement is being positioned.
 *
 * Pure. No three.js, no Supabase: it takes the link rows and the pieces already on screen and
 * returns cell pairs, so it can be unit-tested and so Board.tsx stays a renderer.
 *
 * The founder's ruling (2026-12-14) is that links live on the BOARD, not on the piece cards: "the
 * piece cards are starting to look too busy". A link is a relationship between cells, which a line
 * between them says better than a badge on either end — and with a cap of three, the line IS the
 * counter. Nothing here adds chrome to a card.
 */
import { canLink, linkRefusal, type LinkPiece } from '../lib/linking';

/** A member of a stored link, as `piece_link_members` holds it. */
export interface LinkMember {
  kind: 'facility' | 'settlement';
  pieceId: number;
}

/** One row of `piece_links` with its members. */
export interface StoredLink {
  id: number;
  planetId: string;
  /** From a trade_link contract: spans nations, exempt from the once-a-cycle rule. */
  isContractLink: boolean;
  members: readonly LinkMember[];
}

/** The minimum a drawable piece must tell us. */
export interface LinkablePlaced {
  kind: string;
  globalId: number;
  q: number;
  r: number;
  nationId: string | null;
}

/** One line to draw: the two cells it joins. */
export interface LinkSegment {
  linkId: number;
  from: { q: number; r: number };
  to: { q: number; r: number };
  /** A contract link is drawn differently — it is the one kind a player cannot edit directly. */
  isContractLink: boolean;
}

const key = (kind: string, id: number) => `${kind}:${id}`;

/** Hex distance on an axial grid. Local so this module pulls in nothing from the renderer. */
function axialDistance(a: { q: number; r: number }, b: { q: number; r: number }): number {
  return (Math.abs(a.q - b.q) + Math.abs(a.q + a.r - b.q - b.r) + Math.abs(a.r - b.r)) / 2;
}

/**
 * The segments to draw for a set of links.
 *
 * Every ADJACENT pair of members gets a line, which for a 3-piece link is either two segments (a
 * chain) or three (a triangle) — both read correctly as "these three are joined". A pair that is not
 * adjacent gets no line: that should not occur, since `link_set` refuses it, but a stale row or a
 * piece picked up and moved would otherwise draw a line across the map.
 *
 * Members whose piece is not on screen are skipped rather than guessed at.
 */
export function linkSegments(
  links: readonly StoredLink[],
  pieces: readonly LinkablePlaced[],
): LinkSegment[] {
  const byKey = new Map(pieces.map((p) => [key(p.kind, p.globalId), p]));
  const out: LinkSegment[] = [];
  for (const link of links) {
    const placed = link.members
      .map((m) => byKey.get(key(m.kind, m.pieceId)))
      .filter((p): p is LinkablePlaced => p != null);
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        if (axialDistance(placed[i], placed[j]) !== 1) continue;
        out.push({
          linkId: link.id,
          from: { q: placed[i].q, r: placed[i].r },
          to: { q: placed[j].q, r: placed[j].r },
          isContractLink: link.isContractLink,
        });
      }
    }
  }
  return out;
}

/** What the board should highlight and say while a piece is being positioned on a cell. */
export interface LinkPreview {
  /** The pieces this one would be able to link to. The rule's own answer. */
  neighbours: { q: number; r: number }[];
  /**
   * Cells to glow: the candidate's OWN cell as well as its neighbours, so the highlight shows the
   * link that would form rather than singling out the other end. Empty when there is nothing to
   * link to -- a lone ring around the cell you are already pointing at says nothing.
   */
  highlight: { q: number; r: number }[];
  /** The links those neighbours already belong to, and how full each is. */
  atCapacity: boolean;
  /** A sentence for the placement status strip, or null when there is nothing to say. */
  refusal: string | null;
}

/**
 * Work out the link consequences of standing a piece on `(q, r)`.
 *
 * `linkOf` maps a piece to the stored link it is in, so the preview can tell a free neighbour from
 * one already in a full link. The warning goes through the SAME status strip that already reports an
 * occupied cell, rather than a new panel — the founder asked for no extra chrome.
 *
 * This is advice, not a gate: placing a piece never fails for link reasons. Linking is a separate,
 * deliberate act afterwards, and `link_set` is what enforces the cap for real.
 */
export function linkPreview(
  candidate: LinkPiece,
  others: readonly LinkPiece[],
  linkOf: (piece: LinkPiece) => { id: number; memberCount: number } | null,
  opts: Parameters<typeof canLink>[2] = {},
): LinkPreview {
  const neighbours = others.filter((o) => canLink(candidate, o, opts));

  // The fullest link among the neighbours decides the warning: if every neighbour is already in a
  // full link there is nothing to join, which is the case worth saying out loud.
  const counts = neighbours.map((n) => linkOf(n)?.memberCount ?? 0);
  const joinable = counts.filter((c) => c < 3).length;
  const atCapacity = neighbours.length > 0 && joinable === 0;

  const cells = neighbours.map((n) => ({ q: n.q, r: n.r }));
  return {
    neighbours: cells,
    // Both ends, because a link is a relationship between two cells and a highlight on one of them
    // reads as "that piece is special" instead of "these two would join".
    highlight: cells.length > 0 ? [{ q: candidate.q, r: candidate.r }, ...cells] : [],
    atCapacity,
    refusal: linkRefusal(atCapacity ? 3 : 0, neighbours.length),
  };
}
