/**
 * applyFetch.ts — put a Supabase read into state, or keep what is already on screen.
 *
 * WHY THIS EXISTS. Every read in `GameContext.fetchData` used to land as `setUnits(u.data || [])`.
 * A PostgREST read that fails returns `{ data: null, error }`, so `|| []` turned any transient
 * failure — a dropped connection, a 500, a statement timeout — into an EMPTY NATION on screen:
 * no units, no facilities, no settlements, an empty feed. The player sees their game wiped and has
 * no way to tell that from really having lost everything. The next successful refetch puts it back,
 * which makes it flicker rather than fail, and that is worse: it looks like a game bug, not a
 * network one.
 *
 * Keeping the previous value is strictly better. Stale data that is one interval old is honest and
 * usually still correct; blank data is never correct. Two reads in the provider already did this by
 * hand (`board_pieces` and `world_shipments`, which have their own fallbacks); this generalises it
 * so the other twenty cannot drift back.
 *
 * NULL IS NOT AN ERROR. `.maybeSingle()` legitimately answers `{ data: null, error: null }` when
 * there is no row — an unassigned nation, a game with no state row yet. That must be APPLIED, not
 * treated as a failure, or the provider would cling to a stale nation forever. So the decision is
 * made on `error`, never on `data`.
 */

/** The shape every PostgREST read and RPC resolves to. */
export interface ReadResult<T> {
  data: T | null;
  error: { message?: string } | null;
}

/**
 * Apply `result` through `set`, or warn and leave state untouched.
 *
 * @param label   Table or query name, for the warning — this is the only clue in the console that
 *                a screen is showing older data than it looks like it is.
 * @param result  What the read resolved to. A missing result counts as a failure: a query that was
 *                never issued must not blank the screen either.
 * @param fallback Used when the read succeeded but returned nothing — `[]` for a list, `null` for
 *                a `.maybeSingle()`.
 * @param set     The state setter.
 * @param warn    Injectable so a test can assert the warning without spying on the console.
 * @returns true if state was written, false if the previous value was kept.
 */
export function applyOrKeep<T>(
  label: string,
  result: ReadResult<T> | null | undefined,
  fallback: T,
  set: (value: T) => void,
  warn: (message: string, detail?: unknown) => void = console.warn,
): boolean {
  if (!result || result.error) {
    warn(
      `[GameContext] "${label}" read failed; keeping previous data.`,
      result?.error?.message ?? result?.error ?? 'no result',
    );
    return false;
  }
  set(result.data ?? fallback);
  return true;
}
