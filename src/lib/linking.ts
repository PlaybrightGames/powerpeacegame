/**
 * linking.ts — the ADJACENCY-LINK (free-trade) eligibility rule, as pure game logic.
 *
 * Placed facilities/settlements that sit in TOUCHING hex cells and are eligible AUTO-link, purely to
 * allow free resource TRADING between them (no shipment) — this is a trade mechanic, NOT combat
 * (each piece keeps its own cell + health). See memory `adjacency-link-trading`.
 *
 * `canLink` is PURE: it takes the two pieces' already-loaded data (position, nation, kind, resources)
 * and returns whether they may link. The DB owns the data (facilities/settlements + facility_types);
 * the caller loads it and passes it here. Keeping the rule here (not in SQL) makes it unit-testable
 * and reusable on both the board and the server. No React, no three.js, no DB.
 *
 * Founder rules (2026-08-11):
 *   - Factory  → links to any factory, any facility, any settlement (a hub).
 *   - Facility → links to any adjacent settlement or facility (the same-type / shared-resource
 *                restriction was dropped 2026-12-14).
 *   - Settlement → never links to another settlement.
 *   - Same nation, OR two nations holding an active trade_link contract clause — the cross-nation
 *     case the founder wanted, gated on the contract layer as designed. See the `tradeLink`
 *     option on `canLink` and `has_active_trade_link` in SQL.
 */
import { axialDistance, type Axial } from './hex';

/** The four factory facility types — the "hub" pieces that link to anything. */
export const FACTORY_TYPES: readonly string[] = [
  'Tier I Factory',
  'Tier II Factory',
  'Tier III Factory',
  'Tier IV Factory',
];

/** True if a facility_type is one of the factories (a linking hub). */
export function isFactoryType(facilityType: string): boolean {
  return FACTORY_TYPES.includes(facilityType);
}

/**
 * A facility's resource tokens for linking = its output and input resources (nulls/blanks dropped).
 * Two regular facilities link if these sets intersect (e.g. Oil Well output `Oil` ↔ Oil Refinery
 * input `Oil`).
 */
export function facilityResources(
  outputType?: string | null,
  inputType?: string | null,
): string[] {
  return [outputType, inputType].filter(
    (t): t is string => typeof t === 'string' && t.trim() !== '',
  );
}

/** A placed piece as far as linking cares. Built from a facilities/settlements row + its type row. */
export interface LinkPiece {
  /** Optional caller id (e.g. global_id) — carried through, not used by the rules. */
  id?: string | number;
  /** Which table it comes from. */
  category: 'facility' | 'settlement';
  /** Facility only: is this one of the FACTORY_TYPES (a hub)? */
  isFactory?: boolean;
  /** The facility_type / settlement_type name (for the same-type link rule). */
  typeName: string;
  /** Owning nation id. */
  nationId: string;
  /** Which planet it sits on (links are within a planet). */
  planetId: string;
  /** Planet-local hex cell. */
  q: number;
  r: number;
  /** Facility only: its {output, input} resource tokens (see {@link facilityResources}). */
  resources?: readonly string[];
}

/** True when two pieces occupy directly-touching hex cells on the same planet (distance 1). */
export function areAdjacent(a: LinkPiece, b: LinkPiece): boolean {
  if (a.planetId !== b.planetId) return false;
  const d = axialDistance({ q: a.q, r: a.r } as Axial, { q: b.q, r: b.r } as Axial);
  return d === 1;
}

// `resourcesIntersect` and an `isFactory` helper lived here until 2026-12-14. The widened rule asks
// neither question — any two adjacent pieces may link — so they went with it. `isFactoryType` and
// `facilityResources` are still exported: `linkable_pieces` carries both columns and callers build
// LinkPiece from them.

/** Options for the link rule. Pure: the caller supplies live state (active trade-links) as a predicate. */
export interface LinkOptions {
  /**
   * True when the two nations have an ACTIVE trade_link contract, which allows a cross-nation link
   * (else links are same-nation only). Mirrors the SQL `has_active_trade_link` used by `link_reachable`.
   * The caller (board/UI) builds this from the active contracts it has loaded.
   */
  tradeLink?: (nationA: string, nationB: string) => boolean;
}

/**
 * Whether two placed pieces may AUTO-link for free trade. Symmetric. Requires: directly adjacent cells,
 * an eligible type pairing (file header), and either the SAME nation or an active trade_link between the
 * two nations (cross-nation).
 */
export function canLink(a: LinkPiece, b: LinkPiece, opts: LinkOptions = {}): boolean {
  // Same nation, OR a cross-nation link allowed by an active trade_link contract.
  if (a.nationId !== b.nationId && !(opts.tradeLink?.(a.nationId, b.nationId) ?? false)) return false;
  if (!areAdjacent(a, b)) return false;

  // Two settlements never link: settlements trade through a facility.
  if (a.category === 'settlement' && b.category === 'settlement') return false;

  // Everything else adjacent may link. Until 2026-12-14 two plain facilities also had to share a
  // type or a resource — an oil well could not feed a farm. The founder removed that ("they should
  // be allowed to link to other resource types too"), which is only safe because a link is now
  // capped at MAX_LINK_MEMBERS and chosen rather than derived from position.
  return true;
}

/**
 * The most pieces one link may hold (founder, 2026-12-14): "only 3 things should be allowed to link,
 * no matter what the neighbours are".
 *
 * This is a cap on the GROUP, not on how many of its six sides a piece may use. It is also why links
 * are stored rather than derived — four eligible neighbours in a row give no way to tell which three
 * are linked, so the player chooses and the choice is kept. Mirrored by `link_set` in SQL.
 */
export const MAX_LINK_MEMBERS = 3;

/** True when a link is full and cannot take another piece. */
export function linkAtCapacity(memberCount: number): boolean {
  return memberCount >= MAX_LINK_MEMBERS;
}

/**
 * Why a piece cannot join this link, or `null` when it can. The board shows this while a piece is
 * being positioned, through the same status strip that reports an occupied cell.
 */
export function linkRefusal(memberCount: number, eligibleNeighbours: number): string | null {
  if (eligibleNeighbours === 0) return 'Nothing here to link to — a link needs neighbouring cells.';
  if (linkAtCapacity(memberCount)) {
    return `That link already holds ${MAX_LINK_MEMBERS} pieces, which is the limit.`;
  }
  return null;
}

/**
 * Partition pieces into TRADING CLUSTERS — the connected components of the `canLink` graph. Two pieces
 * fall in the same cluster if a chain of adjacent, eligible links joins them (so a chain A–B–C is one
 * cluster even though A and C don't touch). Every piece appears in exactly one group; a piece with no
 * links is its own size-1 cluster.
 *
 * Pass the candidate set the caller cares about (e.g. all of a nation's placed pieces on a planet);
 * `canLink` still enforces nation/adjacency/eligibility, so extra pieces never link spuriously. Pure.
 * O(n²) pairwise — fine at piece counts; swap for a cell-index if it ever needs to scale.
 */
export function cluster(pieces: readonly LinkPiece[], opts: LinkOptions = {}): LinkPiece[][] {
  const n = pieces.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    let root = x;
    while (parent[root] !== root) root = parent[root];
    while (parent[x] !== root) {
      const next = parent[x];
      parent[x] = root; // path compression
      x = next;
    }
    return root;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (canLink(pieces[i], pieces[j], opts)) union(i, j);
    }
  }

  const groups = new Map<number, LinkPiece[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    const g = groups.get(root);
    if (g) g.push(pieces[i]);
    else groups.set(root, [pieces[i]]);
  }
  return [...groups.values()];
}

/**
 * The trading cluster containing `piece` — its full connected trading network (includes `piece`
 * itself). Handy for a transfer validator: two pieces may trade iff they share a cluster. Matches
 * `piece` by reference; returns `[piece]` if it isn't part of `pieces`.
 */
export function clusterContaining(
  piece: LinkPiece,
  pieces: readonly LinkPiece[],
  opts: LinkOptions = {},
): LinkPiece[] {
  return cluster(pieces, opts).find((g) => g.includes(piece)) ?? [piece];
}

/**
 * The trade-link predicate for `canLink`, built from the contracts the viewer's nation is party to
 * (RLS shows a nation exactly those). A cross-nation link needs an ACTIVE contract with a
 * `trade_link` grant between the two — the same thing `has_active_trade_link` checks on the server.
 */
export function tradeLinkFrom(
  contracts: readonly { id: number; status: string }[],
  clauses: readonly { contract_id: number; family: string; kind: string; from_nation: string | null; to_nation: string | null }[],
): (nationA: string, nationB: string) => boolean {
  const active = new Set(contracts.filter((c) => c.status === 'active').map((c) => c.id));
  const pairs = new Set<string>();
  for (const cl of clauses) {
    if (!active.has(cl.contract_id) || cl.family !== 'grant' || cl.kind !== 'trade_link') continue;
    if (!cl.from_nation || !cl.to_nation) continue;
    pairs.add(`${cl.from_nation}|${cl.to_nation}`);
    pairs.add(`${cl.to_nation}|${cl.from_nation}`);
  }
  return (a, b) => pairs.has(`${a}|${b}`);
}

/**
 * Whether a piece has a neighbour it could start a link with right now — so the card offers "Link
 * to a neighbour" only when the picking that follows can succeed (founder, 2026-12-17: "I only
 * want the link option to show up if there is a piece next to it that it can create a valid link
 * to"). A neighbour already in a full link (`MAX_LINK_MEMBERS`) cannot take another piece.
 */
export function hasLinkPartner(
  piece: LinkPiece,
  others: readonly LinkPiece[],
  opts: LinkOptions & { linkSize?: (p: LinkPiece) => number } = {},
): boolean {
  return others.some(
    (o) =>
      !(o.id === piece.id && o.category === piece.category) &&
      canLink(piece, o, opts) &&
      !linkAtCapacity(opts.linkSize?.(o) ?? 0),
  );
}
