/**
 * Spread every player's live refreshes across a few seconds instead of firing them together.
 *
 * Why (live game, 2026-12-27): an interval tick changes `game_state`, and every signed-in browser
 * refreshes on that change — 25 players × ~23 reads each landed on the server inside one fraction
 * of a second, plus a board refresh each. On the free tier that burst queued up, live connections
 * dropped, every reconnect fired another full refresh at the same moment, and the project stopped
 * answering altogether.
 *
 * So each browser picks ONE fixed extra delay when it signs in, between 0 and `REFETCH_SPREAD_MS`,
 * and waits that much longer before every refresh a realtime message triggers. Fixed per browser,
 * not re-rolled per refresh, so the players stay evenly spread tick after tick. A player's OWN
 * actions don't wait — they call `refresh()` directly, which bypasses this.
 */
export const REFETCH_SPREAD_MS = 4000;

/**
 * The settle window plus this browser's share of the spread. `rand` is `Math.random()` in the app
 * and fixed in tests; it is clamped to [0, 1) so a bad value can't push a refresh out further.
 */
export function spreadRefetchDelay(windowMs: number, rand: number = Math.random()): number {
  const r = Number.isFinite(rand) ? Math.min(Math.max(rand, 0), 0.999999) : 0;
  return windowMs + Math.floor(r * REFETCH_SPREAD_MS);
}
