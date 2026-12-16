import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { loadPlanetMap } from '../lib/mapData';
import { hexesInRange } from '../lib/hex';
import { heightCells, heightsFingerprint, serverHasHeights } from '../lib/planetHeights';
import type { SlotInfo } from './useCellPainting';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../supabaseClient', () => ({ supabase: { rpc } }));

import { usePlanetHeights } from './usePlanetHeights';

// Slot 2 (Quoron) has no baked art: its map is always `procedural-p2`. Slot 0 (Acra) has art.
const computed = loadPlanetMap({
  planetId: 'p2',
  tiles: hexesInRange(2).map((c) => ({ q: c.q, r: c.r, height: 0, layer: c.q === 0 ? 3 : 0, type: 'plain' as const })),
});
const FP = heightsFingerprint(heightCells(computed));
const QUORON: SlotInfo = { slot: 2, planetId: 'p2', name: 'Quoron', computed, bakedLoaded: false };
const ACRA_LOADING: SlotInfo = { slot: 0, planetId: 'p0', name: 'Acra', computed, bakedLoaded: false };
const row = (fingerprint = FP) => ({ planet_id: 'p2', map_key: 'procedural-p2', heights_fingerprint: fingerprint, cell_count: 19, is_active: true });

describe('usePlanetHeights', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    rpc.mockReset();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it('reads the fingerprints once, and never writes anything', async () => {
    rpc.mockResolvedValue({ data: [row()], error: null });
    const { result } = renderHook(() => usePlanetHeights([QUORON], true, true));
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('get_planet_height_sets', { p_map_keys: ['procedural-p2'] });
    expect(result.current.statuses).toEqual([
      { slot: 2, tone: 'success', message: 'Heights: saved for this art (Quoron, procedural-p2).' },
    ]);
    expect(serverHasHeights(result.current.rows, result.current.slots[0])).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it('says heights are missing for art whose fingerprint the server lacks, and logs it', async () => {
    rpc.mockResolvedValue({ data: [row('19:00000000')], error: null });
    const { result } = renderHook(() => usePlanetHeights([QUORON], true, true));
    await waitFor(() => expect(result.current.statuses[0]?.tone).toBe('error'));
    expect(result.current.statuses[0].message).toMatch(/missing for this art .* tools\/bake-heights\.ts/);
    expect(serverHasHeights(result.current.rows, result.current.slots[0])).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[planet heights]'));
  });

  it('an art slot still drawing its stand-in is not judged yet', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    const { result } = renderHook(() => usePlanetHeights([ACRA_LOADING], true, true));
    await waitFor(() => expect(result.current.statuses).toHaveLength(1));
    expect(result.current.statuses[0].message).toBe("Heights: waiting for Acra's art to load.");
    expect(result.current.slots[0].mapKey).toBeNull();
  });

  it('a player gets the rows (for the preview) but no status lines', async () => {
    rpc.mockResolvedValue({ data: [row()], error: null });
    const { result } = renderHook(() => usePlanetHeights([QUORON], false, true));
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    expect(result.current.statuses).toEqual([]);
  });

  it('a signed-out visitor asks nothing', async () => {
    renderHook(() => usePlanetHeights([QUORON], true, false));
    await act(async () => {});
    expect(rpc).not.toHaveBeenCalled();
  });

  it('a failed read is shown to the host', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    const { result } = renderHook(() => usePlanetHeights([QUORON], true, true));
    await waitFor(() => expect(result.current.statuses[0]?.message).toBe('Heights: could not read what the server holds (boom).'));
  });
});
