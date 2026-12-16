/**
 * disputes.ts — what the host reads about one disputed attack: who attacked whom, with what, what
 * was hit and how it stands now, how much damage, and the victim's reason.
 *
 * Founder, Q2 (2026-12-15): damage lands at once; the victim's notification still offers Dispute.
 * A dispute flags the attack for the host (default D25), who remedies it with the existing tools —
 * a piece's health, a nation's points or treasury — in that nation's window. So each line also says
 * which piece to open there, when it is still on the board.
 *
 * Pure: no React, no fetch.
 */
import { pieceLabel } from '../lib/adminAdjust';
import type { AdminPiece, AdminPieceKind, DisputedAttack } from './adminApi';

/** The piece an attack hit, as the nation window finds it. */
export interface PieceRef {
  kind: AdminPieceKind;
  global_id: number;
}

/** The piece the row points at, or null once the server has cleared it (the piece was destroyed). */
export function victimRef(d: DisputedAttack): PieceRef | null {
  if (d.victim_unit != null) return { kind: 'unit', global_id: d.victim_unit };
  if (d.victim_facility != null) return { kind: 'facility', global_id: d.victim_facility };
  if (d.victim_settlement != null) return { kind: 'settlement', global_id: d.victim_settlement };
  return null;
}

/** The nations whose pieces must be read to say how each piece hit stands now — once each. */
export function victimNationsToLookUp(disputes: readonly DisputedAttack[]): string[] {
  const nations = new Set<string>();
  for (const d of disputes) if (d.victim_nation && victimRef(d)) nations.add(d.victim_nation);
  return [...nations].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

/**
 * What was hit:
 *   • `live`    — still on the board; says its health now, and the window can open it;
 *   • `gone`    — destroyed or removed since (or the server cleared the reference);
 *   • `unknown` — the nation's pieces could not be read, so how it stands is not known.
 */
export type VictimView =
  | { status: 'live'; piece: AdminPiece; text: string }
  | { status: 'gone'; text: string }
  | { status: 'unknown'; text: string };

const NOT_ON_BOARD = 'no longer on the board';

/** The piece as the host page names pieces everywhere else: `Factory #3 “North”`. */
function liveName(p: AdminPiece): string {
  return `${pieceLabel(p)}${p.custom_name ? ` “${p.custom_name}”` : ''}`;
}

/**
 * @param piecesByNation the pieces read for each victim nation; a nation missing from the map was
 *   not read (or could not be), which is NOT the same as its piece being gone.
 */
export function describeVictim(
  d: DisputedAttack,
  piecesByNation: ReadonlyMap<string, readonly AdminPiece[]>,
): VictimView {
  const label = d.victim_label?.trim() || null;
  const ref = victimRef(d);
  if (!ref) return { status: 'gone', text: `${label ?? 'A piece'}, ${NOT_ON_BOARD}` };

  const pieces = d.victim_nation ? piecesByNation.get(d.victim_nation) : undefined;
  if (!pieces) return { status: 'unknown', text: `${label ?? `A ${ref.kind}`} (its current state could not be read)` };

  const piece = pieces.find((p) => p.kind === ref.kind && p.global_id === ref.global_id);
  if (!piece) return { status: 'gone', text: `${label ?? `A ${ref.kind}`}, ${NOT_ON_BOARD}` };

  const health =
    piece.health == null ? 'health unknown' : `health now ${piece.health}${piece.max_health ? ` of ${piece.max_health}` : ''}`;
  return { status: 'live', piece, text: `${liveName(piece)} · ${health}` };
}

/** The attacking piece. A missile is spent when it hits, so its label is all that is left of it. */
export function describeAttacker(d: DisputedAttack): string {
  return d.aggressor_label?.trim() || `A piece ${NOT_ON_BOARD}`;
}

/** "Nation A attacked Nation B". The nation columns are nullable, so neither is assumed. */
export function disputeHeadline(d: DisputedAttack): string {
  const attacker = d.aggressor_nation ? `Nation ${d.aggressor_nation}` : 'An unrecorded nation';
  const victim = d.victim_nation ? `Nation ${d.victim_nation}` : 'an unrecorded nation';
  return `${attacker} attacked ${victim}`;
}

/** "25 damage" — or a plain admission when the row has no amount. */
export function damageText(d: DisputedAttack): string {
  return d.damage == null ? 'Damage not recorded' : `${d.damage.toLocaleString('en-US')} damage`;
}

/**
 * The victim's reason, quoted. `null` when the row does not carry a reason column at all — the
 * panel then leaves the line out rather than claim no reason was given.
 */
export function reasonText(d: DisputedAttack): string | null {
  if (d.dispute_reason === undefined) return null;
  const reason = d.dispute_reason?.trim();
  return reason ? `“${reason}”` : 'None given';
}
