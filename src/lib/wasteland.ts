/**
 * wasteland.ts — nuclear wasteland on the board's rules map (Nuclear Warhead, founder 2026-12-25).
 *
 * A Nuclear Warhead aimed at a planet's ground leaves the 7 cells of its blast as wasteland for the
 * rest of the game (`nuclear_wasteland`, written by the server's `resolve_strikes`). Nothing is
 * built, placed, driven, sailed, landed or stopped there; a flyer may only pass over.
 *
 * The board learns that from ONE flag on the tile (`MapTile.wasteland`), set here, so every rule that
 * already reads a tile — the pathfinder, the stop check, the build check, the drop-off pickers —
 * reads it without a second lookup to forget. The server enforces the same rules itself
 * (`cell_taken_refusal`, `route_dest_refusal`); this only keeps the board from offering what it
 * would refuse.
 *
 * Pure: no React, no fetch.
 */
import type { MapTile, PlanetMap } from './mapData';
import type { Axial } from './hex';
import type { MissileStrike } from '../types';
import { NUCLEAR_WARHEAD_TYPE } from './combat';

/** One `nuclear_wasteland` row, as the board reads it. */
export interface WastelandCell {
  planet_id: string;
  q: number;
  r: number;
}

/** What a player is told when they try to stop, land or build on wasteland. */
export const WASTELAND_REFUSAL = '☢ That cell is nuclear wasteland: nothing can stop, land or be built there.';

const cellKey = (q: number, r: number): string => `${q},${r}`;

/**
 * Will this strike leave wasteland when it lands? A Nuclear Warhead aimed at a planet's GROUND. Aimed
 * at the air it hits only flyers (the level rule), and open space is never wasteland — the server's
 * `resolve_strikes` decides the same way.
 */
export function leavesWasteland(strike: Partial<Pick<MissileStrike, 'missile_type' | 'planet_id' | 'level'>>): boolean {
  return strike.missile_type === NUCLEAR_WARHEAD_TYPE && !!strike.planet_id && (strike.level ?? 'ground') === 'ground';
}

/** The wasteland cells of one planet. */
export function wastelandOn(cells: readonly WastelandCell[], planetId: string | null | undefined): Axial[] {
  if (!planetId) return [];
  return cells.filter((c) => c.planet_id === planetId).map((c) => ({ q: c.q, r: c.r }));
}

/**
 * `map` with every one of `cells` that is on it flagged `wasteland`. Returns `map` itself when none
 * are, so a planet without wasteland keeps its identity (and everything memoised on it).
 */
export function withWasteland(map: PlanetMap, cells: readonly Axial[]): PlanetMap {
  const marked = new Set<string>();
  for (const c of cells) if (map.tileAt(c.q, c.r)) marked.add(cellKey(c.q, c.r));
  if (marked.size === 0) return map;
  const index = new Map<string, MapTile>();
  const tiles = map.tiles.map((t) => {
    const tile = marked.has(cellKey(t.q, t.r)) ? { ...t, wasteland: true } : t;
    index.set(cellKey(t.q, t.r), tile);
    return tile;
  });
  return { planetId: map.planetId, tiles, tileAt: (q, r) => index.get(cellKey(q, r)) };
}
