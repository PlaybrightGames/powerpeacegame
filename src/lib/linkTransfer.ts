/**
 * linkTransfer.ts — moving resources along a link, with no shipment and no travel time.
 *
 * This is the point of linking. A link that only draws a line is decoration; the founder's
 * requirement was "no shipment is needed to exchange resources between them".
 *
 * The server function is `link_transfer(from, to, resource, amount)`, which checks that the caller
 * owns the FROM piece and hands off to `link_transfer_apply` — where the real gate is `same_link`.
 * Everything here is advisory: it keeps the form from offering moves the server would refuse.
 */
import { resourceColumn, type Stock } from './inventory';

/**
 * Which resource columns a row actually has.
 *
 * Used to learn what a KIND of piece can store, from any row of that kind. A facility row has 25
 * resource columns and a settlement row 15 — settlements hold no ores — and asking a row keeps that
 * difference in the database instead of two hard-coded lists here that rot the next time a resource
 * is added.
 */
export function resourceColumnsOf(
  row: Readonly<Record<string, unknown>> | null | undefined,
  names: readonly string[],
): Set<string> {
  const out = new Set<string>();
  if (!row) return out;
  for (const name of names) {
    if (resourceColumn(name) in row) out.add(name);
  }
  return out;
}

/**
 * What can actually travel from one piece to another.
 *
 * Two constraints: the SOURCE must hold some of it, and the TARGET must have somewhere to put it.
 * `held` covers the first. `targetHolds` covers the second — pass null when the target's columns are
 * unknown, which is the normal case for ANOTHER NATION's piece: RLS means we cannot read their row,
 * only that it exists. Then nothing is filtered and the server has the last word, which is better
 * than hiding a move that would have worked.
 */
export function transferableStock(
  held: readonly Stock[],
  targetHolds: ReadonlySet<string> | null,
): Stock[] {
  if (!targetHolds) return [...held];
  return held.filter((s) => targetHolds.has(s.resource));
}

/** Why this amount cannot be sent, or null when it is fine. */
export function transferRefusal(amount: number, available: number): string | null {
  if (!Number.isFinite(amount) || amount <= 0) return 'Enter an amount above zero.';
  if (!Number.isInteger(amount)) return 'Resources move in whole units.';
  if (amount > available) return `There is only ${available} to send.`;
  return null;
}

/**
 * Did `link_transfer` agree?
 *
 * Like the other link RPCs it answers in a sentence and a refusal is still a *successful* call, so
 * the text is the only signal. Pinned by tests to the strings the function actually returns.
 */
export function linkTransferSucceeded(said: string): boolean {
  return /^Transferred \d+ /.test(said);
}
