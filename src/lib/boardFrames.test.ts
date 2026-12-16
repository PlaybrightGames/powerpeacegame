/**
 * boardFrames — the client's half of the board geometry the server's B1 migration mirrors.
 *
 * Every expected number below is an anchor from `MILITARY_GEOMETRY.md` §4.3: values BOTH the
 * client code and the SQL bodies produced when the spec was verified. These tests hold the client
 * to them without a database; `boardGeometry.parity.test.ts` holds the two sides to each other.
 */
import { describe, it, expect } from 'vitest';
import { boardFrames, type FramePlanet } from './boardFrames';
import { worldToAxial } from './hex';

/** The live layout: p0 Acra slot 0 · p1 Magister 1 · p2 Quoron 2 · p3 Moon Zy 3. */
function planets(dirs: Partial<Record<'p0' | 'p1' | 'p2' | 'p3', string>> = {}): FramePlanet[] {
  return (['p0', 'p1', 'p2', 'p3'] as const).map((id, slot) => ({
    planet_id: id,
    slot,
    spin_direction: dirs[id] ?? 'counterclockwise',
  }));
}

const ccw = boardFrames(planets());
const cw = boardFrames(planets({ p0: 'clockwise', p1: 'clockwise', p2: 'clockwise', p3: 'clockwise' }));

function expectXZ(got: { x: number; z: number }, x: number, z: number, digits = 8) {
  expect(got.x).toBeCloseTo(x, digits);
  expect(got.z).toBeCloseTo(z, digits);
}

describe('G1 — the constants the server pins', () => {
  it('cell size 1.5, one cell of distance 1.5·√3', () => {
    expect(ccw.layout).toEqual({ orientation: 'flat', size: 1.5 });
    expect(ccw.cellSpan).toBeCloseTo(2.598076211353316, 15);
  });

  it('a planet is the 397 cells within 11 rings of its centre', () => {
    let n = 0;
    for (let q = -12; q <= 12; q += 1) for (let r = -12; r <= 12; r += 1) if (ccw.isPlanetCell(q, r)) n += 1;
    expect(n).toBe(397);
    expect(ccw.isPlanetCell(11, 0)).toBe(true);
    expect(ccw.isPlanetCell(12, 0)).toBe(false);
  });
});

describe('G2 — hex ⇄ XZ', () => {
  it('a cell centre in its own frame', () => {
    expectXZ(ccw.hexXZ(1, 0), 2.25, 1.299038106);
    expectXZ(ccw.hexXZ(0, 1), 0, 2.598076211);
    expectXZ(ccw.hexXZ(4, -2), 9, 0);
    expectXZ(ccw.hexXZ(11, 0), 24.75, 14.289419162);
    expect(Math.hypot(ccw.hexXZ(11, 0).x, ccw.hexXZ(11, 0).z)).toBeCloseTo(28.578838325, 8);
    expectXZ(ccw.hexXZ(3, 5), 6.75, 16.887495374);
    expectXZ(ccw.hexXZ(-7, 2), -15.75, -3.897114317);
    expectXZ(ccw.hexXZ(-5, 7), -11.25, 11.691342951);
    expectXZ(ccw.hexXZ(3, -2), 6.75, -1.299038106);
  });

  it('a point to the open-space cell holding it', () => {
    const at = (x: number, z: number) => ccw.xzCell(null, { x, z }, 0);
    expect(at(0, -37.5)).toEqual({ q: 0, r: -14 });
    expect(at(2.3, 1.2)).toEqual({ q: 1, r: 0 });
    expect(at(-10.1, 4.4)).toEqual({ q: -5, r: 4 });
    expect(at(74.9, -74.9)).toEqual({ q: 33, r: -45 });
    expect(at(10, 20)).toEqual({ q: 4, r: 6 });
    expect(at(-37.5, -37.5)).toEqual({ q: -17, r: -6 });
    expect(at(1.2, 0.3)).toEqual({ q: 0, r: 0 });
    expect(at(0.75, 0.65)).toEqual({ q: 0, r: 0 });
    expect(at(-38.25, -22.083647797)).toEqual({ q: -17, r: 0 });
  });

  it('rounds half toward +∞ like Math.round, which the server reproduces with board_js_round', () => {
    // 0.49999999999999994 must round DOWN (a naive floor(v + 0.5) rounds it up).
    expect(worldToAxial({ x: 0, z: 0 }, ccw.layout)).toEqual({ q: 0, r: 0 });
    expect(Math.round(2.5)).toBe(3);
    expect(Math.round(-2.5)).toBe(-2);
    expect(Math.round(0.49999999999999994)).toBe(0);
  });
});

describe('G4 — cell → world at a game time', () => {
  it('turns a planet cell with its planet', () => {
    expectXZ(ccw.cellXZ('p0', 4, -2, 0), -28.5, -37.5);
    expectXZ(cw.cellXZ('p0', 4, -2, 0), -28.5, -37.5);
    expectXZ(ccw.cellXZ('p0', 4, -2, 2.5), -37.5, -46.5);
    expectXZ(cw.cellXZ('p0', 4, -2, 2.5), -37.5, -28.5);
    expectXZ(cw.cellXZ('p1', 4, -2, 2.5), 37.5, -28.5);
    expectXZ(ccw.cellXZ('p1', 11, 0, 1.25), 65.105038023, -44.896747645);
    expectXZ(cw.cellXZ('p2', -11, 11, 7.3), -20.221259645, 60.263899748);
    expectXZ(ccw.cellXZ('p2', 3, 5, 3692.25), -19.764485078, 33.474890006);
    expectXZ(ccw.cellXZ('p3', 0, -11, 3692.4163), 8.960673322, 35.997724139);
    expectXZ(cw.cellXZ('p3', -7, 2, 15.9), 48.709986552, 49.229714468);
  });

  it('comes back to the same place every cycle (one turn per 10 intervals)', () => {
    expectXZ(ccw.cellXZ('p1', 3, -2, 3692), 38.350406057, -44.321056336);
    expectXZ(ccw.cellXZ('p1', 3, -2, 3692.25), 37.272887848, -44.37011063);
    expectXZ(ccw.cellXZ('p1', 3, -2, 3697), 36.649593943, -30.678943664);
    expectXZ(ccw.cellXZ('p1', 3, -2, 3702), 38.350406057, -44.321056336);
    expectXZ(cw.cellXZ('p1', 3, -2, 3692), 40.821323367, -31.481793366);
    expectXZ(ccw.cellXZ('p3', 4, -2, 3701.924654), 40.683102, 29.081695, 5);
  });

  it('never moves an open-space cell', () => {
    expectXZ(ccw.cellXZ(null, 0, 0, 3692), 0, 0);
    expectXZ(ccw.cellXZ(null, 10, -5, 1), 22.5, 0);
    expectXZ(ccw.cellXZ(null, -10, 3, 7), -22.5, -5.196152423);
    expectXZ(ccw.cellXZ(null, 0, 28, 0), 0, 72.746133918);
    expectXZ(ccw.cellXZ(null, 33, -16, 0), 74.25, 1.299038106);
    expectXZ(ccw.cellXZ(null, 29, -1, 0), 65.25, 35.074028853);
    expectXZ(ccw.cellXZ(null, 0, -14, 0), 0, -36.373066959);
  });

  it('knows which cells are open space: in the box, off every disc', () => {
    expect(ccw.isSpaceCell(0, 0)).toBe(true);
    expect(ccw.isSpaceCell(10, -5)).toBe(true);
    expect(ccw.isSpaceCell(-10, 3)).toBe(true);
    expect(ccw.isSpaceCell(-20, 3)).toBe(false); // inside Acra
    expect(ccw.isSpaceCell(0, 28)).toBe(true);
    expect(ccw.isSpaceCell(0, -29)).toBe(false); // off the board
    expect(ccw.isSpaceCell(33, -16)).toBe(true);
    expect(ccw.isSpaceCell(-17, 0)).toBe(false);
    expect(ccw.isSpaceCell(29, -1)).toBe(true);
    expect(ccw.isSpaceCell(0, -14)).toBe(true);
  });

  it('has 2509 open-space cells, q in [−33, 33] and r in [−45, 45]', () => {
    let n = 0;
    let qMin = Infinity, qMax = -Infinity, rMin = Infinity, rMax = -Infinity;
    for (let q = -40; q <= 40; q += 1) {
      for (let r = -50; r <= 50; r += 1) {
        if (!ccw.isSpaceCell(q, r)) continue;
        n += 1;
        qMin = Math.min(qMin, q); qMax = Math.max(qMax, q);
        rMin = Math.min(rMin, r); rMax = Math.max(rMax, r);
      }
    }
    expect(n).toBe(2509);
    expect([qMin, qMax, rMin, rMax]).toEqual([-33, 33, -45, 45]);
  });

  it('answers the origin for a planet that is not on the board (the server raises instead)', () => {
    expect(ccw.cellXZ('nowhere', 1, 1, 0)).toEqual({ x: 0, z: 0 });
    expect(ccw.angleAt('nowhere', 0)).toBeNull();
    expect(boardFrames([{ planet_id: 'px', slot: 7 }]).cellXZ('px', 0, 0, 0)).toEqual({ x: 0, z: 0 });
  });
});

describe('G5 — world → cell', () => {
  it('the cell of a given frame a point falls in', () => {
    expect(ccw.xzCell('p0', { x: -30, z: -40 }, 0)).toEqual({ q: 3, r: -2 });
    expect(ccw.xzCell('p0', { x: -30, z: -40 }, 2.5)).toEqual({ q: 1, r: 2 });
    expect(cw.xzCell('p0', { x: -30, z: -40 }, 2.5)).toEqual({ q: -1, r: -2 });
    expect(cw.xzCell('p3', { x: 40, z: 30 }, 6.1)).toEqual({ q: 1, r: 2 });
    expect(ccw.xzCell('nowhere', { x: 0, z: 0 }, 0)).toBeNull();
  });

  it('the cell under a point, in whichever frame holds it', () => {
    expect(ccw.cellUnder({ x: -30, z: -40 }, 2.5)).toEqual({ planetId: 'p0', q: 1, r: 2 });
    expect(ccw.cellUnder({ x: -37.5, z: -12.6 }, 2.5)).toEqual({ planetId: 'p0', q: -11, r: 6 }); // 24.9 from the centre
    expect(ccw.cellUnder({ x: -37.5, z: -12.4 }, 2.5)).toEqual({ planetId: null, q: -17, r: 4 }); // 25.1: open space
    expect(ccw.cellUnder({ x: -11, z: -37.5 }, 2.5)).toEqual({ planetId: null, q: -5, r: -12 });
    expect(ccw.cellUnder({ x: 0, z: 0 }, 2.5)).toEqual({ planetId: null, q: 0, r: 0 });
    expect(ccw.cellUnder({ x: 74, z: 74 }, 2.5)).toEqual({ planetId: null, q: 33, r: 12 });
    expect(ccw.cellUnder({ x: 80, z: 0 }, 2.5)).toBeNull(); // off the board
  });

  it('round-trips every planet cell through the world and back, at any time and either way round', () => {
    for (const frames of [ccw, cw]) {
      for (const id of ['p0', 'p1', 'p2', 'p3']) {
        for (const t of [0, 0.37, 2.5, 3692.4163]) {
          for (const [q, r] of [[0, 0], [4, -2], [-11, 11], [3, 5], [11, 0]]) {
            expect(frames.xzCell(id, frames.cellXZ(id, q, r, t), t)).toEqual({ q, r });
          }
        }
      }
    }
  });

  it('a disc with holes answers "no cell" over a hole, never open space', () => {
    const holey = boardFrames(planets(), {
      mapFor: (id) => (id === 'p0' ? { planetId: 'p0', tiles: [], tileAt: () => undefined } : null),
    });
    expect(holey.cellUnder({ x: -37.5, z: -37.5 }, 0)).toBeNull();
    expect(holey.cellUnder({ x: 37.5, z: -37.5 }, 0)).toEqual({ planetId: 'p1', q: 0, r: 0 });
  });
});
