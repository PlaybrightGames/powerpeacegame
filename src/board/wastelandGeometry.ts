/**
 * wastelandGeometry.ts — the shape of nuclear wasteland on a planet, for the charred overlay
 * (`WastelandOverlay`): which cells touch (one burnt area each), and each area's footprint — its
 * square in planet-local space, its cells' corners, and the rim around its outside.
 *
 * Pure: no three.js, no React.
 */
import { axialNeighbors, axialToWorld, type Axial } from '../lib/hex';
import { planetLayout } from '../lib/planetPresets';

const key = (c: Axial) => `${c.q},${c.r}`;

/** Group cells into touching areas, so each area gets its own texture at full detail. */
export function wastelandAreas(cells: readonly Axial[]): Axial[][] {
  const left = new Map(cells.map((c) => [key(c), c]));
  const out: Axial[][] = [];
  for (const start of cells) {
    if (!left.has(key(start))) continue;
    left.delete(key(start));
    const area: Axial[] = [start];
    for (let i = 0; i < area.length; i++) {
      for (const nb of axialNeighbors(area[i])) {
        const found = left.get(key(nb));
        if (found) {
          left.delete(key(nb));
          area.push(found);
        }
      }
    }
    out.push(area);
  }
  return out;
}

export interface Footprint {
  /** Local-space bounds of the drawn square (x and z), margin included. */
  minX: number;
  minZ: number;
  size: number;
  /** Each cell's centre and its corners, local space. */
  hexes: { cx: number; cz: number; corners: [number, number][] }[];
  /** The area's outer edges, as corner-to-corner segments, local space. */
  rim: [[number, number], [number, number]][];
  centre: [number, number];
}

export function wastelandFootprint(area: readonly Axial[], cellSize: number): Footprint {
  const layout = planetLayout(cellSize);
  const inArea = new Set(area.map(key));
  const hexes: Footprint['hexes'] = [];
  const rim: Footprint['rim'] = [];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, sx = 0, sz = 0;
  for (const c of area) {
    const w = axialToWorld(c, layout);
    sx += w.x;
    sz += w.z;
    const corners: [number, number][] = [];
    for (let k = 0; k < 6; k++) {
      const a = (Math.PI / 3) * k;
      const p: [number, number] = [w.x + cellSize * Math.cos(a), w.z + cellSize * Math.sin(a)];
      corners.push(p);
      minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
      minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]);
    }
    hexes.push({ cx: w.x, cz: w.z, corners });
    // An edge is on the rim when the cell across it is not wasteland.
    const nbs = axialNeighbors(c).map((n) => ({ n, w: axialToWorld(n, layout) }));
    for (let k = 0; k < 6; k++) {
      const a = (Math.PI / 3) * (k + 0.5);
      const ex = w.x + Math.sqrt(3) * cellSize * Math.cos(a);
      const ez = w.z + Math.sqrt(3) * cellSize * Math.sin(a);
      let across = nbs[0];
      for (const nb of nbs) {
        if (Math.hypot(nb.w.x - ex, nb.w.z - ez) < Math.hypot(across.w.x - ex, across.w.z - ez)) across = nb;
      }
      if (!inArea.has(key(across.n))) rim.push([corners[k], corners[(k + 1) % 6]]);
    }
  }
  const margin = cellSize * 0.6;
  const size = Math.max(maxX - minX, maxZ - minZ) + margin * 2;
  return {
    minX: (minX + maxX) / 2 - size / 2,
    minZ: (minZ + maxZ) / 2 - size / 2,
    size,
    hexes,
    rim,
    centre: [sx / area.length, sz / area.length],
  };
}
