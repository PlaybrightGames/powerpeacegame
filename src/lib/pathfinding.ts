/**
 * pathfinding.ts — single-planet routing over a baked `mapData` planet.
 *
 * Dijkstra over the hex grid of ONE planet: `stepCost` (`./cost.ts`) is the edge weight and
 * the unit's `movementBudget` is the optional cap. Because every step cost is non-negative
 * (distance + surcharge + climb/descent are all ≥ 0), Dijkstra is exact here.
 *
 * Powers both flows the founder wants:
 *   - **suggested route** — `findPath` returns the minimum-cost route, and
 *   - **player-chosen path validation** — `pathCost` sums a hand-picked route (and rejects an
 *     impassable/off-map one), so the UI can price and validate what a player drew.
 * `reachable` gives the move-range set (all cells within a budget) for highlighting.
 *
 * Domain sets which layer a step is priced against: surface/sea units follow the tile's ground
 * `layer` (so hills cost), while an air unit flies at a constant altitude and ignores ground
 * terrain/elevation (level single-planet flight → distance only). Pure: no three.js, no React.
 */
import { axialNeighbors, type Axial } from './hex';
import { canEnter, stepCost } from './cost';
import { edgeCrossesWater } from './waterEdges';
import { bridgeStep, onBridgeDeck, type BridgeIndex } from './bridges';
import { isFlying, type Domain } from './terrain';
import type { MapTile, PlanetMap } from './mapData';
import type { MovementTuning } from './tuning';

/**
 * True when the step out of `tile` in direction `dir` crosses water the grid is too coarse to
 * record, for a piece that cannot travel on water.
 *
 * Only `surface` is ever stopped by it. `air` flies over anything, and `sea` is irrelevant here:
 * such an edge joins two LAND cells, which a sea piece cannot enter from either end.
 */
function crossesWater(
  tile: MapTile,
  dir: number,
  domain: Domain,
  tuning: MovementTuning,
): boolean {
  if (canEnter(domain, 'ocean', tuning)) return false;
  return edgeCrossesWater(tile.waterEdges, dir);
}

export interface PathOptions {
  /** Air units only: the constant altitude layer they fly at (default 0). Ignored otherwise. */
  flightLayer?: number;
  /** Optional cap — no path/step is explored beyond this total cost (e.g. `movementBudget`). */
  maxCost?: number;
  /**
   * Extra cost charged for ENTERING a cell, on top of the terrain's own.
   *
   * Exists so a caller can ask for a route that avoids somewhere without lying about the map:
   * `routeOptions.ts` charges a toll on the cells an earlier route used, and the next search
   * prefers to go around them. Costs returned while a penalty is in force therefore include it —
   * re-measure a route with {@link pathCost} to get what it really costs to walk.
   */
  cellPenalty?: (q: number, r: number) => number;
  /**
   * Cells that cannot be entered at all, whatever the terrain says.
   *
   * Terrain answers "can this ground be crossed"; this answers "is something already standing in
   * the way". A convoy drives around a warehouse, not through it — but it passes other vehicles
   * freely, so what belongs here is STRUCTURES, never units. The caller decides that, because what
   * blocks depends on what is moving.
   *
   * The START is never tested: a unit already standing somewhere is not blocked from being there.
   * The GOAL is, so a caller wanting to arrive AT a structure must exclude that one cell itself.
   */
  blocked?: (q: number, r: number) => boolean;
  /**
   * The bridges on this planet (`./bridges.ts`). A DRIVING piece may then cross a complete bridge —
   * on and off at its ends only, a flat step per cell whatever lies under it — and is kept off any
   * section from the side. Boats and flyers ignore bridges. Omitted: no bridges.
   */
  bridges?: BridgeIndex;
}

/** A found route: the cells start→goal inclusive, plus its total travel-point cost. */
export interface PathResult {
  cells: Axial[];
  cost: number;
}

/** A cell reachable within a budget, with the cheapest cost to get there. */
export interface ReachableCell {
  q: number;
  r: number;
  cost: number;
}

const key = (q: number, r: number): string => `${q},${r}`;

/** The layer a step is priced against for `domain`: ground layer, or a flyer's altitude. */
function costLayer(tile: MapTile, domain: Domain, flightLayer: number): number {
  return domain === 'air' ? flightLayer : tile.layer;
}

// ── A tiny binary min-heap (keyed strings by numeric priority) ────────────────────────────
class MinHeap {
  private heap: { item: string; priority: number }[] = [];

  get size(): number {
    return this.heap.length;
  }

  push(item: string, priority: number): void {
    const h = this.heap;
    h.push({ item, priority });
    let i = h.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (h[parent].priority <= h[i].priority) break;
      [h[parent], h[i]] = [h[i], h[parent]];
      i = parent;
    }
  }

  pop(): { item: string; priority: number } | undefined {
    const h = this.heap;
    if (h.length === 0) return undefined;
    const top = h[0];
    const last = h.pop()!;
    if (h.length > 0) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = 2 * i + 2;
        let smallest = i;
        if (l < h.length && h[l].priority < h[smallest].priority) smallest = l;
        if (r < h.length && h[r].priority < h[smallest].priority) smallest = r;
        if (smallest === i) break;
        [h[smallest], h[i]] = [h[i], h[smallest]];
        i = smallest;
      }
    }
    return top;
  }
}

/**
 * Cost of moving one step from tile `a` to adjacent tile `b` for `domain`, or `Infinity` if
 * `b` is impassable for the domain. Wraps `stepCost` with the domain's layer choice.
 */
function edgeCost(
  a: MapTile,
  b: MapTile,
  domain: Domain,
  tuning: MovementTuning,
  flightLayer: number,
): number {
  // Nuclear wasteland: only a flyer passes over it (founder, 2026-12-25).
  if (b.wasteland && !isFlying(domain)) return Infinity;
  return stepCost(
    costLayer(a, domain, flightLayer),
    costLayer(b, domain, flightLayer),
    b.type,
    domain,
    tuning,
  );
}

/**
 * The weight of one step for a DRIVING piece where a bridge has a say (`bridgeStep`): a flat step
 * along a complete bridge, `Infinity` onto or off one from the side, or `null` to let the terrain
 * decide as usual.
 */
function bridgeWeight(
  bridges: BridgeIndex | undefined,
  from: Axial,
  to: Axial,
  domain: Domain,
  tuning: MovementTuning,
): number | null {
  if (!bridges || domain !== 'surface') return null;
  const verdict = bridgeStep(bridges, from, to);
  if (verdict === 'free') return tuning.hexStepCost;
  if (verdict === 'blocked') return Infinity;
  return null;
}

/** May a piece of `domain` stand on `(q, r)` to set off — its terrain, or a complete bridge's deck. */
function canStand(
  map: PlanetMap,
  q: number,
  r: number,
  domain: Domain,
  tuning: MovementTuning,
  bridges: BridgeIndex | undefined,
): boolean {
  const tile = map.tileAt(q, r);
  if (!tile) return false;
  if (tile.wasteland && !isFlying(domain)) return false;
  if (canEnter(domain, tile.type, tuning)) return true;
  return domain === 'surface' && bridges !== undefined && onBridgeDeck(bridges, q, r);
}

/**
 * Minimum-cost route from `from` to `goal` on one planet for a unit of `domain`, or `null` if
 * the goal is unreachable (off-map, walled off, or — with `maxCost` — beyond budget).
 *
 * The start cell must exist and be enterable by the domain. Entering the start costs nothing;
 * each subsequent step adds its `edgeCost`.
 */
export function findPath(
  map: PlanetMap,
  from: Axial,
  goal: Axial,
  domain: Domain,
  tuning: MovementTuning,
  options: PathOptions = {},
): PathResult | null {
  const flightLayer = options.flightLayer ?? 0;
  const maxCost = options.maxCost ?? Infinity;
  const penalty = options.cellPenalty;
  const blocked = options.blocked;
  const bridges = options.bridges;

  const startTile = map.tileAt(from.q, from.r);
  const goalTile = map.tileAt(goal.q, goal.r);
  if (!startTile || !goalTile) return null;
  if (!canStand(map, from.q, from.r, domain, tuning, bridges)) return null;

  const startKey = key(from.q, from.r);
  const goalKey = key(goal.q, goal.r);

  const dist = new Map<string, number>([[startKey, 0]]);
  const prev = new Map<string, string | null>([[startKey, null]]);
  const nodeOf = new Map<string, Axial>([[startKey, { q: from.q, r: from.r }]]);

  const heap = new MinHeap();
  heap.push(startKey, 0);

  while (heap.size > 0) {
    const { item: uKey, priority: d } = heap.pop()!;
    if (d > (dist.get(uKey) ?? Infinity)) continue; // stale entry
    if (uKey === goalKey) break; // reached the goal at its final distance

    const u = nodeOf.get(uKey)!;
    const uTile = map.tileAt(u.q, u.r)!;

    for (const [dir, nb] of axialNeighbors(u).entries()) {
      const nbTile = map.tileAt(nb.q, nb.r);
      if (!nbTile) continue; // off the baked extent
      if (blocked && blocked(nb.q, nb.r)) continue; // something is standing there
      // A bridge decides any step that touches one; otherwise water too thin for the grid still
      // separates the land it runs between.
      const onBridge = bridgeWeight(bridges, u, nb, domain, tuning);
      if (onBridge === null && crossesWater(uTile, dir, domain, tuning)) continue;
      const w = onBridge ?? edgeCost(uTile, nbTile, domain, tuning, flightLayer);
      if (!Number.isFinite(w)) continue; // impassable
      // A toll makes a cell unattractive, never impassable: an alternative route search must not
      // be able to cut the map in two and report "no route" for somewhere plainly walkable.
      const nd = d + w + (penalty ? penalty(nb.q, nb.r) : 0);
      if (nd > maxCost) continue; // beyond budget

      const nbKey = key(nb.q, nb.r);
      if (nd < (dist.get(nbKey) ?? Infinity)) {
        dist.set(nbKey, nd);
        prev.set(nbKey, uKey);
        nodeOf.set(nbKey, { q: nb.q, r: nb.r });
        heap.push(nbKey, nd);
      }
    }
  }

  if (!dist.has(goalKey)) return null;

  const cells: Axial[] = [];
  let cur: string | null = goalKey;
  while (cur !== null) {
    cells.push(nodeOf.get(cur)!);
    cur = prev.get(cur) ?? null;
  }
  cells.reverse();
  return { cells, cost: dist.get(goalKey)! };
}

/**
 * Every cell reachable from `from` within `budget` for a unit of `domain`, each with the
 * cheapest cost to get there (the start is included at cost 0). The move-range set a UI would
 * highlight. `budget` is the unit's `movementBudget`.
 */
export function reachable(
  map: PlanetMap,
  from: Axial,
  domain: Domain,
  tuning: MovementTuning,
  budget: number,
  options: Pick<PathOptions, 'flightLayer' | 'bridges'> = {},
): ReachableCell[] {
  const flightLayer = options.flightLayer ?? 0;
  const bridges = options.bridges;

  const startTile = map.tileAt(from.q, from.r);
  if (!startTile || !canStand(map, from.q, from.r, domain, tuning, bridges)) return [];

  const startKey = key(from.q, from.r);
  const dist = new Map<string, number>([[startKey, 0]]);
  const nodeOf = new Map<string, Axial>([[startKey, { q: from.q, r: from.r }]]);
  const heap = new MinHeap();
  heap.push(startKey, 0);

  while (heap.size > 0) {
    const { item: uKey, priority: d } = heap.pop()!;
    if (d > (dist.get(uKey) ?? Infinity)) continue;

    const u = nodeOf.get(uKey)!;
    const uTile = map.tileAt(u.q, u.r)!;

    for (const nb of axialNeighbors(u)) {
      const nbTile = map.tileAt(nb.q, nb.r);
      if (!nbTile) continue;
      const w = bridgeWeight(bridges, u, nb, domain, tuning) ?? edgeCost(uTile, nbTile, domain, tuning, flightLayer);
      if (!Number.isFinite(w)) continue;
      const nd = d + w;
      if (nd > budget) continue;

      const nbKey = key(nb.q, nb.r);
      if (nd < (dist.get(nbKey) ?? Infinity)) {
        dist.set(nbKey, nd);
        nodeOf.set(nbKey, { q: nb.q, r: nb.r });
        heap.push(nbKey, nd);
      }
    }
  }

  return [...dist.entries()].map(([k, cost]) => {
    const cell = nodeOf.get(k)!;
    return { q: cell.q, r: cell.r, cost };
  });
}

/**
 * Cumulative travel-point cost to reach each cell of a player-chosen route: `cumulative[i]` is
 * the cost from the start to `cells[i]` (so `cumulative[0] === 0` and the last entry is the
 * total). Returns `null` if the route is invalid — empty, an off-map cell, non-adjacent
 * consecutive cells, or an impassable step for the domain.
 *
 * This is the basis for both pricing (`pathCost`) and interval scheduling
 * ({@link cellIndexAtInterval}), so a unit's position over time stays consistent with its price.
 */
export function pathCumulativeCosts(
  map: PlanetMap,
  cells: readonly Axial[],
  domain: Domain,
  tuning: MovementTuning,
  options: Pick<PathOptions, 'flightLayer' | 'bridges'> = {},
): number[] | null {
  const flightLayer = options.flightLayer ?? 0;
  if (cells.length === 0) return null;

  if (!canStand(map, cells[0].q, cells[0].r, domain, tuning, options.bridges)) return null;

  const cumulative = [0];
  for (let i = 1; i < cells.length; i++) {
    const a = map.tileAt(cells[i - 1].q, cells[i - 1].r);
    const b = map.tileAt(cells[i].q, cells[i].r);
    if (!a || !b) return null;
    if (!areAdjacent(cells[i - 1], cells[i])) return null;
    const w = bridgeWeight(options.bridges, cells[i - 1], cells[i], domain, tuning) ?? edgeCost(a, b, domain, tuning, flightLayer);
    if (!Number.isFinite(w)) return null;
    cumulative.push(cumulative[i - 1] + w);
  }
  return cumulative;
}

/**
 * Total cost of a player-chosen route, or `null` if invalid (see {@link pathCumulativeCosts}).
 * Use this to price and validate a path the player drew by hand.
 */
export function pathCost(
  map: PlanetMap,
  cells: readonly Axial[],
  domain: Domain,
  tuning: MovementTuning,
  options: Pick<PathOptions, 'flightLayer' | 'bridges'> = {},
): number | null {
  const cumulative = pathCumulativeCosts(map, cells, domain, tuning, options);
  return cumulative === null ? null : cumulative[cumulative.length - 1];
}

// Traversal over time (continuous, pro-rated) lives in `./travel.ts` — it consumes the
// `cumulative` costs produced here. Position/ETA are continuous, not stepped per interval.

/** True when two axial cells are hex neighbours (distance 1). */
function areAdjacent(a: Axial, b: Axial): boolean {
  return axialNeighbors(a).some((n) => n.q === b.q && n.r === b.r);
}
