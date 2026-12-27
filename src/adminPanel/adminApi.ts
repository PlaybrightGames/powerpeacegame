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
import type { SettlementArgs, SettlementSuggestions } from './settlementForm';
import { classifyRpcMessage } from '../lib/rpcStatus';
import type { HostChange } from '../lib/adminAdjust';
import type { LoadoutRider } from '../lib/loadouts';
import type { ResetChoices, ResetCounts } from './resetChoices';
import type { GamePreset } from './presets';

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

/**
 * Give a nation `count` pieces of one type. `baseId` puts military units straight into that
 * Military Base, stored dormant — the base may not be on the board yet (20261227005043); null
 * leaves them unplaced, for the nation to place.
 */
export async function addPieces(
  pieceType: string,
  nationId: string,
  count: number,
  baseId: number | null = null,
): Promise<Result<string>> {
  return call<string>(
    'admin_add_pieces',
    { p_piece_type: pieceType, p_nation_id: nationId, p_count: count, p_base_id: baseId },
    'The pieces could not be added.',
  );
}

/** Every settlement type, with the numbers the Add a settlement form starts with (20261227032628). */
export async function fetchSettlementSuggestions(): Promise<Result<SettlementSuggestions>> {
  return call<SettlementSuggestions>('admin_settlement_suggestions', undefined, 'Could not load the suggested settlement numbers.');
}

/** Add one settlement for a nation, unplaced (founder, 2026-12-26). */
export async function addSettlement(
  nationId: string,
  settlementType: string,
  args: SettlementArgs,
): Promise<Result<string>> {
  return call<string>(
    'admin_add_settlement',
    { p_nation_id: nationId, p_settlement_type: settlementType, p_name: args.name, p_rates: args.rates },
    'The settlement could not be added.',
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

/**
 * Remove one piece, picked by its id. Whatever goes with it (stored pieces, Workers, everything
 * attached or aboard, a unit's shipments) goes too — {@link removalFallout} lists it first.
 */
export async function removePiece(piece: AdminPiece): Promise<Result> {
  return call('admin_remove_piece', { p_kind: piece.kind, p_global_id: piece.global_id }, 'The piece could not be removed.');
}

/** One piece (or shipment) a removal deletes along with the piece removed. */
export interface FalloutRow {
  relation: 'stored' | 'attached' | 'aboard' | 'worker' | 'shipment';
  /** The unit's id, or the shipment's. */
  global_id: number;
  /** The unit type, or 'Shipment'. */
  piece_type: string;
  /** The per-type number players see; null for a shipment. */
  type_id: number | null;
  custom_name: string | null;
  group_size: number | null;
  /** The unit it is attached to or aboard, when that one goes too. */
  via_global_id: number | null;
  /** A shipment's cargo and destination. */
  detail: string | null;
}

const FALLOUT_FAILED = 'Could not check what goes with it.';

/**
 * What removing this piece also deletes (founder, 2026-12-26: removing a Military Base took its radar
 * and two stored Cruise Missiles with it, unannounced). `admin_removal_fallout` (20261226052438)
 * answers by the delete's own rules, and its test checks the answer against a real removal.
 */
export async function removalFallout(piece: Pick<AdminPiece, 'kind' | 'global_id'>): Promise<Result<FalloutRow[]>> {
  try {
    const { data, error } = await supabase.rpc('admin_removal_fallout', { p_kind: piece.kind, p_global_id: piece.global_id });
    // PGRST202: the function is not in the API's schema — its database update has not been pushed.
    if (error?.code === 'PGRST202')
      return { ok: false, error: 'This check needs the latest database update, which has not been pushed yet.' };
    if (error) return failure(error, FALLOUT_FAILED);
    if (!Array.isArray(data)) return { ok: false, error: FALLOUT_FAILED };
    return { ok: true, value: data as FalloutRow[] };
  } catch (err) {
    return failure(err, FALLOUT_FAILED);
  }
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

/** A piece the nation window can open on: which kind, and its id. */
export interface PieceRef {
  kind: AdminPieceKind;
  global_id: number;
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

/** How much each reset choice would clear (`admin_reset_counts`, 20261227003319). */
export async function fetchResetCounts(): Promise<Result<ResetCounts>> {
  return call<ResetCounts>('admin_reset_counts', undefined, 'Could not count what a reset would clear.');
}

/**
 * Reset the game by the host's choices (`admin_reset_game`, 20261227003319). Settlements, cells and
 * colours are always kept; the game is left paused. Returns what was cleared.
 */
export async function resetGame(choices: ResetChoices): Promise<Result<{ cleared: string[] }>> {
  return call<{ cleared: string[] }>('admin_reset_game', { p_choices: choices }, 'The reset was refused.');
}

// ── Game presets (migration 20261227054844) ───────────────────────────────────────────────────────
/** The saved presets, newest first, without their snapshots. */
export async function fetchPresets(): Promise<Result<GamePreset[]>> {
  return call<GamePreset[]>('admin_list_presets', undefined, 'Could not load the presets.');
}
/** Save the game's starting setup as a new preset; the server dates it. */
export async function savePreset(name: string, note: string): Promise<Result<{ id: number; name: string }>> {
  return call<{ id: number; name: string }>('admin_save_preset', { p_name: name, p_note: note || null }, 'The preset was not saved.');
}
/** Replace every piece, nation's economy and painted cell with the preset's. Pauses the game. */
export async function loadPreset(id: number): Promise<Result<{ name: string }>> {
  return call<{ name: string }>('admin_load_preset', { p_id: id }, 'The preset was not loaded.');
}
export async function renamePreset(id: number, name: string, note: string): Promise<Result<string>> {
  return call<string>('admin_rename_preset', { p_id: id, p_name: name, p_note: note || null }, 'The preset was not renamed.');
}
export async function deletePreset(id: number): Promise<Result<string>> {
  return call<string>('admin_delete_preset', { p_id: id }, 'The preset was not deleted.');
}
