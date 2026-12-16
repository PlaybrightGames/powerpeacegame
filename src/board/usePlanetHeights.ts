/**
 * usePlanetHeights — which cell heights the server holds for the maps on the board (read-only).
 *
 * Heights reach the database as a step of art processing (`tools/bake-heights.ts` → a migration →
 * `supabase db push`; founder, 2026-12-16: "dont rely on host"). The board never writes them. It
 * reads the FINGERPRINTS once per load — a few short rows — so that:
 *   - the attack preview judges high ground only when the server will use the very heights the board
 *     shows (`serverHasHeights`), and otherwise, like the server, lets only buildings block;
 *   - the host's Paint cells panel says "Heights: saved / missing for this art" per planet.
 *
 * Missing heights for art on screen should be impossible (CI guards it), so it is also logged.
 */
import { useEffect, useMemo, useState } from 'react';
import { heightStatusLine, type HeightSetRow, type HeightSlot, type HeightStatus } from '../lib/planetHeights';
import { candidateMapKeys, settledMapKey } from './labelledMaps';
import { fetchHeightSets } from './heightStore';
import type { SlotInfo } from './useCellPainting';

export interface PlanetHeights {
  /** What the server holds (fingerprints only). Empty until read, and for signed-out visitors. */
  rows: HeightSetRow[];
  /** Each planet on the board, for `serverHasHeights`. */
  slots: HeightSlot[];
  /** One read-only line per planet, for the host. Empty for players. */
  statuses: HeightStatus[];
}

export function usePlanetHeights(slots: readonly SlotInfo[], isHost: boolean, signedIn: boolean): PlanetHeights {
  const [rows, setRows] = useState<HeightSetRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);

  const slotNumbers = slots.map((s) => s.slot).join(',');
  const mapKeys = useMemo(
    () => candidateMapKeys(slotNumbers ? slotNumbers.split(',').map(Number) : []),
    [slotNumbers],
  );

  const heightSlots = useMemo<HeightSlot[]>(
    () =>
      slots.map((s) => ({
        slot: s.slot,
        planetId: s.planetId,
        name: s.name,
        mapKey: settledMapKey(s.slot, s.bakedLoaded),
        computed: s.computed,
      })),
    [slots],
  );

  // Once per load. A late answer (inputs changed, board gone) is dropped.
  useEffect(() => {
    if (!signedIn) return;
    let current = true;
    void fetchHeightSets(mapKeys).then((result) => {
      if (!current) return;
      if (result.ok) {
        setRows(result.rows);
        setReadError(null);
      } else {
        setReadError(result.error);
      }
      setLoaded(true);
    });
    return () => {
      current = false;
    };
  }, [signedIn, mapKeys]);

  const lines = useMemo<HeightStatus[]>(
    () => (loaded && !readError ? heightSlots.map((s) => heightStatusLine(s, rows)) : []),
    [loaded, readError, heightSlots, rows],
  );

  // The safety net is flagged, not silent: art on screen with no heights in the database means the
  // art step was skipped, and line of sight is letting high ground through on that planet.
  const missing = lines.filter((l) => l.tone === 'error').map((l) => l.message).join(' | ');
  useEffect(() => {
    if (missing) console.warn(`[planet heights] ${missing}`);
  }, [missing]);

  const statuses = useMemo<HeightStatus[]>(() => {
    if (!isHost || !signedIn) return [];
    if (readError) return [{ slot: -1, tone: 'error', message: `Heights: could not read what the server holds (${readError}).` }];
    return lines;
  }, [isHost, signedIn, readError, lines]);

  return { rows, slots: heightSlots, statuses };
}
