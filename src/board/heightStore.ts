/**
 * heightStore.ts — reading which cell-height sets the server holds (fingerprints only).
 *
 * Heights themselves are written by migrations — a step of art processing (`tools/bake-heights.ts`)
 * — never by a client. Every signed-in board reads only the FINGERPRINTS (`get_planet_height_sets`,
 * a few short rows once per board load): enough to preview line of sight with the heights the server
 * really uses, and to tell the host whether this art's heights are in the database.
 */
import { supabase } from '../supabaseClient';
import type { HeightSetRow } from '../lib/planetHeights';

export type HeightRead = { ok: true; rows: HeightSetRow[] } | { ok: false; error: string };

/** Which height sets exist for these map keys. Never throws. */
export async function fetchHeightSets(mapKeys: readonly string[]): Promise<HeightRead> {
  try {
    const { data, error } = await supabase.rpc('get_planet_height_sets', { p_map_keys: [...mapKeys] });
    if (error) return { ok: false, error: error.message || 'Could not read the saved heights.' };
    const rows = ((data ?? []) as HeightSetRow[]).map((r) => ({ ...r, cell_count: Number(r.cell_count) }));
    return { ok: true, rows };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
