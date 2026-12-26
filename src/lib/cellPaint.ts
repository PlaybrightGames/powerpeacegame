/**
 * cellPaint.ts — the operations behind the host's cell-painting tool, kept pure so they can be
 * tested without a board.
 *
 * A label set has two independent LAYERS — terrain and owner — and a brush paints exactly one of
 * them, so painting borders can never disturb the water the host already fixed, or the reverse.
 *
 *   - {@link paintCells}: stamp a value onto a disc of cells around the click.
 *   - {@link fillRegion}: the paint bucket — repaint every connected cell that currently shares
 *     the clicked cell's value. Draw a border ring in one nation's colour, then fill inside it.
 *   - {@link History}: undo / redo, because a fill on the wrong cell can repaint half a planet.
 */
import { axialNeighbors, hexesInRange, type Axial } from './hex';
import { DELETED_CELL, labelKey, seedLabels, type CellLabel, type CellTerrain, type LabelSet } from './cellLabels';
import type { PlanetMap } from './mapData';

/** Which half of a label a brush paints. */
export type PaintLayer = 'terrain' | 'owner';

/** What one stroke writes. An owner brush with `owner: null` makes land unclaimed. */
export type Brush =
  | { layer: 'terrain'; terrain: CellTerrain }
  | { layer: 'owner'; owner: string | null };

/** Largest brush the tool offers (a disc this many cells out from the click). */
export const MAX_BRUSH_RADIUS = 3;

/** The value a cell holds on one layer, as a comparable string. */
function valueOn(cell: CellLabel, layer: PaintLayer): string {
  return layer === 'terrain' ? cell.terrain : (cell.owner ?? '');
}

function paint(cell: CellLabel, brush: Brush): CellLabel {
  return brush.layer === 'terrain'
    ? { ...cell, terrain: brush.terrain }
    : { ...cell, owner: brush.owner };
}

function same(cell: CellLabel, brush: Brush): boolean {
  return brush.layer === 'terrain' ? cell.terrain === brush.terrain : cell.owner === brush.owner;
}

/** The cells a brush of `radius` covers around `center` (radius 0 = just that cell). */
export function brushCells(center: Axial, radius: number): Axial[] {
  const r = Math.max(0, Math.min(MAX_BRUSH_RADIUS, Math.floor(radius)));
  return hexesInRange(r, center);
}

/**
 * Paint `cells` with `brush`. Cells the set does not have (off the planet) are skipped. Returns
 * the SAME object when nothing changed, so a click that repaints a cell its own colour does not
 * become an undo step.
 */
export function paintCells(set: LabelSet, cells: readonly Axial[], brush: Brush): LabelSet {
  let next: Map<string, CellLabel> | null = null;
  for (const { q, r } of cells) {
    const key = labelKey(q, r);
    const cell = set.cells.get(key);
    if (!cell || same(cell, brush)) continue;
    next ??= new Map(set.cells);
    next.set(key, paint(cell, brush));
  }
  return next ? { ...set, cells: next } : set;
}

/**
 * Paint bucket: starting at `start`, repaint every cell reachable through neighbours that holds
 * the same value as `start` does on the brush's layer. Stops at any cell with a different value
 * and at the edge of the planet. Same-object return when nothing changed, as {@link paintCells}.
 */
export function fillRegion(set: LabelSet, start: Axial, brush: Brush): LabelSet {
  const first = set.cells.get(labelKey(start.q, start.r));
  if (!first || same(first, brush)) return set;
  const target = valueOn(first, brush.layer);
  const region: Axial[] = [];
  const seen = new Set<string>([labelKey(start.q, start.r)]);
  const queue: Axial[] = [start];
  while (queue.length > 0) {
    const at = queue.pop()!;
    region.push(at);
    for (const nb of axialNeighbors(at)) {
      const key = labelKey(nb.q, nb.r);
      if (seen.has(key)) continue;
      seen.add(key);
      const cell = set.cells.get(key);
      if (cell && valueOn(cell, brush.layer) === target) queue.push(nb);
    }
  }
  return paintCells(set, region, brush);
}

// ── Undo / redo ──────────────────────────────────────────────────────────────

/** How many steps back the tool remembers. A planet's set is a few hundred small objects. */
export const HISTORY_LIMIT = 100;

/** A value with its undo and redo stacks. */
export interface History<T> {
  past: readonly T[];
  present: T;
  future: readonly T[];
}

export function startHistory<T>(present: T): History<T> {
  return { past: [], present, future: [] };
}

/** Record a new present. Identical (same object) is not a step. Any new step clears redo. */
export function record<T>(h: History<T>, next: T): History<T> {
  if (next === h.present) return h;
  const past = [...h.past, h.present];
  return { past: past.slice(-HISTORY_LIMIT), present: next, future: [] };
}

export function undo<T>(h: History<T>): History<T> {
  if (h.past.length === 0) return h;
  return {
    past: h.past.slice(0, -1),
    present: h.past[h.past.length - 1],
    future: [h.present, ...h.future],
  };
}

export function redo<T>(h: History<T>): History<T> {
  if (h.future.length === 0) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
}

/**
 * Reset ONE layer and leave the other alone: terrain goes back to what `fromArt` (a fresh
 * {@link seedLabels} of the computed map) says; owners all become unclaimed. So "start the water
 * over" never wipes the borders, and "clear the borders" never touches the water.
 */
export function resetLayer(set: LabelSet, fromArt: LabelSet, layer: PaintLayer): LabelSet {
  const cells = new Map(set.cells);
  let changed = false;
  for (const [key, cell] of set.cells) {
    if (layer === 'terrain') {
      // A deleted cell stays deleted: removing a cell from the board is its own decision, and
      // "start the water over" should not quietly put the cells hanging off the edge back.
      if (cell.terrain === DELETED_CELL) continue;
      const art = fromArt.cells.get(key);
      if (art && art.terrain !== cell.terrain) {
        cells.set(key, { ...cell, terrain: art.terrain });
        changed = true;
      }
    } else if (cell.owner !== null) {
      cells.set(key, { ...cell, owner: null });
      changed = true;
    }
  }
  return changed ? { ...set, cells } : set;
}

/**
 * Where painting a planet starts: the art's own guess ({@link seedLabels}) with the host's saved
 * labels laid over it — every saved cell the map still has wins, every cell the map gained since
 * (new art) starts from the guess, and labels for cells the map lost are dropped.
 *
 * The draft is stamped with the CURRENT art's fingerprint, because that is the art it will be
 * saved against.
 */
export function startDraft(
  map: PlanetMap,
  planetId: string,
  mapKey: string,
  saved: LabelSet | null,
): LabelSet {
  const seed = seedLabels(map, planetId, mapKey);
  if (!saved) return seed;
  const cells = new Map(seed.cells);
  for (const [key, cell] of saved.cells) if (cells.has(key)) cells.set(key, cell);
  return { ...seed, cells };
}
