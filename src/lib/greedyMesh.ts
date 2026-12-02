/**
 * greedyMesh.ts — merge a grid of unit cells into as few rectangles as possible.
 *
 * Minecraft exports write ONE QUAD PER BLOCK FACE. A flat plain of 400 grass blocks arrives as 400
 * separate quads describing what is geometrically a single rectangle, which is why the test planets
 * carry 9.4M and 23.9M triangles. Merging coplanar, same-material, same-facing faces is the standard
 * voxel-engine fix ("greedy meshing") and it is **lossless**: identical silhouette, identical
 * surface, just an honest number of polygons. Measured on the shipped art it removes 85–89% of them.
 *
 * This is the pure core — a set of integer cells in, rectangles out — so the algorithm is testable
 * without any glTF plumbing. `tools/optimize-planet-glb.ts` groups faces into planes and feeds each
 * plane through here.
 *
 * The algorithm is the classic one: walk cells in row-major order; from each unmapped cell extend
 * as far as possible along +v, then grow that strip along +u for as long as every cell of the next
 * row is free. Greedy is not provably minimal, but it is linear, deterministic, and gets within a
 * few percent of optimal on terrain — where regions are broad and blobby rather than adversarial.
 *
 * Pure: no three.js, no React, no `Date.now()`.
 */

/** A merged rectangle: `u`/`v` are its low corner, `du`/`dv` its size in cells (≥ 1). */
export interface Rect {
  u: number;
  v: number;
  du: number;
  dv: number;
}

/** Pack a cell into one integer so the working set is a `Set<number>` rather than a `Set<string>`. */
const key = (u: number, v: number): number => (u + 32768) * 65536 + (v + 32768);

/**
 * Merge unit cells into rectangles covering exactly the same area.
 *
 * @param cells integer `[u, v]` cell coordinates; duplicates are ignored.
 * @returns rectangles that tile the input exactly — no gaps, no overlaps, nothing added.
 */
export function mergeCells(cells: Iterable<readonly [number, number]>): Rect[] {
  const remaining = new Set<number>();
  for (const [u, v] of cells) remaining.add(key(u, v));
  if (remaining.size === 0) return [];

  // Row-major order makes the sweep deterministic: the same input always yields the same
  // rectangles, so a re-run of the build produces a byte-identical mesh.
  const ordered = [...remaining].sort((a, b) => a - b);

  const rects: Rect[] = [];
  for (const start of ordered) {
    if (!remaining.has(start)) continue;
    const u = Math.floor(start / 65536) - 32768;
    const v = (start % 65536) - 32768;

    // Widen along v while cells are free.
    let dv = 1;
    while (remaining.has(key(u, v + dv))) dv++;

    // Then grow along u, but only by WHOLE rows — a partial row would leave a notch.
    let du = 1;
    for (;;) {
      let full = true;
      for (let k = 0; k < dv; k++) {
        if (!remaining.has(key(u + du, v + k))) {
          full = false;
          break;
        }
      }
      if (!full) break;
      du++;
    }

    for (let a = 0; a < du; a++) for (let b = 0; b < dv; b++) remaining.delete(key(u + a, v + b));
    rects.push({ u, v, du, dv });
  }
  return rects;
}
