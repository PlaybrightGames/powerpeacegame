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
 *   - Facility → links to same-nation settlements, factories, and facilities of the SAME type OR that
 *                share a resource (its {output, input} tokens intersect).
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

/** Do two facilities share at least one resource token? */
function resourcesIntersect(a?: readonly string[], b?: readonly string[]): boolean {
  if (!a || !b || a.length === 0 || b.length === 0) return false;
  const set = new Set(a);
  return b.some((t) => set.has(t));
}

const isFactory = (p: LinkPiece): boolean => p.category === 'facility' && p.isFactory === true;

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

  // Two settlements never link.
  if (a.category === 'settlement' && b.category === 'settlement') return false;

  // A factory is a hub: it links to any facility, settlement, or other factory.
  if (isFactory(a) || isFactory(b)) return true;

  // Neither is a factory. A facility always links to a settlement.
  if (a.category === 'settlement' || b.category === 'settlement') return true;

  // Both are regular facilities: link if same type, or their resource sets intersect.
  return a.typeName === b.typeName || resourcesIntersect(a.resources, b.resources);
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
