/**
 * buildTime.ts — how long a factory takes to build a piece, and how that reads.
 *
 * Founder, 2026-12-24: "every raise in factory tier level should cut the build time in half. When
 * its cut to less than 1 interval, it should show 1/2 interval build time, or 1/4 interval, or
 * whatever the correct number is." The halving counts tiers ABOVE the piece's required tier, and a
 * build under one interval really finishes that early: an order is ready at a GAME time (the
 * interval counter with its fraction, `gameTime()`), which the server's 5-second heartbeat honours.
 *
 * Mirrors `public.effective_build_time()` in the database (migration 20261225043318) — the server
 * decides; this only shows the same number.
 *
 * Pure: no React, no I/O.
 */

/** The listed build time halved for every tier the factory is above the piece's required tier. */
export function effectiveBuildTime(
  buildTime: number | null | undefined,
  factoryTier: number | null | undefined,
  requiredTier: number | null | undefined,
): number {
  const steps = Math.max((factoryTier ?? 0) - (requiredTier ?? 0), 0);
  return (buildTime ?? 0) / 2 ** steps;
}

/** The largest denominator a fraction is written with. Build times are halvings, so 2^n. */
const MAX_DENOMINATOR = 64;

/**
 * A number of intervals as a player reads it: "2 intervals", "1 interval", "1/2 interval",
 * "1 1/2 intervals". A fraction is written exactly when its denominator is a power of two up to
 * 64 (everything a halving can make); anything else is rounded to the nearest 1/64.
 */
export function formatIntervals(intervals: number): string {
  const x = Number.isFinite(intervals) ? Math.max(intervals, 0) : 0;
  let units = Math.round(x * MAX_DENOMINATOR);
  const whole = Math.floor(units / MAX_DENOMINATOR);
  units -= whole * MAX_DENOMINATOR;
  let denominator = MAX_DENOMINATOR;
  while (units > 0 && units % 2 === 0) {
    units /= 2;
    denominator /= 2;
  }
  if (units === 0) return `${whole} ${whole === 1 ? 'interval' : 'intervals'}`;
  const fraction = `${units}/${denominator}`;
  // Under one interval it is "1/2 interval" (the founder's wording); past one, plural.
  return whole === 0 ? `${fraction} interval` : `${whole} ${fraction} intervals`;
}

/** The clock fields of a factory order (`factory_orders`). */
export interface OrderClock {
  /** The whole build at the factory that took it, in intervals. */
  build_intervals: number | null;
  /** Game time it is ready at; null while its factory is switched off. */
  ready_at: number | null;
  /** Intervals still needed while its factory is switched off; null while building. */
  stalled_remaining: number | null;
}

/** Is the order waiting on a switched-off factory? */
export function isStalled(order: OrderClock): boolean {
  return order.ready_at == null;
}

/** Intervals of building left at game time `now` (never below 0). */
export function orderRemaining(order: OrderClock, now: number): number {
  const left = order.ready_at != null ? order.ready_at - now : (order.stalled_remaining ?? 0);
  return Math.max(left, 0);
}

/** How far through the build the order is, 0…1; 1 for an instant build. */
export function orderProgress(order: OrderClock, now: number): number {
  const total = order.build_intervals ?? 0;
  if (!(total > 0)) return 1;
  return Math.min(Math.max(1 - orderRemaining(order, now) / total, 0), 1);
}

/** "1/2 interval left", "finishing", "2 intervals left — factory off". */
export function orderTimeLabel(order: OrderClock, now: number): string {
  const left = remainingLabel(orderRemaining(order, now));
  if (isStalled(order)) return `${left === 'finishing' ? 'nothing' : left} left — factory off`;
  return left === 'finishing' ? left : `${left} left`;
}

/**
 * Time left, for a list: rounded UP to the nearest quarter of an interval, so it never promises
 * sooner than the server will deliver. Under a quarter reads "under 1/4 interval"; at zero the
 * piece is "finishing" — the next 5-second heartbeat delivers it.
 */
export function remainingLabel(remaining: number): string {
  if (!(remaining > 0)) return 'finishing';
  if (remaining < 0.25) return 'under 1/4 interval';
  return formatIntervals(Math.ceil(remaining * 4 - 1e-9) / 4);
}
