/**
 * notificationScope.ts — which notifications a nation's notification panel (and its unread badge)
 * lists.
 *
 * Founder, 2026-12-17: an admin viewing nation B saw "Resource Shortage: A" — the HOST's copy of
 * A's shortage (`is_admin`, no receiving nation) — listed as if it were B's. The nation panel now
 * shows exactly what a player of that nation sees: notifications addressed to it, unresolved. Host
 * notices live in the admin panel (`AdminPanel` reads `is_admin` rows itself). An admin switches
 * nation to see another nation's, the same as for the board.
 *
 * The database still lets an admin READ every row (`notifications` RLS: receiver or admin), which
 * the admin panel needs; this decides what the nation panel shows. Pure.
 */
export interface ScopedNotification {
  receiving_nation: string | null;
  is_resolved?: boolean | null;
}

/** True for a notification the nation panel of `nationId` lists. */
export function inNationPanel(n: ScopedNotification, nationId: string | null | undefined): boolean {
  if (n.is_resolved) return false;
  return !!nationId && n.receiving_nation === nationId;
}
