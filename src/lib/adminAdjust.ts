/**
 * adminAdjust.ts — the one rule behind every host adjustment in the admin panel.
 *
 * Founder decision (2026-12-13): every adjustment SHOWS THE CURRENT VALUE, takes a CHANGE (+/-),
 * and previews the result before it is applied. Treasury and points always worked by change;
 * health and resources used to overwrite with a typed value, which no one could fill in without
 * already knowing the current one. One behaviour everywhere now — and the server applies the
 * change atomically, so a value that moved since the screen loaded is never clobbered.
 *
 * Pure: no React, no database.
 */
import { STORED_RESOURCES } from './inventory';
import { groupSizeOf, groupSuffix } from './unitGroups';
import { paletteEntry } from './nationPalette';

export type ParsedChange =
  | { kind: 'empty' }
  | { kind: 'invalid'; message: string }
  | { kind: 'ok'; delta: number };

/**
 * Read what the host typed as a change. Whole numbers only, with an optional sign: `5`, `+5`,
 * `-12`, and thousands separators (`1,000`) are fine. Zero is refused — it would change nothing.
 */
export function parseChange(text: string): ParsedChange {
  const t = text.trim().replace(/[,\s_]/g, '');
  if (t === '' || t === '+' || t === '-') return { kind: 'empty' };
  if (!/^[+-]?\d+$/.test(t)) return { kind: 'invalid', message: 'Enter a whole number, like 50 or -20.' };
  const delta = Number(t);
  if (!Number.isSafeInteger(delta)) return { kind: 'invalid', message: 'That number is too large.' };
  if (delta === 0) return { kind: 'invalid', message: 'A change of 0 would do nothing.' };
  return { kind: 'ok', delta };
}

/** The limit a value must stay within, and what to say when a change would break it. */
export interface ChangeRule {
  min?: number;
  /** Shown when the result would fall below `min`. */
  belowMin?: string;
  max?: number;
  /** Shown when the result would rise above `max`. */
  aboveMax?: string;
}

export const HEALTH_RULE: ChangeRule = {
  min: 1,
  belowMin: 'Health cannot go below 1. To remove a piece, delete it.',
};
/**
 * A settlement's health stops at its type's max (Capital 350, City 250, Town 150 — 20261227040745);
 * the server refuses more. Units and facilities have no cap.
 */
export function healthRuleFor(piece: { kind: string; piece_type: string; max_health: number | null } | null): ChangeRule {
  if (piece?.kind !== 'settlement' || !piece.max_health) return HEALTH_RULE;
  return { ...HEALTH_RULE, max: piece.max_health, aboveMax: `A ${piece.piece_type}'s health can be at most ${piece.max_health}.` };
}
export const RESOURCE_RULE: ChangeRule = { min: 0, belowMin: 'A resource cannot go below 0.' };
/** Treasury may go negative: debt is a real game state (`process_treasury_debt`). */
export const TREASURY_RULE: ChangeRule = {};
export const POINTS_RULE: ChangeRule = {};

export type ChangePreview =
  | { kind: 'empty' }
  | { kind: 'invalid'; message: string }
  | { kind: 'ok'; delta: number; result: number };

/** What applying `text` to `current` would give, or why it cannot be applied. */
export function previewChange(current: number, text: string, rule: ChangeRule): ChangePreview {
  const parsed = parseChange(text);
  if (parsed.kind !== 'ok') return parsed;
  const result = current + parsed.delta;
  if (rule.min !== undefined && result < rule.min) {
    return { kind: 'invalid', message: rule.belowMin ?? `Cannot go below ${rule.min}.` };
  }
  if (rule.max !== undefined && result > rule.max) {
    return { kind: 'invalid', message: rule.aboveMax ?? `Cannot go above ${rule.max}.` };
  }
  return { kind: 'ok', delta: parsed.delta, result };
}

/** `+1,250` / `-30` — a change, always signed. */
export function formatChange(delta: number): string {
  return `${delta > 0 ? '+' : '−'}${Math.abs(delta).toLocaleString('en-US')}`;
}

/** A resource's database column from its display name: `Copper Ore` → `copper_ore`. */
export function resourceColumn(name: string): string {
  return name.toLowerCase().replace(/\s+/g, '_');
}

/** A resource's display name from its column, in the game's own order of resources. */
export function resourceName(column: string): string {
  return STORED_RESOURCES.find((r) => resourceColumn(r) === column) ?? column;
}

/** The resources a piece can hold, in the game's order, from the columns the server reported. */
export function heldResources(resources: Readonly<Record<string, number | null>> | null | undefined): {
  column: string;
  name: string;
  amount: number;
}[] {
  if (!resources) return [];
  return STORED_RESOURCES.map((name) => resourceColumn(name))
    .filter((column) => column in resources)
    .map((column) => ({ column, name: resourceName(column), amount: Number(resources[column] ?? 0) }));
}

/**
 * "Steel Mill #3" — a piece the way players see it (the per-type number, never the database id); a
 * group says how many it is, "Troops #1 ×4" (R2-7), as the server's log names it.
 */
export function pieceLabel(piece: { piece_type: string; type_id: number; group_size?: number | null }): string {
  return `${piece.piece_type} #${piece.type_id}${groupSuffix(groupSizeOf(piece))}`;
}

/**
 * What the host's health tool does to a group (`admin_change_health`, 20261216103000): it keeps only
 * the members its health holds — ceil(health / one member's max health), at least 1 and never more
 * than it was (a raise adds no members). `pooledMax` is the group's full health (admin_list_pieces'
 * max_health: size × the type's). Null for a single piece, or when the health per member is unknown.
 */
export function groupAfterHealth(
  piece: { group_size?: number | null; max_health: number | null },
  newHealth: number,
): { size: number; left: number } | null {
  const size = groupSizeOf(piece);
  const pooled = Number(piece.max_health);
  if (size <= 1 || !Number.isFinite(pooled) || pooled <= 0 || !Number.isFinite(newHealth)) return null;
  const each = pooled / size;
  return { size, left: Math.min(size, Math.max(1, Math.ceil(newHealth / each))) };
}

export type HostChangeKind =
  | 'treasury' | 'points' | 'health' | 'resource' | 'playing' | 'colour' | 'add' | 'remove'
  /** A piece taken off the board because the host deleted its cell (20261226035244). */
  | 'off_board'
  /** A game reset (20261227003319): for the whole game, so `nation_id` is null. */
  | 'reset'
  /** A preset saved, loaded or deleted (20261227054844): game-wide; `subject` is the preset's name. */
  | 'preset_saved' | 'preset_loaded' | 'preset_deleted';

/** One row of the host's change log (`host_changes`, migration 20261213220000). */
export interface HostChange {
  id: number;
  created_at: string;
  /** Null only for a game-wide change (a reset). */
  nation_id: string | null;
  kind: HostChangeKind;
  subject: string | null;
  resource: string | null;
  delta: number | null;
  result: number | null;
  detail: string | null;
  reason: string | null;
}

const money = (n: number) => `$${n.toLocaleString('en-US')}`;
const plain = (n: number) => n.toLocaleString('en-US');

/** A change-log row as one sentence for the host's "Changed this interval" list. */
export function describeHostChange(c: HostChange): string {
  const nation = `Nation ${c.nation_id}`;
  const d = c.delta ?? 0;
  switch (c.kind) {
    case 'treasury':
      return `${nation} treasury ${formatChange(d)}${c.result == null ? '' : ` → ${money(c.result)}`}`;
    case 'points':
      return `${nation} points ${formatChange(d)}`;
    case 'health':
      return `${nation} · ${c.subject ?? 'a piece'} health ${formatChange(d)}${c.result == null ? '' : ` → ${plain(c.result)}`}${
        c.detail ? ` (${c.detail})` : ''
      }`;
    case 'resource':
      return `${nation} · ${c.subject ?? 'a piece'} ${resourceName(c.resource ?? '')} ${formatChange(d)}${
        c.result == null ? '' : ` → ${plain(c.result)}`
      }`;
    case 'playing':
      return c.detail === 'on' ? `${nation} switched on` : `${nation} switched off`;
    case 'colour': {
      if (!c.detail || c.detail === 'default') return `${nation} color set back to its default`;
      return `${nation} color → ${paletteEntry(c.detail)?.name ?? c.detail}`;
    }
    case 'add':
      return `${nation} given ${plain(d)} × ${c.subject ?? 'piece'}${c.detail ? `, ${c.detail}` : ''}`;
    case 'remove':
      return `${nation} · ${c.subject ?? 'a piece'} removed`;
    case 'off_board':
      return `${nation} · ${c.subject ?? 'a piece'} taken off the board (${c.detail ?? 'its cell was deleted'})`;
    case 'reset':
      return c.detail ? `Game reset: cleared ${c.detail}` : 'Game reset';
    case 'preset_saved':
      return `Saved the game as the preset "${c.subject ?? ''}"`;
    case 'preset_loaded':
      return `Loaded the preset "${c.subject ?? ''}"`;
    case 'preset_deleted':
      return `Deleted the preset "${c.subject ?? ''}"`;
  }
}

/** "just now", "4 min ago", "2 h ago" — how long ago a change was made, for the change log. */
export function timeAgo(iso: string, nowMs: number): string {
  const mins = Math.floor((nowMs - new Date(iso).getTime()) / 60000);
  if (!Number.isFinite(mins) || mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  return `${Math.floor(mins / 60)} h ago`;
}

/**
 * The order the host sees nations in (founder, 2026-12-14): the nations in this game first, then
 * the ones not playing, each group alphabetical. Switching a nation on moves it up into the first
 * group; nothing else reorders.
 */
export function hostNationOrder<T extends { id: string; is_active: boolean }>(nations: readonly T[]): T[] {
  return [...nations].sort((a, b) =>
    a.is_active === b.is_active ? a.id.localeCompare(b.id, 'en', { numeric: true }) : a.is_active ? -1 : 1,
  );
}
