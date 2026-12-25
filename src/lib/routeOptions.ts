/**
 * routeOptions.ts — several genuinely different routes between two cells, cheapest first.
 *
 * `findPath` answers "what is the best way?"; a player sending a shipment wants to be OFFERED a
 * few and pick. Those are different questions: the second-best route by cost is usually the best
 * one with one cell nudged sideways, which is no choice at all. What makes an option worth showing
 * is that it goes somewhere else — around the other side of the mountain, along the coast instead
 * of over the ridge.
 *
 * So this searches for DIVERSE routes, not the k cheapest:
 *
 *   1. take the best route;
 *   2. charge a toll on every cell already used and search again — the toll bends the search away
 *      from the corridor it has already offered, without making anything impassable;
 *   3. keep a candidate only if it is different enough from every route already found;
 *   4. repeat, raising the toll when a candidate comes back too similar, until there are enough
 *      routes or the map has no more to give.
 *
 * Costs reported are the TRUE cost of walking each route (`pathCost`), never the tolled cost the
 * search used — otherwise the list would be ranked by an accounting fiction and the cheapest route
 * would not be first.
 *
 * Pure: no three.js, no React, no I/O. Same inputs, same routes, every time — which matters
 * because the route a player picks is stored and re-drawn later, and it has to be the one they saw.
 */
import { findPath, pathCost, type PathOptions, type PathResult } from './pathfinding';
import type { PlanetMap } from './mapData';
import type { Axial } from './hex';
import type { Domain } from './terrain';
import type { MovementTuning } from './tuning';

export interface RouteOptionsConfig {
  /** How many routes to offer at most. Default 3. */
  count?: number;
  /**
   * Toll charged per already-used cell on the first retry, in travel points. Doubles each time a
   * candidate comes back too similar. Default 2 — around two flat steps, enough to be worth a
   * detour of a couple of cells but not enough to send a convoy around the world.
   */
  penalty?: number;
  /**
   * How much of a candidate's interior may overlap an earlier route before it counts as the same
   * route wearing a hat. Default 0.6 — at 60% shared cells two routes read as one on the board.
   */
  maxOverlap?: number;
  /** Passed through to `findPath` (`flightLayer`, `maxCost`, `blocked`, `bridges`). */
  path?: Pick<PathOptions, 'flightLayer' | 'maxCost' | 'blocked' | 'bridges'>;
}

const key = (c: Axial): string => `${c.q},${c.r}`;

/** A route's cells minus its endpoints — the part a player is actually choosing between. */
function interior(cells: readonly Axial[]): Axial[] {
  return cells.length <= 2 ? [] : cells.slice(1, -1);
}

/** Share of `cells`' interior that already appears in `used`. 0 when there is no interior. */
export function overlapFraction(cells: readonly Axial[], used: ReadonlySet<string>): number {
  const inner = interior(cells);
  if (inner.length === 0) return 0;
  let shared = 0;
  for (const c of inner) if (used.has(key(c))) shared += 1;
  return shared / inner.length;
}

/**
 * Up to `count` diverse routes from `from` to `goal`, cheapest first. Empty when there is no route
 * at all; a single entry when the map genuinely offers only one way through (a bridge, an isthmus)
 * — which is a real answer, not a failure.
 */
export function routeOptions(
  map: PlanetMap,
  from: Axial,
  goal: Axial,
  domain: Domain,
  tuning: MovementTuning,
  config: RouteOptionsConfig = {},
): PathResult[] {
  const count = Math.max(1, Math.floor(config.count ?? 3));
  const basePenalty = config.penalty ?? 2;
  const maxOverlap = config.maxOverlap ?? 0.6;
  const pathOpts = config.path ?? {};

  const best = findPath(map, from, goal, domain, tuning, pathOpts);
  if (!best) return [];

  const routes: PathResult[] = [{ cells: best.cells, cost: best.cost }];
  if (count === 1) return routes;

  const used = new Set(interior(best.cells).map(key));
  const seen = new Set([best.cells.map(key).join('>')]);

  // Two escalations per extra route: a candidate that comes back too similar means the toll was
  // too cheap to matter, so raise it and ask again rather than giving up on a route that exists.
  let toll = basePenalty;
  for (let attempt = 0; routes.length < count && attempt < count * 4; attempt += 1) {
    const candidate = findPath(map, from, goal, domain, tuning, {
      ...pathOpts,
      cellPenalty: (q, r) => (used.has(`${q},${r}`) ? toll : 0),
    });
    if (!candidate) break; // nothing else reaches the goal at all

    const signature = candidate.cells.map(key).join('>');
    if (seen.has(signature) || overlapFraction(candidate.cells, used) > maxOverlap) {
      toll *= 2;
      continue;
    }

    // The search ran under a toll, so its `cost` is fiction. Price the route as walked.
    // Priced as a plain walk: `pathCost` takes only `flightLayer` and `bridges`, so the toll AND the blocking
    // predicate are both out of the number, which is what makes the ranking honest.
    const trueCost = pathCost(map, candidate.cells, domain, tuning, pathOpts);
    if (trueCost === null) break; // not reachable as a plain walk — should not happen, so stop
    routes.push({ cells: candidate.cells, cost: trueCost });
    seen.add(signature);
    for (const c of interior(candidate.cells)) used.add(key(c));
    toll = basePenalty;
  }

  return routes.sort((a, b) => a.cost - b.cost).slice(0, count);
}
