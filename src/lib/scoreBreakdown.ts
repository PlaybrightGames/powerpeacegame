/**
 * scoreBreakdown.ts — turn `get_nation_score_breakdown()`'s rows into the lookup the dashboard uses.
 *
 * The RPC answers one row per event type with that type's running total. The UI wants a plain
 * object keyed by event type, plus `grand_total` — the number shown as the nation's score, and the
 * one that must agree with the leaderboard's `nation_scores.total_points` for the same nation.
 *
 * Extracted from `GameContext.fetchData` because the feed slice computes the same thing: a feed
 * insert changes the score, so both the full refetch and the narrow feed refetch end here. Two
 * copies of a scoring calculation is exactly the kind of thing that drifts.
 *
 * `total_points` arrives as a string when PostgREST serialises a bigint, so it is coerced rather
 * than trusted — `Number(x) || 0` also turns a null or an unparseable value into 0 instead of
 * poisoning the grand total with NaN, which would render as "NaN Points" on screen.
 */
export interface ScoreBreakdownRow {
  event_type: string;
  total_points: number | string;
}

export function scoreBreakdownFrom(rows: ScoreBreakdownRow[] | null | undefined): Record<string, number> {
  const breakdown: Record<string, number> = {};
  let grandTotal = 0;

  for (const row of rows ?? []) {
    const points = Number(row.total_points) || 0;
    breakdown[row.event_type] = points;
    grandTotal += points;
  }

  breakdown.grand_total = grandTotal;
  return breakdown;
}
