/**
 * cellCrowd.ts — where each piece sharing ONE cell is drawn, so two pieces read as two.
 *
 * Founder, 2026-12-16: "when two pieces are in the same cell (like two troops that are not
 * combined), i need to be able to see them separately so I know there are two." Then, ruling the
 * same day: "Only troops and tanks should ever be placed in the same cell. They can follow the
 * overlap but visible suggestion."
 *
 * So the rule:
 *   - only {@link CROWD_TYPES} (Troops and Tanks, in any mix) form a crowd, and only on the GROUND
 *     (they are ground units; nothing crowds in the air);
 *   - one alone: at the centre, exactly as before;
 *   - two or more: fanned out on a ring round the centre, evenly spaced, in a fixed order (nation,
 *     then type, then id) so the layout never jumps between renders. The ring GROWS with the count.
 *     They may overlap a little or poke past the hex edge — what matters is that each is SEEN and
 *     can be clicked;
 *   - at most {@link MAX_SPREAD} are drawn; any more are counted in a "+N" (never the group's "×N",
 *     which means members of ONE piece);
 *   - everything else — every other unit, every structure — is in no crowd and is drawn at its
 *     cell's centre as it always was, even where old data has two of them together.
 *
 * Visual only: hits are resolved on the server by CELL, so where a piece sits inside its cell
 * changes nothing in the game.
 *
 * Pure: no React, no three.js. Distances are in world units, tuned at a 1.5 cell and scaled with the
 * board's cell (`CELL_SCALE`), since pieces shrink with it.
 */
import { CELL_SCALE } from './planetPresets';

/** The only unit types that may share a cell (founder, 2026-12-16), and so the only ones that crowd. */
export const CROWD_TYPES: readonly string[] = ['Troops', 'Tank'];

/** True for a type that may share its cell with others of {@link CROWD_TYPES}. */
export function crowds(typeKey: string | null | undefined): boolean {
  return typeof typeKey === 'string' && CROWD_TYPES.includes(typeKey);
}

/** The most pieces fanned out on one cell; the rest become "+N". */
export const MAX_SPREAD = 6;

/**
 * Distance between neighbours on the ring — about a Troops' width (0.49 world units) and a half, so
 * soldiers stand clear and tanks (0.91 long) overlap only a little.
 */
export const CROWD_SPACING = 0.75 * CELL_SCALE;

/** The smallest ring, so even two read as two at a glance. */
export const MIN_RING = 0.45 * CELL_SCALE;

/** One piece as the crowd layout reads it. */
export interface CrowdMember {
  /** Stable, unique key (the board's `LivePiece.key`). */
  key: string;
  nationId: string | null;
  typeKey: string | null;
  /** Row id — the last word on order. */
  id: number;
}

/** Where one cell's pieces are drawn. */
export interface CellLayout {
  /** Offset (x, z) from the cell centre for every piece that IS drawn. */
  offsets: Map<string, readonly [number, number]>;
  /** Keys of pieces NOT drawn — counted in {@link CellLayout.overflow}. */
  hidden: string[];
  /** How many pieces are not drawn: the "+N". */
  overflow: number;
}

/** Deterministic order: nation, then type, then id, then key. */
export function crowdOrder(a: CrowdMember, b: CrowdMember): number {
  return (
    (a.nationId ?? '').localeCompare(b.nationId ?? '') ||
    (a.typeKey ?? '').localeCompare(b.typeKey ?? '') ||
    a.id - b.id ||
    a.key.localeCompare(b.key)
  );
}

/** The ring radius for `k` pieces: neighbours {@link CROWD_SPACING} apart, never under {@link MIN_RING}. 0 for one. */
export function ringRadius(k: number): number {
  if (k <= 1) return 0;
  return Math.max(MIN_RING, CROWD_SPACING / (2 * Math.sin(Math.PI / k)));
}

/**
 * Lay out the crowd on ONE cell. Order of `members` does not matter. The first
 * {@link MAX_SPREAD} in {@link crowdOrder} are fanned out, the first along +x; the rest are hidden
 * and counted.
 */
export function layoutCell(members: readonly CrowdMember[]): CellLayout {
  const offsets = new Map<string, readonly [number, number]>();
  const sorted = [...members].sort(crowdOrder);
  const shown = sorted.slice(0, MAX_SPREAD);
  const rho = ringRadius(shown.length);
  shown.forEach((m, i) => {
    const a = (2 * Math.PI * i) / shown.length;
    offsets.set(m.key, [rho * Math.cos(a), rho * Math.sin(a)]);
  });
  const hidden = sorted.slice(MAX_SPREAD).map((m) => m.key);
  return { offsets, hidden, overflow: hidden.length };
}

/** A "+N" to draw: how many pieces on one cell are not drawn, and one of that crowd to place it by. */
export interface CrowdOverflow<T> {
  cell: string;
  count: number;
  /** A member of the crowd — the board places the badge over its cell. */
  at: T;
}

/** Every crowd on a board, laid out. */
export interface CrowdPlan<T> {
  /** Offset (x, z) of every piece drawn in a crowd of two or more; absent = centred as always. */
  offsets: Map<string, readonly [number, number]>;
  /** Keys of the pieces not drawn (beyond {@link MAX_SPREAD} on one cell). */
  hidden: Set<string>;
  overflow: CrowdOverflow<T>[];
}

/**
 * Group `items` by cell and lay each crowd out. `describe` returns the item's cell (any string
 * naming it uniquely) and its crowd facts, or null when it is in no crowd — not a Troops or Tank,
 * on the move, in the air — and is then drawn as it always was.
 */
export function planCrowds<T>(
  items: readonly T[],
  describe: (item: T) => (CrowdMember & { cell: string }) | null,
): CrowdPlan<T> {
  const groups = new Map<string, { members: CrowdMember[]; items: T[] }>();
  const seen = new Set<string>();
  for (const item of items) {
    const d = describe(item);
    if (!d || seen.has(d.key)) continue;
    seen.add(d.key);
    let g = groups.get(d.cell);
    if (!g) {
      g = { members: [], items: [] };
      groups.set(d.cell, g);
    }
    g.members.push(d);
    g.items.push(item);
  }

  const offsets = new Map<string, readonly [number, number]>();
  const hidden = new Set<string>();
  const overflow: CrowdOverflow<T>[] = [];
  for (const [cell, g] of groups) {
    if (g.members.length < 2) continue;
    const laid = layoutCell(g.members);
    for (const [k, v] of laid.offsets) offsets.set(k, v);
    for (const k of laid.hidden) hidden.add(k);
    if (laid.overflow > 0) overflow.push({ cell, count: laid.overflow, at: g.items[0] });
  }
  return { offsets, hidden, overflow };
}

/** The words for a "+N": what it means, for its label. */
export function overflowLabel(count: number): string {
  return count === 1 ? '1 more piece on this cell, not drawn' : `${count} more pieces on this cell, not drawn`;
}
