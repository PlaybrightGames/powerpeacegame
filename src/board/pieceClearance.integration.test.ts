/**
 * A flyer must cruise ABOVE everything standing on the ground.
 *
 * The founder's rule for flight altitude (2026-11-29): "as long as it is higher than each mountain
 * and building its fine". Mountains look after themselves — a flight's lift is measured from the
 * ground directly below it. Buildings do not, so this measures the SHIPPED ART and fails if the
 * tallest piece has grown past the cruise. The Tier IV Factory once stood 2.43 units tall against a
 * 2.40 cruise, and craft flew a whisker under its roof.
 *
 * Reads the real `.glb` files, so new or re-exported art is checked the moment it lands.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  AIR_CRUISE_ALTITUDE,
  PIECE_WORLD_SCALE,
  TALLEST_PIECE_AUTHORED_HEIGHT,
} from './pieceScale';

const PIECES_DIR = join(process.cwd(), 'public/packs/base/pieces');

type Mat = number[];
const IDENTITY: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** The glTF JSON chunk of a binary .glb. */
function glbJson(path: string): Record<string, never[] & Record<string, unknown>[]> {
  const buf = readFileSync(path);
  const jsonLength = buf.readUInt32LE(12);
  return JSON.parse(buf.subarray(20, 20 + jsonLength).toString('utf8'));
}

/** A node's local transform, from either an explicit matrix or TRS. */
function localMatrix(node: Record<string, unknown>): Mat {
  if (Array.isArray(node.matrix)) return node.matrix as Mat;
  const [tx, ty, tz] = (node.translation as number[]) ?? [0, 0, 0];
  const [sx, sy, sz] = (node.scale as number[]) ?? [1, 1, 1];
  const [x, y, z, w] = (node.rotation as number[]) ?? [0, 0, 0, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

const multiply = (a: Mat, b: Mat): Mat => {
  const out = new Array(16).fill(0) as Mat;
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      for (let k = 0; k < 4; k += 1) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    }
  }
  return out;
};
const applyY = (m: Mat, p: number[]): number => m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];

/** Authored height of one model, every node transform applied (a stray parent scale is real). */
function authoredHeight(path: string): number {
  const g = glbJson(path) as unknown as {
    nodes: Record<string, unknown>[];
    meshes: { primitives: { attributes: Record<string, number> }[] }[];
    accessors: { min?: number[]; max?: number[] }[];
    scenes: { nodes: number[] }[];
    scene?: number;
  };
  let lo = Infinity;
  let hi = -Infinity;
  const walk = (index: number, parent: Mat): void => {
    const node = g.nodes[index];
    const world = multiply(parent, localMatrix(node));
    if (typeof node.mesh === 'number') {
      for (const prim of g.meshes[node.mesh].primitives) {
        const acc = g.accessors[prim.attributes.POSITION];
        if (!acc?.min || !acc?.max) continue;
        // Every corner of the accessor's box, since a rotation can tip it over.
        for (const cx of [acc.min[0], acc.max[0]]) {
          for (const cy of [acc.min[1], acc.max[1]]) {
            for (const cz of [acc.min[2], acc.max[2]]) {
              const y = applyY(world, [cx, cy, cz]);
              lo = Math.min(lo, y);
              hi = Math.max(hi, y);
            }
          }
        }
      }
    }
    for (const child of (node.children as number[]) ?? []) walk(child, world);
  };
  for (const root of g.scenes[g.scene ?? 0].nodes) walk(root, IDENTITY);
  return Number.isFinite(hi) ? hi - lo : 0;
}

const measured = readdirSync(PIECES_DIR)
  .filter((f) => f.endsWith('.glb'))
  .map((file) => ({ file, authored: authoredHeight(join(PIECES_DIR, file)) }))
  .sort((a, b) => b.authored - a.authored);

describe('a flyer clears everything on the ground', () => {
  it('measures the shipped art rather than trusting a number in the source', () => {
    expect(measured.length).toBeGreaterThan(5);
    for (const m of measured) expect(m.authored).toBeGreaterThan(0);
  });

  it('cruises above the TALLEST piece in the pack, with room to spare', () => {
    const tallest = measured[0];
    const worldHeight = tallest.authored * PIECE_WORLD_SCALE;
    expect(AIR_CRUISE_ALTITUDE).toBeGreaterThan(worldHeight);
    // Not merely a hair over it: new art should not need a code change to stay clear.
    expect(AIR_CRUISE_ALTITUDE / worldHeight).toBeGreaterThan(1.25);
  });

  it('keeps the recorded tallest-piece height honest', () => {
    // If this fails, the art changed: re-measure and update TALLEST_PIECE_AUTHORED_HEIGHT.
    expect(measured[0].authored).toBeCloseTo(TALLEST_PIECE_AUTHORED_HEIGHT, 0);
  });
});
