import { describe, it, expect, vi, beforeEach } from 'vitest';
import { candidateMapKeys, labelSetFor, mapKeyForSlot, proceduralMapKey } from './labelledMaps';
import { BAKED_SLOTS } from './bakedPlanets';
import type { LabelSet } from '../lib/cellLabels';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../supabaseClient', () => ({ supabase: { rpc } }));

import { fetchCellLabels, saveCellLabels } from './cellLabelStore';

const set = (planetId: string, mapKey: string): LabelSet => ({
  planetId,
  mapKey,
  sourceFingerprint: 'f',
  cells: new Map([['0,0', { q: 0, r: 0, terrain: 'plain', owner: 'A' }]]),
});

describe('mapKeyForSlot', () => {
  it('uses the art key once the baked field is the map in use', () => {
    expect(mapKeyForSlot(0, true)).toBe(BAKED_SLOTS[0]);
  });

  it('uses the procedural key while the art is still loading — labels for the art must not land on the stand-in', () => {
    expect(mapKeyForSlot(0, false)).toBe(proceduralMapKey(0));
  });

  it('uses the procedural key for a slot with no art at all', () => {
    // Every board slot has art since Quoron's landed (2026-12-17), so take the first slot without.
    const noArt = [0, 1, 2, 3, 4, 5].find((s) => BAKED_SLOTS[s] === undefined)!;
    expect(mapKeyForSlot(noArt, true)).toBe(proceduralMapKey(noArt));
  });
});

describe('candidateMapKeys', () => {
  it('lists every key the board could show, once each', () => {
    const keys = candidateMapKeys([0, 1, 2, 3]);
    expect(keys).toContain('procedural-p2');
    for (const k of Object.values(BAKED_SLOTS)) expect(keys).toContain(k);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('labelSetFor', () => {
  it('matches planet AND map, never just one', () => {
    const sets = [set('p0', 'acra_test'), set('p0', 'acra_v2'), set('p1', 'acra_test')];
    expect(labelSetFor(sets, 'p0', 'acra_v2')).toBe(sets[1]);
    expect(labelSetFor(sets, 'p2', 'acra_test')).toBeNull();
    expect(labelSetFor(sets, null, 'acra_test')).toBeNull();
  });
});

describe('cellLabelStore', () => {
  beforeEach(() => {
    rpc.mockReset();
  });

  it('reads every requested map in one call and decodes it', async () => {
    rpc.mockResolvedValue({
      data: [{ planet_id: 'p0', map_key: 'acra_test', source_fingerprint: 'f', cells: '0,0,ocean,B' }],
      error: null,
    });
    const result = await fetchCellLabels(['acra_test', 'procedural-p2']);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('get_planet_cells', { p_map_keys: ['acra_test', 'procedural-p2'] });
    expect(result.error).toBeNull();
    expect(result.sets[0].cells.get('0,0')).toEqual({ q: 0, r: 0, terrain: 'ocean', owner: 'B' });
  });

  it('reports a failed read instead of throwing, so the board can fall back to the art', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'nope' } });
    expect(await fetchCellLabels(['k'])).toEqual({ sets: [], error: 'nope', warnings: [] });
    rpc.mockImplementation(async () => {
      throw new Error('offline');
    });
    expect((await fetchCellLabels(['k'])).error).toBe('offline');
  });

  it('saves one planet with exactly the arguments save_planet_cells takes', async () => {
    rpc.mockResolvedValue({ data: 1, error: null });
    expect(await saveCellLabels(set('p0', 'acra_test'))).toEqual({ ok: true, count: 1 });
    expect(rpc).toHaveBeenCalledWith('save_planet_cells', {
      p_planet_id: 'p0',
      p_map_key: 'acra_test',
      p_source_fingerprint: 'f',
      p_cells: [[0, 0, 'plain', 'A']],
    });
  });

  it('passes a refusal through as a message', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'Only the host can paint planet cells.' } });
    expect(await saveCellLabels(set('p0', 'k'))).toEqual({
      ok: false,
      error: 'Only the host can paint planet cells.',
    });
  });
});
