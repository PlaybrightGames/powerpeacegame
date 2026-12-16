/**
 * travel.ts — CONTINUOUS, pro-rated position along a route over wall-clock time.
 *
 * Movement is smooth, not stepped at interval ticks (founder): a unit advances at its `speed`
 * continuously, so its position is a continuous function of elapsed time and it renders as fluid
 * motion. Progress is **pro-rated by wall-clock** — start a leg near the end of an interval and you
 * get only the time you have actually spent, no free full-interval jump:
 *
 *     progress(elapsed) = speed × (elapsed / interval)      // in cost-points
 *
 * Progress is measured in COST, so a unit visibly **slows on expensive segments**: a hex costing 2
 * takes twice as long to cross as a flat hex costing 1 — climbing looks slow. The renderer turns a
 * {@link PathLocation} into a world position by interpolating between the two cells' world points.
 *
 * Units: `speed` is movement-points per interval — DB-owned (`unit_types.speed`), ~15 a sensible
 * average; `intervalMs` is the interval length (8 min = 480_000). On flat ground 1 point = 1 hex,
 * so 15/interval ≈ 15 hexes/interval; real-world pace then follows from hex size.
 *
 * NOT the rule for which cell a moving unit is ON. That is the step NEAREST to where it is drawn
 * (ties to the lower step), never the last one fully reached: `drawnCell` / `journeyDrawnAt` in
 * src/board/journey.ts, which the server's `journey_drawn_at` mirrors exactly — a piece is hit
 * "where it's drawn at that moment" (founder, 2026-12-15). Only {@link locateOnPath} is used by
 * them, to find the segment a unit is drawn on.
 *
 * Pure: takes elapsed ms + config; no `Date.now()`, no three.js, no React.
 */

function assertPositive(name: string, value: number): void {
  if (!(value > 0)) throw new Error(`travel: ${name} must be > 0, got ${value}`);
}

/**
 * Continuous cost-progress along a route after `elapsedMs`, at `speed` points/interval and an
 * `intervalMs`-long interval. Clamped at 0 for non-positive elapsed (a leg accrues nothing before
 * departure — no idle time-banking).
 */
export function progressAt(elapsedMs: number, speed: number, intervalMs: number): number {
  assertPositive('speed', speed);
  assertPositive('intervalMs', intervalMs);
  return elapsedMs <= 0 ? 0 : speed * (elapsedMs / intervalMs);
}

/**
 * Wall-clock time (ms) to traverse a route costing `totalCost` at `speed` points/interval. A
 * zero-cost route takes 0. Continuous (not rounded to whole intervals).
 */
export function travelDurationMs(totalCost: number, speed: number, intervalMs: number): number {
  assertPositive('speed', speed);
  assertPositive('intervalMs', intervalMs);
  return totalCost <= 0 ? 0 : (totalCost / speed) * intervalMs;
}

/**
 * A continuous position along a route: the unit is `fraction` of the way from cell `index` to cell
 * `index + 1` (by cost). `fraction` is 0 exactly at a cell; `arrived` is true once progress has
 * reached the destination (then `index` is the last cell and `fraction` is 0).
 */
export interface PathLocation {
  /** The last cell fully reached — the segment's start, and the cell for discrete game rules. */
  index: number;
  /** 0..1 progress from `index` toward `index + 1`, by cost. 0 at a cell / on arrival. */
  fraction: number;
  /** True once the unit has reached the end of the route. */
  arrived: boolean;
}

/**
 * Locate a unit along a route's `cumulative` costs ({@link pathCumulativeCosts}) at a continuous
 * `progressCost`. Progress ≤ 0 pins to the start; ≥ total pins to the destination (`arrived`).
 */
export function locateOnPath(
  cumulative: readonly number[],
  progressCost: number,
): PathLocation {
  const last = cumulative.length - 1;
  if (last < 0) throw new Error('travel: route has no cells');
  if (last === 0) return { index: 0, fraction: 0, arrived: true };
  if (progressCost <= 0) return { index: 0, fraction: 0, arrived: false };

  const total = cumulative[last];
  if (progressCost >= total) return { index: last, fraction: 0, arrived: true };

  // Find the segment i where cumulative[i] <= progressCost < cumulative[i + 1].
  let i = 0;
  while (i < last && cumulative[i + 1] <= progressCost) i += 1;
  const segCost = cumulative[i + 1] - cumulative[i];
  const fraction = segCost > 0 ? (progressCost - cumulative[i]) / segCost : 0;
  return { index: i, fraction, arrived: false };
}

/**
 * Convenience: where a unit is on its route after `elapsedMs`, combining {@link progressAt} and
 * {@link locateOnPath}. This is the one call a renderer makes each frame; `.index` is the discrete
 * cell for game rules, `.fraction` drives the smooth interpolation to the next cell.
 */
export function locateAtTime(
  cumulative: readonly number[],
  elapsedMs: number,
  speed: number,
  intervalMs: number,
): PathLocation {
  return locateOnPath(cumulative, progressAt(elapsedMs, speed, intervalMs));
}
