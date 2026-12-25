/**
 * boardFrames — the client's half of the board geometry the server's B1 migration mirrors.
 *
 * Every expected number below is an anchor from `MILITARY_GEOMETRY.md` §4.3: values BOTH the
 * client code and the SQL bodies produced when the spec was verified — re-taken from the server
 * when the cell shrank from 1.5 to 1.125 (founder, 2026-12-24), at the same world spots. These tests hold the client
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
  it('cell size 1.125, one cell of distance 1.125·√3', () => {
    expect(ccw.layout).toEqual({ orientation: 'flat', size: 1.125 });
    expect(ccw.cellSpan).toBeCloseTo(1.948557158514987, 14);
  });

  it('a planet is the 721 cells within 15 rings of its centre', () => {
    let n = 0;
    for (let q = -16; q <= 16; q += 1) for (let r = -16; r <= 16; r += 1) if (ccw.isPlanetCell(q, r)) n += 1;
    expect(n).toBe(721);
    expect(ccw.isPlanetCell(15, 0)).toBe(true);
    expect(ccw.isPlanetCell(16, 0)).toBe(false);
  });
});

describe('G2 — hex ⇄ XZ', () => {
  it('a cell centre in its own frame', () => {
    expectXZ(ccw.hexXZ(1, 0), 1.6875, 0.974278579);
    expectXZ(ccw.hexXZ(0, 1), 0, 1.948557159);
    expectXZ(ccw.hexXZ(4, -2), 6.75, 0);
    expectXZ(ccw.hexXZ(15, 0), 25.3125, 14.614178689);
    expect(Math.hypot(ccw.hexXZ(15, 0).x, ccw.hexXZ(15, 0).z)).toBeCloseTo(29.228357378, 8);
    expectXZ(ccw.hexXZ(3, 5), 5.0625, 12.66562153);
    expectXZ(ccw.hexXZ(-7, 2), -11.8125, -2.922835738);
    expectXZ(ccw.hexXZ(-5, 7), -8.4375, 8.768507213);
    expectXZ(ccw.hexXZ(3, -2), 5.0625, -0.974278579);
  });

  it('a point to the open-space cell holding it', () => {
    const at = (x: number, z: number) => ccw.xzCell(null, { x, z }, 0);
    expect(at(0, -37.5)).toEqual({ q: 0, r: -19 });
    expect(at(2.3, 1.2)).toEqual({ q: 1, r: 0 });
    expect(at(-10.1, 4.4)).toEqual({ q: -6, r: 5 });
    expect(at(74.9, -74.9)).toEqual({ q: 45, r: -61 });
    expect(at(10, 20)).toEqual({ q: 6, r: 7 });
    expect(at(-37.5, -37.5)).toEqual({ q: -22, r: -8 });
    expect(at(0.5, 0.3)).toEqual({ q: 0, r: 0 });
    expect(at(1.2, 0.3)).toEqual({ q: 1, r: 0 });
    expect(at(-38.8125, -22.408407323)).toEqual({ q: -23, r: 0 });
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
    expectXZ(ccw.cellXZ('p0', 4, -2, 0), -30.75, -37.5);
    expectXZ(cw.cellXZ('p0', 4, -2, 0), -30.75, -37.5);
    expectXZ(ccw.cellXZ('p0', 4, -2, 2.5), -37.5, -44.25);
    expectXZ(cw.cellXZ('p0', 4, -2, 2.5), -37.5, -30.75);
    expectXZ(cw.cellXZ('p1', 4, -2, 2.5), 37.5, -30.75);
    expectXZ(ccw.cellXZ('p1', 15, 0, 1.25), 65.732425251, -45.064855546);
    expectXZ(cw.cellXZ('p2', -15, 15, 7.3), -19.828561001, 60.781261106);
    expectXZ(ccw.cellXZ('p2', 3, 5, 3692.25), -24.198363809, 34.481167504);
    expectXZ(ccw.cellXZ('p3', 0, -15, 3692.4163), 8.312052261, 35.963581506);
    expectXZ(cw.cellXZ('p3', -7, 2, 15.9), 45.907489914, 46.297285851);
  });

  it('comes back to the same place every cycle (one turn per 10 intervals)', () => {
    expectXZ(ccw.cellXZ('p1', 3, -2, 3692), 38.137804543, -42.615792252);
    expectXZ(ccw.cellXZ('p1', 3, -2, 3692.25), 37.329665886, -42.652582973);
    expectXZ(ccw.cellXZ('p1', 3, -2, 3697), 36.862195457, -32.384207748);
    expectXZ(ccw.cellXZ('p1', 3, -2, 3702), 38.137804543, -42.615792252);
    expectXZ(cw.cellXZ('p1', 3, -2, 3692), 39.990992526, -32.986345025);
    expectXZ(ccw.cellXZ('p3', 4, -2, 3701.924654), 39.887328, 31.186272, 5);
  });

  it('never moves an open-space cell', () => {
    expectXZ(ccw.cellXZ(null, 0, 0, 3692), 0, 0);
    expectXZ(ccw.cellXZ(null, 13, -6, 1), 21.9375, 0.974278579);
    expectXZ(ccw.cellXZ(null, -13, 4, 7), -21.9375, -4.871392896);
    expectXZ(ccw.cellXZ(null, 0, 37, 0), 0, 72.096614865);
    expectXZ(ccw.cellXZ(null, 44, -21, 0), 74.25, 1.948557159);
    expectXZ(ccw.cellXZ(null, 39, -2, 0), 65.8125, 34.099750274);
    expectXZ(ccw.cellXZ(null, 0, -19, 0), 0, -37.022586012);
  });

  it('knows which cells are open space: in the box, off every disc', () => {
    expect(ccw.isSpaceCell(0, 0)).toBe(true);
    expect(ccw.isSpaceCell(13, -6)).toBe(true);
    expect(ccw.isSpaceCell(-13, 4)).toBe(true);
    expect(ccw.isSpaceCell(-27, 4)).toBe(false); // inside Acra
    expect(ccw.isSpaceCell(0, 37)).toBe(true);
    expect(ccw.isSpaceCell(0, -39)).toBe(false); // off the board
    expect(ccw.isSpaceCell(44, -21)).toBe(true);
    expect(ccw.isSpaceCell(-23, 0)).toBe(false);
    expect(ccw.isSpaceCell(39, -2)).toBe(true);
    expect(ccw.isSpaceCell(0, -19)).toBe(true);
  });

  it('has 4413 open-space cells, q in [−44, 44] and r in [−60, 60]', () => {
    let n = 0;
    let qMin = Infinity, qMax = -Infinity, rMin = Infinity, rMax = -Infinity;
    for (let q = -55; q <= 55; q += 1) {
      for (let r = -70; r <= 70; r += 1) {
        if (!ccw.isSpaceCell(q, r)) continue;
        n += 1;
        qMin = Math.min(qMin, q); qMax = Math.max(qMax, q);
        rMin = Math.min(rMin, r); rMax = Math.max(rMax, r);
      }
    }
    expect(n).toBe(4413);
    expect([qMin, qMax, rMin, rMax]).toEqual([-44, 44, -60, 60]);
  });

  it('answers the origin for a planet that is not on the board (the server raises instead)', () => {
    expect(ccw.cellXZ('nowhere', 1, 1, 0)).toEqual({ x: 0, z: 0 });
    expect(ccw.angleAt('nowhere', 0)).toBeNull();
    expect(boardFrames([{ planet_id: 'px', slot: 7 }]).cellXZ('px', 0, 0, 0)).toEqual({ x: 0, z: 0 });
  });
});

describe('G5 — world → cell', () => {
  it('the cell of a given frame a point falls in', () => {
    expect(ccw.xzCell('p0', { x: -30, z: -40 }, 0)).toEqual({ q: 4, r: -3 });
    expect(ccw.xzCell('p0', { x: -30, z: -40 }, 2.5)).toEqual({ q: 2, r: 3 });
    expect(cw.xzCell('p0', { x: -30, z: -40 }, 2.5)).toEqual({ q: -2, r: -3 });
    expect(cw.xzCell('p3', { x: 40, z: 30 }, 6.1)).toEqual({ q: 2, r: 3 });
    expect(ccw.xzCell('nowhere', { x: 0, z: 0 }, 0)).toBeNull();
  });

  it('the cell under a point, in whichever frame holds it', () => {
    expect(ccw.cellUnder({ x: -30, z: -40 }, 2.5)).toEqual({ planetId: 'p0', q: 2, r: 3 });
    expect(ccw.cellUnder({ x: -37.5, z: -12.6 }, 2.5)).toEqual({ planetId: 'p0', q: -15, r: 8 }); // 24.9 from the centre
    expect(ccw.cellUnder({ x: -37.5, z: -12.4 }, 2.5)).toEqual({ planetId: null, q: -22, r: 5 }); // 25.1: open space
    expect(ccw.cellUnder({ x: -11, z: -37.5 }, 2.5)).toEqual({ planetId: null, q: -7, r: -16 });
    expect(ccw.cellUnder({ x: 0, z: 0 }, 2.5)).toEqual({ planetId: null, q: 0, r: 0 });
    expect(ccw.cellUnder({ x: 74, z: 74 }, 2.5)).toEqual({ planetId: null, q: 44, r: 16 });
    expect(ccw.cellUnder({ x: 80, z: 0 }, 2.5)).toBeNull(); // off the board
  });

  it('round-trips every planet cell through the world and back, at any time and either way round', () => {
    for (const frames of [ccw, cw]) {
      for (const id of ['p0', 'p1', 'p2', 'p3']) {
        for (const t of [0, 0.37, 2.5, 3692.4163]) {
          for (const [q, r] of [[0, 0], [4, -2], [-15, 15], [3, 5], [15, 0]]) {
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
