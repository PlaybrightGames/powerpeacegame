import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { loadPlanetMap } from '../lib/mapData';
import { hexesInRange } from '../lib/hex';
import { exportLabelFile, seedLabels, terrainFingerprint } from '../lib/cellLabels';
import type { SlotInfo } from './useCellPainting';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../supabaseClient', () => ({ supabase: { rpc } }));

import { useCellPainting } from './useCellPainting';

// Slot 2 is Quoron with its art loaded, so its map key is `quoron` (art since 2026-12-17).
const computed = loadPlanetMap({
  planetId: 'p2',
  tiles: hexesInRange(2).map((c) => ({ q: c.q, r: c.r, height: 1, layer: 1, type: 'plain' as const })),
});
const SLOTS: SlotInfo[] = [{ slot: 2, planetId: 'p2', name: 'Quoron', computed, bakedLoaded: true }];

function savedRow(cells: string, fingerprint = terrainFingerprint(computed)) {
  return { planet_id: 'p2', map_key: 'quoron', source_fingerprint: fingerprint, cells };
}

async function mount(isHost = true, rows: unknown[] = []) {
  rpc.mockImplementation(async (fn: string) =>
    fn === 'get_planet_cells' ? { data: rows, error: null } : { data: 1, error: null },
  );
  const hook = renderHook(() => useCellPainting(SLOTS, isHost, true));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('get_planet_cells', expect.anything()));
  return hook;
}

describe('useCellPainting', () => {
  beforeEach(() => {
    rpc.mockReset();
  });

  it('reads the labels once and hands them to the rules', async () => {
    const { result } = await mount(false, [savedRow('0,0,ocean,A')]);
    await waitFor(() => expect(result.current.labelsFor(2)?.cells.get('0,0')?.terrain).toBe('ocean'));
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('get_planet_cells', { p_map_keys: ['procedural-p2', 'quoron'] });
  });

  it('gives a planet with nothing saved no labels, so it plays on the computed terrain', async () => {
    const { result } = await mount(false, []);
    expect(result.current.labelsFor(2)).toBeNull();
  });

  it('does not ask for labels while signed out, and asks once signing in completes', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    const { rerender } = renderHook(({ signedIn }) => useCellPainting(SLOTS, false, signedIn), {
      initialProps: { signedIn: false },
    });
    await act(async () => {});
    expect(rpc).not.toHaveBeenCalled();
    rerender({ signedIn: true });
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
  });

  it('never lets a player paint', async () => {
    const { result } = await mount(false);
    act(() => result.current.start());
    expect(result.current.painting).toBe(false);
    act(() => result.current.paintAt(2, 0, 0));
    expect(result.current.labelsFor(2)).toBeNull();
    expect(result.current.overlayFor(2)).toBeNull();
  });

  it('selects a planet on the first click and paints from the second', async () => {
    const { result } = await mount();
    act(() => result.current.start());
    act(() => result.current.paintAt(2, 0, 0));
    expect(result.current.panel.planetName).toBe('Quoron');
    // Selected, seeded from the art, nothing painted yet.
    expect(result.current.labelsFor(2)?.cells.get('0,0')?.terrain).toBe('plain');
    expect(result.current.panel.changes).toBe(0);

    act(() => result.current.paintAt(2, 0, 0)); // brush defaults to Water, 1 cell
    expect(result.current.labelsFor(2)?.cells.get('0,0')?.terrain).toBe('ocean');
    expect(result.current.panel.changes).toBe(1);
    expect(result.current.panel.canUndo).toBe(true);
    expect(result.current.overlayFor(2)?.layer).toBe('terrain');
  });

  it('undoes and redoes a stroke', async () => {
    const { result } = await mount();
    act(() => result.current.start());
    act(() => result.current.paintAt(2, 0, 0));
    act(() => result.current.paintAt(2, 1, 0));
    act(() => result.current.panel.onUndo());
    expect(result.current.labelsFor(2)?.cells.get('1,0')?.terrain).toBe('plain');
    act(() => result.current.panel.onRedo());
    expect(result.current.labelsFor(2)?.cells.get('1,0')?.terrain).toBe('ocean');
  });

  it('paints owners without touching terrain, and the reset clears only owners', async () => {
    const { result } = await mount();
    act(() => result.current.start());
    act(() => result.current.paintAt(2, 0, 0));
    act(() => result.current.paintAt(2, 0, 0)); // water
    act(() => result.current.panel.onLayerChange('owner'));
    act(() => result.current.panel.onOwnerChange('C'));
    act(() => result.current.paintAt(2, 0, 0));
    expect(result.current.labelsFor(2)?.cells.get('0,0')).toEqual({ q: 0, r: 0, terrain: 'ocean', owner: 'C' });
    act(() => result.current.panel.onStartOver());
    expect(result.current.labelsFor(2)?.cells.get('0,0')).toEqual({ q: 0, r: 0, terrain: 'ocean', owner: null });
  });

  it('keeps the draft out of the rules once painting stops, until it is saved', async () => {
    const { result } = await mount();
    act(() => result.current.start());
    act(() => result.current.paintAt(2, 0, 0));
    act(() => result.current.paintAt(2, 0, 0));
    act(() => result.current.stop());
    expect(result.current.labelsFor(2)).toBeNull();
  });

  it('saves the planet with the current art fingerprint, then re-reads', async () => {
    const { result } = await mount();
    act(() => result.current.start());
    act(() => result.current.paintAt(2, 0, 0));
    act(() => result.current.paintAt(2, 0, 0));
    await act(async () => result.current.panel.onSave());
    const save = rpc.mock.calls.find(([fn]) => fn === 'save_planet_cells');
    expect(save?.[1]).toMatchObject({
      p_planet_id: 'p2',
      p_map_key: 'quoron',
      p_source_fingerprint: terrainFingerprint(computed),
    });
    expect(save?.[1].p_cells).toContainEqual([0, 0, 'ocean', null]);
    expect(rpc.mock.calls.filter(([fn]) => fn === 'get_planet_cells')).toHaveLength(2);
    expect(result.current.panel.status?.tone).toBe('success');
  });

  it('shows a refused save as an error and keeps the draft', async () => {
    const { result } = await mount();
    rpc.mockImplementation(async (fn: string) =>
      fn === 'save_planet_cells'
        ? { data: null, error: { message: 'Only the host can paint planet cells.' } }
        : { data: [], error: null },
    );
    act(() => result.current.start());
    act(() => result.current.paintAt(2, 0, 0));
    act(() => result.current.paintAt(2, 0, 0));
    await act(async () => result.current.panel.onSave());
    expect(result.current.panel.status).toEqual({ tone: 'error', message: 'Only the host can paint planet cells.' });
    expect(result.current.labelsFor(2)?.cells.get('0,0')?.terrain).toBe('ocean');
  });

  it('flags labels painted on different art', async () => {
    const { result } = await mount(true, [savedRow('0,0,ocean,', '99:deadbeef')]);
    await waitFor(() => expect(result.current.labelsFor(2)).not.toBeNull());
    act(() => result.current.start());
    act(() => result.current.paintAt(2, 0, 0));
    expect(result.current.panel.artChanged).toBe(true);
    expect(result.current.panel.everSaved).toBe(true);
  });

  it('imports a file into the draft for matching art only, as one undoable step', async () => {
    const { result } = await mount();
    act(() => result.current.start());
    const seeded = seedLabels(computed, 'p2', 'quoron');
    const forThisArt = {
      ...seeded,
      cells: new Map([...seeded.cells, ['1,0', { q: 1, r: 0, terrain: 'snow' as const, owner: 'Z' }]]),
    };
    const otherArt = { ...seedLabels(computed, 'p0', 'acra_v9') };
    act(() => result.current.panel.onImport(exportLabelFile([forThisArt, otherArt])));
    expect(result.current.labelsFor(2)?.cells.get('1,0')).toEqual({ q: 1, r: 0, terrain: 'snow', owner: 'Z' });
    expect(result.current.panel.status?.message).toMatch(/Loaded 1 planet .* 1 skipped/);
    act(() => result.current.paintAt(2, 0, 0)); // select
    act(() => result.current.panel.onUndo());
    expect(result.current.labelsFor(2)?.cells.get('1,0')?.terrain).toBe('plain');
  });

  it('refuses a file that is not a label file', async () => {
    const { result } = await mount();
    act(() => result.current.start());
    act(() => result.current.panel.onImport('not json'));
    expect(result.current.panel.status?.tone).toBe('error');
  });
});
