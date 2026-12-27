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
  FLIGHT_ALTITUDE,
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
/** One corner through a node's world matrix. */
const apply = (m: Mat, p: number[]): number[] =>
  [0, 1, 2].map((i) => m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i]);

/**
 * Authored extents of one model in all three axes, every node transform applied (a stray parent
 * scale is real).
 *
 * All three, not just height: the placement preview frames a SQUARE box sized by the tallest piece
 * (`previewFit.ts`), which only holds every piece if the tallest is also the largest across. That
 * is a fact about the art, so it is measured here rather than assumed there.
 */
function authoredSize(path: string): { x: number; y: number; z: number } {
  const g = glbJson(path) as unknown as {
    nodes: Record<string, unknown>[];
    meshes: { primitives: { attributes: Record<string, number> }[] }[];
    accessors: { min?: number[]; max?: number[] }[];
    scenes: { nodes: number[] }[];
    scene?: number;
  };
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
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
              const corner = apply(world, [cx, cy, cz]);
              for (const i of [0, 1, 2]) {
                lo[i] = Math.min(lo[i], corner[i]);
                hi[i] = Math.max(hi[i], corner[i]);
              }
            }
          }
        }
      }
    }
    for (const child of (node.children as number[]) ?? []) walk(child, world);
  };
  for (const root of g.scenes[g.scene ?? 0].nodes) walk(root, IDENTITY);
  const span = (i: number): number => (Number.isFinite(hi[i]) ? hi[i] - lo[i] : 0);
  return { x: span(0), y: span(1), z: span(2) };
}

const measured = readdirSync(PIECES_DIR)
  .filter((f) => f.endsWith('.glb'))
  .map((file) => {
    const size = authoredSize(join(PIECES_DIR, file));
    return { file, authored: size.y, size };
  })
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

  it('leaves an empty gap two buildings tall over the tallest piece (founder, 2026-12-26)', () => {
    const worldHeight = measured[0].authored * PIECE_WORLD_SCALE;
    // 1.99, not 2: the recorded tallest height is rounded to two decimals (143.04 against 143.045).
    expect(AIR_CRUISE_ALTITUDE - worldHeight).toBeGreaterThan(1.99 * worldHeight);
  });

  it('flies between planets higher than over one, so a craft leaving never dips', () => {
    expect(FLIGHT_ALTITUDE).toBeGreaterThan(AIR_CRUISE_ALTITUDE);
  });

  it('keeps the recorded tallest-piece height honest', () => {
    // If this fails, the art changed: re-measure and update TALLEST_PIECE_AUTHORED_HEIGHT.
    expect(measured[0].authored).toBeCloseTo(TALLEST_PIECE_AUTHORED_HEIGHT, 0);
  });
});

/**
 * The placement preview frames one square box sized by the tallest piece, and draws every piece at
 * the one shared scale inside it. That only works while the tallest piece is also the biggest in
 * every other direction — otherwise some wider, shorter piece hangs out of the sides.
 *
 * Measured here rather than asserted in `previewFit.test.ts`, because it is a claim about the
 * shipped `.glb` files: new art that breaks it should fail the moment it lands.
 */
describe('the preview frame holds every piece in the pack', () => {
  it('has no piece wider or deeper than the tallest one is tall', () => {
    const side = measured[0].authored;
    for (const m of measured) {
      expect(Math.max(m.size.x, m.size.z), `${m.file} overflows the preview frame`).toBeLessThanOrEqual(side);
    }
  });

  it('measures all three axes, so the check above is not comparing zeroes', () => {
    for (const m of measured) {
      expect(m.size.x).toBeGreaterThan(0);
      expect(m.size.z).toBeGreaterThan(0);
    }
  });
});
