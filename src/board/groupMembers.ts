/**
 * groupMembers.ts — how a GROUP of Troops or Space Fighters is drawn. Pure: no React, no three.js.
 * Distances are world units, tuned at a 1.5 cell and scaled with the board's cell (`CELL_SCALE`).
 *
 * Founder, 2026-12-17: "instead of showing the x2 or x4 on groups of combat, it should actually just
 * show the actual number of pieces on the cell with some link between, like how it shows it before
 * they are grouped but adding a little linker". So a group of N is N models, close together round
 * the group's spot, joined by a thin line in the nation's colour — the line is what says "one piece"
 * where two separate Troops on a cell would stand apart with nothing between them.
 */
import { CELL_SCALE } from '../lib/planetPresets';

/** Space between two neighbouring members: a little under a Troops' width, so they read as a unit. */
export const MEMBER_SPACING = 0.42 * CELL_SCALE;

/** The smallest cluster, so two members still stand apart. */
export const MIN_CLUSTER = 0.24 * CELL_SCALE;

/**
 * Where each member of a group of `size` stands, as (x, z) from the group's spot: evenly round a
 * small ring, the first at the front. One member (a single unit) stands on the spot itself.
 */
export function memberOffsets(size: number): Array<readonly [number, number]> {
  const n = Math.max(1, Math.floor(size));
  if (n === 1) return [[0, 0]];
  const radius = Math.max(MIN_CLUSTER, MEMBER_SPACING / (2 * Math.sin(Math.PI / n)));
  return Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n;
    return [round(radius * Math.sin(a)), round(radius * Math.cos(a))] as const;
  });
}

/**
 * The linker: a line through the members at height `y`, member to member. Two members are one
 * segment; three or more close into a loop. Empty for a single unit, which has nothing to link.
 */
export function linkPoints(offsets: ReadonlyArray<readonly [number, number]>, y: number): Array<[number, number, number]> {
  if (offsets.length < 2) return [];
  const points = offsets.map(([x, z]) => [x, y, z] as [number, number, number]);
  if (offsets.length > 2) points.push([...points[0]] as [number, number, number]);
  return points;
}

function round(v: number): number {
  return Math.round(v * 1e6) / 1e6;
}
