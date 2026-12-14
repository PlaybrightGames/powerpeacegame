/**
 * cellLabelStore.ts — reading and saving the host's painted cell labels.
 *
 * Read ONCE when the board loads, never on the refetch cycle: labels only change when the host
 * paints, and every player reading them on every refetch would spend the free tier's egress on
 * data that has not moved. After the host saves, the board re-reads.
 */
import { supabase } from '../supabaseClient';
import { labelSetsFromRows, toSaveCells, type CellSetRow, type LabelSet } from '../lib/cellLabels';

export interface FetchedLabels {
  sets: LabelSet[];
  /** The read failed outright — the board falls back to the computed terrain. */
  error: string | null;
  /** Individual cells that could not be read (skipped, the rest still apply). */
  warnings: string[];
}

/** Every stored label set for these map keys. Never throws. */
export async function fetchCellLabels(mapKeys: readonly string[]): Promise<FetchedLabels> {
  try {
    const { data, error } = await supabase.rpc('get_planet_cells', { p_map_keys: [...mapKeys] });
    if (error) return { sets: [], error: error.message || 'Could not read the painted cells.', warnings: [] };
    const { sets, errors } = labelSetsFromRows((data ?? []) as CellSetRow[]);
    return { sets, error: null, warnings: errors };
  } catch (err) {
    return { sets: [], error: err instanceof Error ? err.message : String(err), warnings: [] };
  }
}

export type SaveResult = { ok: true; count: number } | { ok: false; error: string };

/** Replace one planet's labels for one map with `set`. Host only — the server refuses anyone else. */
export async function saveCellLabels(set: LabelSet): Promise<SaveResult> {
  try {
    const { data, error } = await supabase.rpc('save_planet_cells', {
      p_planet_id: set.planetId,
      p_map_key: set.mapKey,
      p_source_fingerprint: set.sourceFingerprint,
      p_cells: toSaveCells(set),
    });
    if (error) return { ok: false, error: error.message || 'The save was refused.' };
    return { ok: true, count: typeof data === 'number' ? data : set.cells.size };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
