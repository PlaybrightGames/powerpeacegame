import { describe, it, expect } from 'vitest';
import {
  HISTORY_LIMIT,
  MAX_BRUSH_RADIUS,
  brushCells,
  fillRegion,
  paintCells,
  record,
  redo,
  resetLayer,
  startDraft,
  startHistory,
  undo,
} from './cellPaint';
import { DELETED_CELL, labelKey, seedLabels, terrainFingerprint, type LabelSet } from './cellLabels';
import { loadPlanetMap } from './mapData';
import { hexesInRange } from './hex';

function disc(radius = 3): LabelSet {
  const map = loadPlanetMap({
    planetId: 'p0',
    tiles: hexesInRange(radius).map((c) => ({ q: c.q, r: c.r, height: 1, layer: 1, type: 'plain' as const })),
  });
  return seedLabels(map, 'p0', 'k');
}

const at = (set: LabelSet, q: number, r: number) => set.cells.get(labelKey(q, r))!;

describe('brushCells', () => {
  it('is just the clicked cell at radius 0, and a full disc beyond that', () => {
    expect(brushCells({ q: 2, r: -1 }, 0)).toEqual([{ q: 2, r: -1 }]);
    expect(brushCells({ q: 0, r: 0 }, 1)).toHaveLength(7);
    expect(brushCells({ q: 0, r: 0 }, 2)).toHaveLength(19);
  });

  it('clamps a radius outside what the tool offers', () => {
    expect(brushCells({ q: 0, r: 0 }, -4)).toHaveLength(1);
    expect(brushCells({ q: 0, r: 0 }, 99)).toHaveLength(hexesInRange(MAX_BRUSH_RADIUS).length);
  });
});

describe('paintCells', () => {
  it('paints terrain without touching owners, and owners without touching terrain', () => {
    const owned = paintCells(disc(), [{ q: 0, r: 0 }], { layer: 'owner', owner: 'A' });
    const watered = paintCells(owned, [{ q: 0, r: 0 }], { layer: 'terrain', terrain: 'ocean' });
    expect(at(watered, 0, 0)).toEqual({ q: 0, r: 0, terrain: 'ocean', owner: 'A' });
    const unclaimed = paintCells(watered, [{ q: 0, r: 0 }], { layer: 'owner', owner: null });
    expect(at(unclaimed, 0, 0)).toEqual({ q: 0, r: 0, terrain: 'ocean', owner: null });
  });

  it('skips cells off the planet', () => {
    const set = disc(1);
    const painted = paintCells(set, [{ q: 9, r: 9 }, { q: 0, r: 0 }], { layer: 'owner', owner: 'B' });
    expect(painted.cells.size).toBe(set.cells.size);
    expect(painted.cells.has('9,9')).toBe(false);
  });

  it('returns the same set when nothing changed, so it is not an undo step', () => {
    const set = disc();
    expect(paintCells(set, [{ q: 0, r: 0 }], { layer: 'terrain', terrain: 'plain' })).toBe(set);
  });

  it('never edits the set it was given', () => {
    const set = disc();
    paintCells(set, [{ q: 0, r: 0 }], { layer: 'terrain', terrain: 'ocean' });
    expect(at(set, 0, 0).terrain).toBe('plain');
  });
});

describe('fillRegion', () => {
  it('fills only inside a border ring — draw the border, then bucket the middle', () => {
    // Ring of radius 2 owned by A; inside is unclaimed, and so is everything outside the ring.
    let set = disc(3);
    set = paintCells(
      set,
      hexesInRange(2).filter((c) => Math.max(Math.abs(c.q), Math.abs(c.r), Math.abs(-c.q - c.r)) === 2),
      { layer: 'owner', owner: 'A' },
    );
    const filled = fillRegion(set, { q: 0, r: 0 }, { layer: 'owner', owner: 'A' });
    for (const c of hexesInRange(2)) expect(at(filled, c.q, c.r).owner).toBe('A');
    // The outer rim (radius 3) was outside the ring, so it stays unclaimed.
    expect(at(filled, 3, 0).owner).toBeNull();
  });

  it('fills a terrain region and stops at a different terrain', () => {
    let set = paintCells(disc(3), [{ q: 0, r: 0 }, { q: 1, r: 0 }], { layer: 'terrain', terrain: 'ocean' });
    set = fillRegion(set, { q: 0, r: 0 }, { layer: 'terrain', terrain: 'swamp' });
    expect(at(set, 0, 0).terrain).toBe('swamp');
    expect(at(set, 1, 0).terrain).toBe('swamp');
    expect(at(set, 2, 0).terrain).toBe('plain');
  });

  it('does nothing (same set) when the clicked cell already holds the value, or is off the planet', () => {
    const set = disc();
    expect(fillRegion(set, { q: 0, r: 0 }, { layer: 'terrain', terrain: 'plain' })).toBe(set);
    expect(fillRegion(set, { q: 9, r: 9 }, { layer: 'terrain', terrain: 'ocean' })).toBe(set);
  });
});

describe('History', () => {
  it('undoes and redoes in order, and a new step clears redo', () => {
    let h = startHistory(0);
    h = record(h, 1);
    h = record(h, 2);
    h = undo(h);
    expect(h.present).toBe(1);
    h = redo(h);
    expect(h.present).toBe(2);
    // Step back to 1, then paint something new: the old "2" is gone from redo.
    h = record(undo(h), 5);
    expect(h.future).toEqual([]);
    h = undo(h);
    expect(h.present).toBe(1);
    expect(redo(h).present).toBe(5);
  });

  it('does not record a step that changed nothing', () => {
    const h = startHistory({ a: 1 });
    expect(record(h, h.present)).toBe(h);
  });

  it('undo and redo with nothing to do are no-ops', () => {
    const h = startHistory(1);
    expect(undo(h)).toBe(h);
    expect(redo(h)).toBe(h);
  });

  it('remembers at most HISTORY_LIMIT steps', () => {
    let h = startHistory(0);
    for (let i = 1; i <= HISTORY_LIMIT + 20; i++) h = record(h, i);
    expect(h.past).toHaveLength(HISTORY_LIMIT);
    expect(h.past[0]).toBe(20);
  });
});

describe('resetLayer', () => {
  it('puts terrain back to the art without touching owners', () => {
    const art = disc(1);
    let set = paintCells(art, [{ q: 0, r: 0 }], { layer: 'terrain', terrain: 'ocean' });
    set = paintCells(set, [{ q: 0, r: 0 }], { layer: 'owner', owner: 'A' });
    const reset = resetLayer(set, art, 'terrain');
    expect(at(reset, 0, 0)).toEqual({ q: 0, r: 0, terrain: 'plain', owner: 'A' });
  });

  it('keeps deleted cells deleted — "start the water over" does not put them back', () => {
    const art = disc(1);
    let set = paintCells(art, [{ q: 1, r: 0 }], { layer: 'terrain', terrain: DELETED_CELL });
    set = paintCells(set, [{ q: 0, r: 0 }], { layer: 'terrain', terrain: 'ocean' });
    const reset = resetLayer(set, art, 'terrain');
    expect(at(reset, 1, 0).terrain).toBe(DELETED_CELL);
    expect(at(reset, 0, 0).terrain).toBe('plain');
  });

  it('a deleted cell comes back by painting a terrain on it, and undo restores it too', () => {
    const art = disc(1);
    const deleted = paintCells(art, [{ q: 1, r: 0 }], { layer: 'terrain', terrain: DELETED_CELL });
    expect(at(paintCells(deleted, [{ q: 1, r: 0 }], { layer: 'terrain', terrain: 'hill' }), 1, 0).terrain).toBe('hill');
    const h = undo(record(startHistory(art), deleted));
    expect(at(h.present, 1, 0).terrain).toBe('plain');
  });

  it('clears every owner without touching terrain', () => {
    const art = disc(1);
    let set = paintCells(art, [{ q: 0, r: 0 }], { layer: 'terrain', terrain: 'ocean' });
    set = paintCells(set, [{ q: 0, r: 0 }, { q: 1, r: 0 }], { layer: 'owner', owner: 'B' });
    const reset = resetLayer(set, art, 'owner');
    expect(at(reset, 0, 0)).toEqual({ q: 0, r: 0, terrain: 'ocean', owner: null });
    expect(at(reset, 1, 0).owner).toBeNull();
  });

  it('returns the same set when there was nothing to reset', () => {
    const art = disc(1);
    expect(resetLayer(art, art, 'terrain')).toBe(art);
    expect(resetLayer(art, art, 'owner')).toBe(art);
  });
});

describe('startDraft', () => {
  const mapOf = (radius: number, type: 'plain' | 'desert' = 'plain') =>
    loadPlanetMap({
      planetId: 'p0',
      tiles: hexesInRange(radius).map((c) => ({ q: c.q, r: c.r, height: 1, layer: 1, type })),
    });

  it('starts from the art when nothing was saved', () => {
    const map = mapOf(1);
    const draft = startDraft(map, 'p0', 'k', null);
    expect(draft.cells.size).toBe(7);
    expect(at(draft, 0, 0)).toEqual({ q: 0, r: 0, terrain: 'plain', owner: null });
  });

  it('keeps every saved cell the map still has, guesses the new ones, drops the lost ones', () => {
    const saved: LabelSet = {
      planetId: 'p0',
      mapKey: 'k',
      sourceFingerprint: 'old-art',
      cells: new Map([
        ['0,0', { q: 0, r: 0, terrain: 'ocean', owner: 'A' }],
        ['9,9', { q: 9, r: 9, terrain: 'snow', owner: 'B' }],
      ]),
    };
    const map = mapOf(1, 'desert');
    const draft = startDraft(map, 'p0', 'k', saved);
    expect(at(draft, 0, 0)).toEqual({ q: 0, r: 0, terrain: 'ocean', owner: 'A' });
    expect(at(draft, 1, 0).terrain).toBe('desert');
    expect(draft.cells.has('9,9')).toBe(false);
    expect(draft.cells.size).toBe(7);
  });

  it('is stamped with the art it will be saved against, not the art it was painted on', () => {
    const map = mapOf(1);
    const saved: LabelSet = { planetId: 'p0', mapKey: 'k', sourceFingerprint: 'old-art', cells: new Map() };
    expect(startDraft(map, 'p0', 'k', saved).sourceFingerprint).toBe(terrainFingerprint(map));
  });
});
