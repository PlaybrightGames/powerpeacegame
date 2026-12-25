/**
 * adminActions — what the HOST may do to a piece on the board, decided without touching React.
 *
 * The founder's rule (2026-12-12): the host may rotate, move or take off ANY nation's piece;
 * no nation may rearrange its own once placed. That asymmetry is easy to get subtly wrong in
 * JSX — "is it mine", "am I admin", "is the game paused", "is it a unit" all interact — so the
 * decision lives here where it can be asserted directly.
 *
 * The server is the real gate (`place_piece` checks `is_admin()`, `unplace_piece` refuses a
 * non-host outright). This decides what to OFFER, so a player is never shown a verb that would
 * be refused.
 */
import { FACING_STEPS } from '../lib/rotation';

export type AdminVerb = 'rotate' | 'move' | 'unplace';

export interface AdminActionInput {
  /** `profiles.role` of the signed-in user. */
  role: string | null | undefined;
  /** The piece the card is showing, or null. */
  piece: { kind: string; nation: string | null } | null;
  /** True when the game clock is paused. */
  paused: boolean;
}

/**
 * Which host verbs to offer for this piece.
 *
 * Deliberate decisions encoded here:
 * - **Admin only.** A player gets nothing, even on their own piece: placing is a commitment.
 * - **Any nation's piece**, which is the whole point — the host corrects the board.
 * - **Rotate is for structures only**, matching `place_piece`, which does not store a facing for
 *   a unit because a travelling unit's heading comes from its route.
 * - **A pause does NOT withhold them.** Players lose every verb while paused (they are watching,
 *   not playing), but the host is exempt — pausing to fix the board is exactly when this is
 *   needed.
 */
export function adminVerbsFor(input: AdminActionInput): AdminVerb[] {
  if (input.role !== 'Admin') return [];
  const piece = input.piece;
  if (!piece) return [];
  const verbs: AdminVerb[] = ['move', 'unplace'];
  if (piece.kind !== 'unit') verbs.unshift('rotate');
  return verbs;
}

/**
 * Whether the host's own controls are showing on the board (founder, 2026-12-17): the host can turn
 * them off in the board settings "so I can actually see what the nation sees". Off, the host's
 * board behaves as a player's: no host verbs on cards, no Paint cells, and the pause blocks
 * placing. Players never have them, whatever is stored.
 */
export function hostControlsOn(role: string | null | undefined, setting: boolean): boolean {
  return role === 'Admin' && setting;
}

/**
 * Whether placing a piece is blocked by the pause. Founder, 2026-12-17: "When the admin control
 * option is on, the admin should also be allowed to place facilities while the game is paused."
 * The server already lets the host write while paused (`play_is_locked` exempts `is_admin()`).
 */
export function placingBlockedByPause(input: { paused: boolean; hostControls: boolean; kind: string | null | undefined }): boolean {
  if (!input.paused) return false;
  return !(input.hostControls && input.kind === 'facility');
}

/**
 * Whether the Pieces panel says "the game is paused … nothing can be changed". Not to the host with
 * admin controls on before they have picked a piece: they CAN place facilities, so telling them
 * nothing can be changed is wrong. Once they pick a unit, it is true again and shows.
 */
export function showsPausedNotice(input: { paused: boolean; hostControls: boolean; kind: string | null | undefined }): boolean {
  if (!placingBlockedByPause(input)) return false;
  return !(input.hostControls && input.kind == null);
}

/**
 * The facing one step on from `current`.
 *
 * Separate from `nextFacing` only in what it accepts: a board row's facing arrives as a number,
 * a numeric string, null (a row written before the column existed) or undefined. All of those
 * mean "start the cycle", which is what the host expects from the first click.
 */
export function nextFacingOf(current: number | string | null | undefined): number {
  const n = typeof current === 'string' ? Number(current) : current;
  const i = typeof n === 'number' ? (FACING_STEPS as readonly number[]).indexOf(n) : -1;
  return i === -1 ? 90 : FACING_STEPS[(i + 1) % FACING_STEPS.length];
}

/** The words on the buttons, so the card and its tests agree on them. */
export const ADMIN_LABEL: Record<AdminVerb, string> = {
  // A bridge section turns 60° a press (six hex directions); the board labels it as such.
  rotate: 'Rotate 90°',
  move: 'Move',
  unplace: 'Take off board',
};
