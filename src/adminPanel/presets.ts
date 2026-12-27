/**
 * Game presets (founder, 2026-12-26): the host saves the game's starting setup under a name, and any
 * later host loads it instead of setting a game up by hand. The database does the work
 * (`admin_save_preset` / `admin_load_preset`, migration 20261227054844); this module holds the pure
 * wording the host's Presets card shows. No React, no DB.
 */

/** Must match `preset_clean_name` and the note check in migration 20261227054844. */
export const PRESET_NAME_MAX = 80;
export const PRESET_NOTE_MAX = 500;
/** What the host types to confirm loading — loading replaces every piece on the board. */
export const LOAD_WORD = 'LOAD';

export interface PresetSummary {
  nations_playing?: number;
  settlements?: number;
  facilities?: number;
  units?: number;
  on_board?: number;
  painted_cells?: number;
}

/** One saved preset, as `admin_list_presets` lists it (never with its snapshot). */
export interface GamePreset {
  id: number;
  name: string;
  note: string | null;
  saved_at: string;
  saved_by: string | null;
  summary: PresetSummary | null;
}

/** The name as the server will store it: spaces trimmed and collapsed. */
export function cleanPresetName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

/** Why a name cannot be used, or null. Same rules the server applies, so the host hears it first. */
export function presetNameProblem(raw: string, existing: readonly Pick<GamePreset, 'id' | 'name'>[], selfId?: number): string | null {
  const name = cleanPresetName(raw);
  if (name === '') return 'Give the preset a name.';
  if (name.length > PRESET_NAME_MAX) return `Keep the preset name to ${PRESET_NAME_MAX} characters or fewer.`;
  const taken = existing.some((p) => p.id !== selfId && p.name.toLowerCase() === name.toLowerCase());
  return taken ? `A preset called "${name}" already exists. Pick another name.` : null;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** "12 nations playing · 57 settlements · 330 facilities · 662 units · 3,100 painted cells". */
export function presetSummaryLine(s: PresetSummary | null | undefined): string {
  if (!s) return '';
  const parts: string[] = [];
  if (s.nations_playing != null) parts.push(`${plural(s.nations_playing, 'nation')} playing`);
  if (s.settlements != null) parts.push(plural(s.settlements, 'settlement'));
  if (s.facilities != null) parts.push(plural(s.facilities, 'facility', 'facilities'));
  if (s.units != null) parts.push(plural(s.units, 'unit'));
  if (s.painted_cells) parts.push(plural(s.painted_cells, 'painted cell'));
  return parts.join(' · ');
}

/** "Saved 27 Dec 2026, 5:48 AM by host" — the date is always the server's own `saved_at`. */
export function presetSavedLine(p: Pick<GamePreset, 'saved_at' | 'saved_by'>, locale?: string): string {
  const when = new Date(p.saved_at);
  const date = Number.isNaN(when.getTime())
    ? p.saved_at
    : when.toLocaleString(locale ?? 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
  return `Saved ${date}${p.saved_by ? ` by ${p.saved_by}` : ''}`;
}
