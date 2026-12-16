/**
 * adminApi.ts — every database call the admin panel makes, in one place.
 *
 * Each returns `{ ok: true, … }` or `{ ok: false, error }` and never throws, so the panel has one
 * way to report a result. All of them reach HOST-ONLY functions that check is_admin() themselves
 * (migrations 20261212220000, 20261213200000, 20261213220000 and, for `admin_add_combo`,
 * 20261215204000) — hiding a button hides nothing from the API. Every change also writes the host's
 * change log (`host_changes`) on the server, in the same transaction, so the panel never has to
 * remember to.
 */
import { supabase } from '../supabaseClient';
import { classifyRpcMessage } from '../lib/rpcStatus';
import type { HostChange } from '../lib/adminAdjust';
import type { LoadoutRider } from '../lib/loadouts';

export type Result<T = void> = ({ ok: true } & (T extends void ? unknown : { value: T })) | { ok: false; error: string };

export interface NationOverview {
  id: string;
  is_active: boolean;
  piece_color: string | null;
  treasury: number;
  interval_income: number;
  points: number;
  players: number;
}

export type AdminPieceKind = 'unit' | 'facility' | 'settlement';

export interface AdminPiece {
  kind: AdminPieceKind;
  global_id: number;
  piece_type: string;
  type_id: number;
  custom_name: string | null;
  health: number | null;
  max_health: number | null;
  planet_id: string | null;
  /** Resource column → amount, for settlements and facilities. Null for units. */
  resources: Record<string, number | null> | null;
  /**
   * How many members a unit is — a group of Troops or Space Fighters is 2..4 (R2-7); 1 for anything
   * else. Absent from a database without 20261216103000.
   */
  group_size?: number | null;
}

function failure(err: unknown, fallback: string): { ok: false; error: string } {
  if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string' && err.message) {
    return { ok: false, error: err.message };
  }
  return { ok: false, error: fallback };
}

/** Call an RPC; a thrown error, a PostgREST error, or a "CRITICAL ERROR: …" string all fail. */
async function call<T>(fn: string, args: Record<string, unknown> | undefined, fallback: string) {
  try {
    const { data, error } = args === undefined ? await supabase.rpc(fn) : await supabase.rpc(fn, args);
    if (error) return failure(error, fallback);
    if (typeof data === 'string' && classifyRpcMessage(data) === 'error') return { ok: false as const, error: data };
    return { ok: true as const, value: data as T };
  } catch (err) {
    return failure(err, fallback);
  }
}

export async function fetchNationOverview(): Promise<Result<NationOverview[]>> {
  return call<NationOverview[]>('admin_nation_overview', undefined, 'Could not load the nations.');
}

export async function setNation(id: string, isActive: boolean, color: string | null): Promise<Result> {
  return call('admin_set_nation', { p_nation_id: id, p_is_active: isActive, p_piece_color: color }, 'The change was refused.');
}

/** Add (or take away) money. Returns the new treasury. */
export async function changeTreasury(nationId: string, delta: number, reason: string): Promise<Result<number>> {
  return call<number>(
    'admin_change_treasury',
    { p_nation_id: nationId, p_delta: delta, p_reason: reason },
    'The treasury change was refused.',
  );
}

/** Award or deduct points. The server writes the sentence the nation sees in its feed. */
export async function changePoints(nationId: string, delta: number, reason: string): Promise<Result> {
  return call(
    'admin_change_points',
    { p_nation_id: nationId, p_delta: delta, p_reason: reason },
    'The points change was refused.',
  );
}

export async function listPieces(nationId: string): Promise<Result<AdminPiece[]>> {
  return call<AdminPiece[]>('admin_list_pieces', { p_nation_id: nationId }, 'Could not load the pieces.');
}

export async function changeHealth(piece: AdminPiece, delta: number): Promise<Result<number>> {
  return call<number>(
    'admin_change_health',
    { p_kind: piece.kind, p_global_id: piece.global_id, p_delta: delta },
    'The health change was refused.',
  );
}

export async function changeResource(piece: AdminPiece, column: string, delta: number): Promise<Result<number>> {
  return call<number>(
    'admin_change_resource',
    { p_kind: piece.kind, p_global_id: piece.global_id, p_resource: column, p_delta: delta },
    'The resource change was refused.',
  );
}

export async function addPieces(pieceType: string, nationId: string, count: number): Promise<Result<string>> {
  return call<string>(
    'admin_add_pieces',
    { p_piece_type: pieceType, p_nation_id: nationId, p_count: count },
    'The pieces could not be added.',
  );
}

/**
 * Give a nation one pre-attached combination: `hostType` carrying `riders` (founder's rule 1 — only
 * the host can make one; the store never can). The server creates the host and its riders attached
 * to it, and its trigger checks the combination. `baseId` puts a unit host straight into that
 * Military Base, stored dormant; null leaves it unplaced, for the nation to place.
 */
export async function addCombo(
  nationId: string,
  hostType: string,
  riders: readonly LoadoutRider[],
  baseId: number | null,
): Promise<Result<string>> {
  return call<string>(
    'admin_add_combo',
    {
      p_nation_id: nationId,
      p_host_type: hostType,
      p_riders: riders.map((r) => ({ type: r.type, count: r.count })),
      p_base_id: baseId,
    },
    'The combination could not be added.',
  );
}

/** Remove one piece, picked by its id. The server does the clean-up (workers, shipments). */
export async function removePiece(piece: AdminPiece): Promise<Result> {
  return call('admin_remove_piece', { p_kind: piece.kind, p_global_id: piece.global_id }, 'The piece could not be removed.');
}

/**
 * The host's changes during one interval, newest first. Host-only by RLS; read once on load and
 * again after each change the host makes (the host is the only writer, so nothing else is needed).
 */
export async function fetchChangeLog(cycle: number, interval: number): Promise<Result<HostChange[]>> {
  try {
    const { data, error } = await supabase
      .from('host_changes')
      .select('id, created_at, nation_id, kind, subject, resource, delta, result, detail, reason')
      .eq('cycle', cycle)
      .eq('interval', interval)
      .order('id', { ascending: false })
      .limit(100);
    // PGRST205: the table is not in the API's schema — the database update that creates it has not
    // been pushed yet. Say that, rather than a schema-cache message.
    if (error?.code === 'PGRST205')
      return { ok: false, error: 'The change list needs the latest database update, which has not been pushed yet.' };
    if (error) return failure(error, 'Could not load the change log.');
    return { ok: true, value: (data ?? []) as HostChange[] };
  } catch (err) {
    return failure(err, 'Could not load the change log.');
  }
}

/**
 * One attack the nation that was hit has disputed: a `combat_exchanges` row with `is_disputed`, set
 * by `dispute_attack` (MILITARY_DESIGN.md §5.1 B4). The damage has already landed (founder, Q2,
 * 2026-12-15: "damage is done at once, but in the victims notification it can still show a dispute
 * option") — a dispute only flags the attack for the host, who remedies it with the tools in the
 * nation window (default D25: nothing reverses by itself).
 */
export interface DisputedAttack {
  id: number;
  /** When the attack landed. */
  created_at: string;
  aggressor_nation: string | null;
  victim_nation: string | null;
  /** The attacking piece, as the server named it when the attack was made. */
  aggressor_label: string | null;
  damage: number | null;
  /** The piece hit: at most one is set. The server clears it when that piece is destroyed. */
  victim_unit: number | null;
  victim_facility: number | null;
  victim_settlement: number | null;
  /**
   * The victim's reason (`dispute_attack`'s `p_reason`). Absent — not null — when the row does
   * not carry the column, so the panel never says "no reason given" about a reason it cannot see.
   */
  dispute_reason?: string | null;
  /** What was hit, as the server named it at the time; outlives the piece. Absent when not recorded. */
  victim_label?: string | null;
}

/** The newest disputes shown; older ones have been ruled on long since. */
export const DISPUTES_SHOWN = 50;

/**
 * The disputed attacks, newest first. Host-only in effect: `combat_exchanges` RLS shows a player
 * only the attacks their own nation made or took, and the host every one. Every column is read
 * (the row is a dozen small fields, nearly all drawn) so the reason and the label of what was hit
 * show whenever the server records them.
 */
export async function fetchDisputedAttacks(): Promise<Result<DisputedAttack[]>> {
  try {
    const { data, error } = await supabase
      .from('combat_exchanges')
      .select('*')
      .eq('is_disputed', true)
      .order('id', { ascending: false })
      .limit(DISPUTES_SHOWN);
    if (error) return failure(error, 'Could not load the disputed attacks.');
    return { ok: true, value: (data ?? []) as DisputedAttack[] };
  } catch (err) {
    return failure(err, 'Could not load the disputed attacks.');
  }
}

export async function dismissAlert(id: number): Promise<Result> {
  try {
    // `notifications`, lowercase: the old panel wrote to `Notifications`, a table that does not
    // exist, so Dismiss had never worked.
    const { error } = await supabase.from('notifications').update({ is_resolved: true }).eq('id', id);
    if (error) return failure(error, 'Could not dismiss the alert.');
    return { ok: true };
  } catch (err) {
    return failure(err, 'Could not dismiss the alert.');
  }
}
