/**
 * Where a unit is DRAWN — and therefore where it is hit (founder, 2026-12-15, Q4: "where it's drawn
 * at that moment").
 *
 * The expected numbers are the anchors of `MILITARY_GEOMETRY.md` §4.3 (G7–G10): values the board's
 * own code and the server's SQL both produced. `journeyDrawnAt` must keep producing them, or the
 * server would hit pieces somewhere other than where every player sees them.
 */
import { describe, it, expect } from 'vitest';
import {
  drawnIndex,
  flightPosition,
  journeyDrawnAt,
  journeyKind,
  journeyOf,
  journeyStepsReached,
  localDrawnAt,
  missileArcAt,
  missileArcPath,
  missileFlight,
  missileXZAt,
  nearestAllowedStep,
  strikeDrawnHeightAt,
  strikeEndLift,
  restingCell,
  routeSpacing,
  type FlightStep,
  type PointAt,
} from './journey';
import { boardFrames, type DrawnCell } from '../lib/boardFrames';

const frames = boardFrames(
  ['p0', 'p1', 'p2', 'p3'].map((planet_id, slot) => ({ planet_id, slot, spin_direction: 'counterclockwise' })),
);
const p1Clockwise = boardFrames(
  ['p0', 'p1', 'p2', 'p3'].map((planet_id, slot) => ({
    planet_id,
    slot,
    spin_direction: planet_id === 'p1' ? 'clockwise' : 'counterclockwise',
  })),
);

const at = (planetId: string | null, q: number, r: number): DrawnCell => ({ planetId, q, r });

function expectXZ(got: { x: number; z: number }, x: number, z: number, digits = 8) {
  expect(got.x).toBeCloseTo(x, digits);
  expect(got.z).toBeCloseTo(z, digits);
}

describe('routeSpacing — the stored step costs, the server’s journey_spacing', () => {
  it('rebases the stored costs on the first step', () => {
    expect(routeSpacing([{ c: 0 }, { c: 2 }, { c: 4 }, { c: 7 }])).toEqual([0, 2, 4, 7]);
    // A paused route keeps the suffix with its absolute costs; readers rebase it.
    expect(routeSpacing([{ c: 4 }, { c: 7 }, { c: 8 }, { c: 10 }])).toEqual([0, 3, 4, 6]);
  });

  it('falls back to even spacing for a route stored without costs, or with costs that do not rise', () => {
    expect(routeSpacing([{}, {}, {}])).toEqual([0, 1, 2]);
    expect(routeSpacing([{ c: 0 }, { c: 2 }, {}])).toEqual([0, 1, 2]);
    expect(routeSpacing([{ c: 0 }, { c: 2 }, { c: 2 }])).toEqual([0, 1, 2]);
    expect(routeSpacing([{ c: 0 }, { c: '2' }])).toEqual([0, 1]);
    expect(routeSpacing([{ c: 0 }, { c: Number.NaN }])).toEqual([0, 1]);
  });
});

describe('journeyKind — G9', () => {
  const two = [{ p: 'p0', q: 0, r: 0 }, { p: 'p0', q: 1, r: 0 }];
  it('says how each row is drawn, exactly as journey_kind does', () => {
    expect(journeyKind({ route: two, departed_interval: 1, arrives_interval: 2 }, 'p0')).toBe('local');
    expect(journeyKind({ route: two, departed_interval: 1, arrives_interval: 2 }, null)).toBe('flight');
    expect(journeyKind({ route: two, departed_interval: null, arrives_interval: null }, 'p0')).toBe('held');
    expect(journeyKind({ route: [{ p: 'p0', q: 1.5, r: 0 }, two[1]], departed_interval: 1, arrives_interval: 2 }, 'p0')).toBe('none');
    const word = [{ p: 'p0', q: 'x', r: 0 }, two[1]] as unknown as FlightStep[];
    expect(journeyKind({ route: word, departed_interval: 1, arrives_interval: 2 }, 'p0')).toBe('none');
    expect(journeyKind({ route: [two[0]], departed_interval: 1, arrives_interval: 2 }, 'p0')).toBe('none');
    expect(journeyKind({ route: two, departed_interval: 1, arrives_interval: null }, 'p0')).toBe('none');
    expect(journeyKind({ route: null, departed_interval: null, arrives_interval: null }, 'p0')).toBe('none');
  });
});

describe('G7 — a truck across one planet, moved along by its stored step costs', () => {
  // Plain L0, forest L0, plain L1, swamp L1, plain L0, hill L1 — priced 0,2,4,7,8,10.
  const truck = [0, 1, 2, 3, 4, 5].map((q, j) => ({ p: 'p0', q, r: 0, c: [0, 2, 4, 7, 8, 10][j] }));
  const arr = 100 + 10 / 6;
  const row = { route: truck, departed_interval: 100, arrives_interval: arr };
  const start = at('p0', 0, 0);
  const draw = (t: number, committed = start) => journeyDrawnAt(row, committed, t, frames);

  it('is drawn at its first step before it sets off', () => {
    const d = draw(99);
    expect(d).toMatchObject({ kind: 'local', moving: true, routeIndex: 0, cell: start });
    expectXZ(d, -37.5, -37.5);
  });

  it('is drawn part-way along, turned with its planet', () => {
    const d = draw(100.25);
    expect(d.routeIndex).toBe(1);
    expect(d.cell).toEqual(at('p0', 1, 0));
    expectXZ(d, -35.680865177, -36.801699567);
    const e = draw(100.6);
    expect(e.routeIndex).toBe(2);
    expect(e.cell).toEqual(at('p0', 2, 0));
    expectXZ(e, -32.873631153, -36.816837285);
  });

  it('is in the planet’s own frame what the board draws inside the spinning tile', () => {
    const journey = journeyOf(row, 'p0')!;
    const local = localDrawnAt(journey, { q: 0, r: 0 }, 100.25);
    // 15% of the trip is 1.5 of 10 cost: three quarters of the way along the first step (cost 2),
    // nearer its end — so the cell it NAMES is step 1 while it is drawn on segment 0.
    const a = frames.hexXZ(0, 0);
    const b = frames.hexXZ(1, 0);
    expect(local.routeIndex).toBe(1);
    expect(local.segment!.index).toBe(0);
    expect(local.segment!.fraction).toBeCloseTo(0.75, 12);
    expect(a.x + (b.x - a.x) * local.segment!.fraction).toBeCloseTo(1.6875, 9);
    expect(a.z + (b.z - a.z) * local.segment!.fraction).toBeCloseTo(0.974279, 6);
  });

  it('names the nearer step, ties to the lower one', () => {
    expect(draw(100.5).cell).toEqual(at('p0', 1, 0));
    expect(draw(101.2).cell).toEqual(at('p0', 3, 0));
    expect(draw(101.5).cell).toEqual(at('p0', 4, 0));
  });

  it('a route stored without costs is evenly spaced — never stuck at its start (C1a)', () => {
    const bare = truck.map(({ p, q, r }) => ({ p, q, r }));
    const d = journeyDrawnAt({ ...row, route: bare }, start, 101.2, frames);
    expect(d.cell).toEqual(at('p0', 4, 0));
  });

  it('holds its destination until the sweep commits it, for one interval at most', () => {
    for (const t of [arr, arr + 0.5, arr + 0.99]) expect(draw(t).cell).toEqual(at('p0', 5, 0));
    for (const t of [arr + 1, arr + 1.0001]) expect(draw(t).cell).toEqual(start);
    expect(draw(arr).moving).toBe(false);
    expect(draw(arr).progress).toBe(1);
  });

  it('is drawn where the server stopped it short', () => {
    expect(draw(arr + 0.2, at('p0', 3, 0)).cell).toEqual(at('p0', 3, 0));
  });

  it('a journey of no length is already over', () => {
    const instant = { route: truck, departed_interval: 100, arrives_interval: 100 };
    expect(journeyDrawnAt(instant, start, 100, frames).cell).toEqual(at('p0', 5, 0));
  });

  it('a paused route keeps its absolute costs and is rebased', () => {
    const rest = truck.slice(2);
    const resumed = { route: rest, departed_interval: 200, arrives_interval: 201 };
    expect(routeSpacing(rest)).toEqual([0, 3, 4, 6]);
    const d = journeyDrawnAt(resumed, at('p0', 2, 0), 200.5, frames);
    expect(d.routeIndex).toBe(1);
    expect(d.cell).toEqual(at('p0', 3, 0));
  });

  it('drawnIndex — what a pause names — is the same step', () => {
    const journey = journeyOf(row, 'p0')!;
    for (const t of [99, 100.25, 100.5, 100.6, 101.2, 101.5]) {
      expect(drawnIndex(journey, { q: 0, r: 0 }, t)).toBe(draw(t).routeIndex);
    }
  });
});

describe('G7 — a Plane across its own planet: the exact-tie vector', () => {
  const line = [[-3, 0], [-2, 0], [-1, 0], [-1, 1], [0, 1], [1, 1], [2, 1], [2, 2], [3, 2], [4, 2]];
  const steps = line.map(([q, r], j) => ({ p: 'p0', q, r, ...(j > 0 && j < line.length - 1 ? { a: true } : {}) }));
  const row = { route: steps, departed_interval: 50, arrives_interval: 50.9 };
  it('lands each sample on the cell the server lands it on', () => {
    const cell = (t: number) => journeyDrawnAt(row, at('p0', -3, 0), t, frames).cell;
    expect(cell(50.1)).toEqual(at('p0', -2, 0));
    // The float target here is 3.5000000000000195, so it goes to index 4 — the operation order is pinned.
    expect(cell(50.35)).toEqual(at('p0', 0, 1));
    expect(cell(50.5)).toEqual(at('p0', 1, 1));
    expect(cell(50.8)).toEqual(at('p0', 3, 2));
  });
});

describe('G8 — flights', () => {
  it('F1: a flight between planets, drawn on the straight line and over the cell beneath', () => {
    const route = [{ p: 'p0', q: 4, r: -2 }, { p: null, q: 0, r: 0, a: true }, { p: 'p1', q: -3, r: 5 }];
    const row = { route, departed_interval: 100, arrives_interval: 103 };
    const home = at('p0', 4, -2);
    const d = (t: number, committed = home) => journeyDrawnAt(row, committed, t, frames);
    for (const t of [99, 100]) {
      expect(d(t)).toMatchObject({ kind: 'flight', moving: true, cell: home });
      expectXZ(d(t), -28.5, -37.5);
    }
    expectXZ(d(100.75), -12.471509332, -34.708351034);
    expect(d(100.75).cell).toEqual(at(null, -5, -11));
    expectXZ(d(101.5), 6.194528437, -32.097123602);
    expect(d(101.5).cell).toEqual(at(null, 3, -14));
    expectXZ(d(102.9), 45.436700389, -33.366018237);
    expect(d(102.9).cell).toEqual(at('p1', -3, 4));
    expectXZ(d(103), 48.234075299, -33.890342472);
    expectXZ(d(103.5), 48.82415778, -37.384023373);
    expect(d(103).cell).toEqual(at('p1', -3, 5));
    expect(d(103.5).cell).toEqual(at('p1', -3, 5));
    // C1(b): a whole interval after arrival, with the row still at the start, it is the committed cell.
    expect(d(104).cell).toEqual(home);
    expectXZ(d(104), -44.781152949, -42.790067271);
  });

  it('F1: stopped short by the sweep, it is drawn where it was put — not at its destination', () => {
    const route = [{ p: 'p0', q: 4, r: -2 }, { p: null, q: 0, r: 0, a: true }, { p: 'p1', q: -3, r: 5 }];
    const row = { route, departed_interval: 100, arrives_interval: 103 };
    expect(journeyDrawnAt(row, at(null, 0, 0), 103.2, frames).cell).toEqual(at(null, 0, 0));
  });

  it('F2: from open space down to a planet', () => {
    const row = { route: [{ p: null, q: -10, r: 3 }, { p: 'p3', q: -7, r: 2 }], departed_interval: 15, arrives_interval: 17.5 };
    const d = (t: number) => journeyDrawnAt(row, at(null, -10, 3), t, frames);
    expectXZ(d(15), -22.5, -5.196152423);
    expect(d(15).cell).toEqual(at(null, -10, 3));
    expectXZ(d(16), 7.513073593, 9.440394142);
    expect(d(16).cell).toEqual(at(null, 3, 2));
    expectXZ(d(17.25), 37.181679478, 19.778581224);
    expect(d(17.25).cell).toEqual(at('p3', -8, 5));
    expectXZ(d(17.5), 41.397114317, 21.75);
    expect(d(17.5).cell).toEqual(at('p3', -7, 2));
  });

  it('F3: a transport at the late game time the live server is at', () => {
    const dur = 2.688132179396;
    const row = { route: [{ p: 'p0', q: 6, r: 0 }, { p: 'p1', q: -6, r: 0 }], departed_interval: 3692, arrives_interval: 3692 + dur };
    const d = (f: number) => journeyDrawnAt(row, at('p0', 6, 0), 3692 + f * dur, frames);
    expectXZ(d(0.1), -20.540591791, -45.664680464);
    expect(d(0.1).cell).toEqual(at('p0', 5, 4));
    expectXZ(d(0.5), 5.84480136, -34.921305522);
    expect(d(0.5).cell).toEqual(at(null, 3, -15));
    expectXZ(d(0.85), 35.446252039, -28.113027886);
    expect(d(0.85).cell).toEqual(at('p1', -1, -3));
    expectXZ(d(1), 49.224104384, -27.226472058, 7);
    expect(d(1).cell).toEqual(at('p1', -6, 0));
  });

  it('agrees with flightPosition — the function FlightPiece draws with', () => {
    const route = [{ p: 'p0', q: 4, r: -2 }, { p: null, q: 0, r: 0, a: true }, { p: 'p1', q: -3, r: 5 }];
    const row = { route, departed_interval: 100, arrives_interval: 103 };
    const pointAt: PointAt = (s, t) => {
      const p = frames.cellXZ(s.p, s.q, s.r, t);
      return [p.x, 0, p.z];
    };
    for (const t of [100.3, 101.1, 102.6]) {
      const drawn = flightPosition({ steps: route, departedInterval: 100, arrivesInterval: 103 }, t, pointAt, 0).position;
      const d = journeyDrawnAt(row, at('p0', 4, -2), t, frames);
      expect(d.x).toBe(drawn[0]);
      expect(d.z).toBe(drawn[2]);
    }
  });
});

describe('a unit standing still, or holding a paused route', () => {
  it('is drawn on its committed cell, wherever that is', () => {
    const still = journeyDrawnAt({ route: null }, at('p2', 3, 5), 3692.25, frames);
    expect(still).toMatchObject({ kind: 'none', moving: false, progress: null, routeIndex: null, cell: at('p2', 3, 5) });
    expectXZ(still, -19.764485078, 33.474890006);
    const held = journeyDrawnAt(
      { route: [{ p: 'p0', q: 1, r: 0 }, { p: 'p0', q: 2, r: 0 }], departed_interval: null, arrives_interval: null },
      at('p0', 1, 0),
      5,
      frames,
    );
    expect(held).toMatchObject({ kind: 'held', moving: false, cell: at('p0', 1, 0) });
  });
});

describe('restingCell — one arrival rule for both kinds of journey (C1b)', () => {
  const steps: FlightStep[] = [{ p: 'p0', q: 0, r: 0 }, { p: null, q: 3, r: 3 }];
  it('the destination while the row is still at the start and the sweep is due', () => {
    expect(restingCell(steps, at('p0', 0, 0), 10, 10.99)).toEqual(at(null, 3, 3));
  });
  it('the committed cell once the grace is gone, or once the row has moved on', () => {
    expect(restingCell(steps, at('p0', 0, 0), 10, 11)).toEqual(at('p0', 0, 0));
    expect(restingCell(steps, at(null, 1, 1), 10, 10.2)).toEqual(at(null, 1, 1));
  });
  it('compares the frame too: the same q, r on another planet is not the start', () => {
    expect(restingCell(steps, at('p1', 0, 0), 10, 10.2)).toEqual(at('p1', 0, 0));
  });
});

describe('G10 — a missile in the air', () => {
  const t0 = 3692;
  const launch = frames.cellXZ('p0', 8, 0, t0);
  const impact = 3695.345168777;
  const strike = {
    kind: 'strike', from_x: launch.x, from_z: launch.z, launched_interval: String(t0),
    impact_interval: String(impact), planet_id: 'p1', q: -8, r: 0,
  };

  it('launches from the host’s drawn spot', () => {
    expectXZ(launch, -22.054024859, -51.407618485);
  });

  it('flies from that fixed point at its target cell as the target turns', () => {
    const expected = [
      [-22.054025, -51.407618], [-8.762028, -42.985903], [9.921451, -34.296705],
      [33.106655, -29.450779], [57.314554, -31.224377],
    ];
    [0, 0.25, 0.5, 0.75, 1].forEach((f, i) => {
      const p = missileXZAt(strike, t0 + f * (impact - t0), frames)!;
      expectXZ(p, expected[i][0], expected[i][1], 5);
    });
    // It lands ON the target cell, where that cell is at the moment of impact.
    const end = missileXZAt(strike, impact, frames)!;
    const cell = frames.cellXZ('p1', -8, 0, impact);
    expectXZ(end, cell.x, cell.z, 12);
  });

  it('is over open space half-way (TV22)', () => {
    const mid = missileXZAt(strike, t0 + 0.5 * (impact - t0), frames)!;
    expect(frames.cellUnder(mid, t0 + 0.5 * (impact - t0))).toEqual(at(null, 4, -15));
  });

  it('flies from the fixed launch point, never from a moving host', () => {
    const base: PointAt = (s, t) => {
      const p = frames.cellXZ(s.p, s.q, s.r, t);
      return [p.x, 7, p.z];
    };
    const flight = missileFlight(strike, base, 2)!;
    expect(flight.journey.departedInterval).toBe(t0);
    expect(flight.journey.arrivesInterval).toBe(impact);
    const t = t0 + 0.25 * (impact - t0);
    const drawn = flightPosition(flight.journey, t, flight.pointAt, 0).position;
    const xz = missileXZAt(strike, t, frames)!;
    expect(drawn[0]).toBeCloseTo(xz.x, 12);
    expect(drawn[2]).toBeCloseTo(xz.z, 12);
    expect(flight.pointAt(flight.journey.steps[0], t + 5)).toEqual([launch.x, 2, launch.z]);
  });

  // R3-4 (founder, round 3): drawn on a smooth arc, nose along it — visual only, so where it is in
  // XZ must stay exactly what range, interception and hits are measured by.
  describe('drawn on an arc (R3-4)', () => {
    const base: PointAt = (s, t) => {
      const p = frames.cellXZ(s.p, s.q, s.r, t);
      return [p.x, 1.5, p.z];
    };
    const flight = missileFlight(strike, base)!;
    const at = (f: number) => t0 + f * (impact - t0);

    it('keeps the ground track: its XZ is missileXZAt at every moment', () => {
      for (const f of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
        const drawn = missileArcAt(flight, at(f)).position;
        const xz = missileXZAt(strike, at(f), frames)!;
        expect(drawn[0]).toBeCloseTo(xz.x, 9);
        expect(drawn[2]).toBeCloseTo(xz.z, 9);
      }
    });

    it('leaves the launch height, rises above the straight line, and lands on the target', () => {
      expect(missileArcAt(flight, at(0)).position[1]).toBeCloseTo(0, 12); // launch point drawn at y 0
      expect(missileArcAt(flight, at(1)).position[1]).toBeCloseTo(1.5, 12); // the target cell's height
      expect(missileArcAt(flight, at(1)).arrived).toBe(true);
      const mid = missileArcAt(flight, at(0.5)).position[1];
      expect(mid).toBeGreaterThan(0.75 + 2.9); // the chord's mid-height plus at least the minimum peak
    });

    // R3-7: a strike at the AIR above a cell ends at the sky height, not on the ground tile; its
    // ground track is unchanged, so range, interception and hits are measured exactly as before.
    it('an air strike ends at the sky height above its cell; the ground track is the same', () => {
      const airRow = { ...strike, level: 'air' as const };
      const lift = strikeEndLift(airRow, 4);
      expect(lift).toBe(4);
      expect(strikeEndLift(strike, 4)).toBe(0);
      expect(strikeEndLift({ ...airRow, planet_id: null }, 4)).toBe(0); // open space: drawn on the plane
      expect(strikeEndLift({ ...airRow, kind: 'intercept' }, 4)).toBe(0);
      const air = missileFlight(airRow, base, 0, 0, lift)!;
      expect(missileArcAt(air, at(1)).position[1]).toBeCloseTo(1.5 + 4, 12);
      for (const f of [0, 0.3, 0.7, 1]) {
        const a = missileArcAt(air, at(f)).position;
        const g = missileArcAt(flight, at(f)).position;
        expect(a[0]).toBeCloseTo(g[0], 9);
        expect(a[2]).toBeCloseTo(g[2], 9);
      }
      expect(strikeDrawnHeightAt(airRow, at(1), base, lift)).toBeCloseTo(5.5, 9);
    });

    it('noses up on the way up, about level at the top, down on the way down', () => {
      expect(missileArcAt(flight, at(0.1)).pitch).toBeGreaterThan(0.3);
      expect(Math.abs(missileArcAt(flight, at(0.5)).pitch)).toBeLessThan(0.15);
      expect(missileArcAt(flight, at(0.9)).pitch).toBeLessThan(-0.3);
    });

    it('draws the dashed line on the same arc, from the missile to the target', () => {
      const t = at(0.3);
      const path = missileArcPath(flight, t, 16);
      const here = missileArcAt(flight, t).position;
      path[0].forEach((v, i) => expect(v).toBeCloseTo(here[i], 9));
      const end = base({ p: 'p1', q: -8, r: 0 }, t);
      path[16].forEach((v, i) => expect(v).toBeCloseTo(end[i], 9));
      expect(missileArcPath(flight, at(1), 16)).toEqual([]);
    });

    it('an interceptor meets its strike in mid-air, where the strike is drawn then', () => {
      const tm = at(0.6);
      const meet = missileXZAt(strike, tm, frames)!;
      const meetY = strikeDrawnHeightAt(strike, tm, base)!;
      expect(meetY).toBeGreaterThan(1.5); // in the air, not on the ground under it
      const intercept = {
        kind: 'intercept', from_x: 30, from_z: 10, launched_interval: at(0.4),
        meet_interval: tm, meet_x: meet.x, meet_z: meet.z,
      };
      const theirs = missileArcAt(missileFlight(intercept, base, 0, meetY)!, tm).position;
      const struck = missileArcAt(flight, tm).position;
      theirs.forEach((v, i) => expect(v).toBeCloseTo(struck[i], 6));
      expect(strikeDrawnHeightAt(intercept, tm, base)).toBeNull();
    });
  });

  it('an interceptor flies straight at the meeting point and is there at the meeting time', () => {
    const intercept = {
      kind: 'intercept', from_x: 10, from_z: -20, launched_interval: 3693.5,
      meet_interval: 3694.5, meet_x: 30, meet_z: -30,
    };
    expect(missileXZAt(intercept, 3693.5, frames)).toEqual({ x: 10, z: -20 });
    expect(missileXZAt(intercept, 3694, frames)).toEqual({ x: 20, z: -25 });
    expect(missileXZAt(intercept, 3699, frames)).toEqual({ x: 30, z: -30 });
    // Met at the very moment it was fired (TV14): it is at the meeting point.
    expect(missileXZAt({ ...intercept, meet_interval: 3693.5 }, 3693.5, frames)).toEqual({ x: 30, z: -30 });
  });

  it('cannot be drawn without its clock or its target', () => {
    expect(missileFlight({ ...strike, impact_interval: null }, () => [0, 0, 0])).toBeNull();
    expect(missileFlight({ ...strike, q: null }, () => [0, 0, 0])).toBeNull();
    expect(missileFlight({ ...strike, launched_interval: 'soon' }, () => [0, 0, 0])).toBeNull();
    expect(missileFlight({ kind: 'intercept', from_x: 0, from_z: 0, launched_interval: 1 }, () => [0, 0, 0])).toBeNull();
  });

  it('a clockwise target planet changes where it flies (TV20 setup)', () => {
    const cwImpact = 3696.118270816;
    const end = missileXZAt({ ...strike, impact_interval: cwImpact }, cwImpact, p1Clockwise)!;
    const cell = p1Clockwise.cellXZ('p1', -8, 0, cwImpact);
    expectXZ(end, cell.x, cell.z, 12);
  });
});

/**
 * REGRESSION (review 2026-12-15, F1/F11, F2, F3/F12): where a re-route or a pause may begin. The
 * board used to offer — and the server used to accept — the step NEAREST where the unit is drawn,
 * even one it had not reached yet; re-routing again and again from one step ahead crept a unit
 * along faster than its speed. A flight could restart from a far waypoint it never flew over. Both
 * now take only the steps the unit has really reached; the server's `journey_steps_reached` is this
 * function, held to it by `boardGeometry.parity.test.ts` (G12).
 */
describe('journeyStepsReached — the steps a re-route or a pause may begin from', () => {
  const truck = [0, 1, 2, 3, 4, 5].map((q, j) => ({ p: 'p0', q, r: 0, c: [0, 2, 4, 7, 8, 10][j] }));
  const truckRow = { route: truck, departed_interval: 100, arrives_interval: 100 + 10 / 6 };
  const reachedOnFoot = (t: number) => journeyStepsReached(truckRow, at('p0', 0, 0), t, frames);

  it('on one planet: the last step passed and the one before it — never a step ahead', () => {
    expect(reachedOnFoot(99)).toEqual([0]); // not set off yet
    expect(reachedOnFoot(100 + (1 / 6) * (10 / 6))).toEqual([0]); // 1 of 10 cost along: step 1 (cost 2) not reached
    expect(reachedOnFoot(100 + 0.5 * (10 / 6))).toEqual([1, 2]); // 5 of 10: step 2 (4) passed, step 3 (7) ahead
    expect(reachedOnFoot(100 + 0.4 * (10 / 6))).toEqual([1, 2]); // exactly on step 2 (cost 4) counts as reached
    expect(reachedOnFoot(100 + 0.95 * (10 / 6))).toEqual([3, 4]);
  });

  it('nothing to re-route from once it has arrived, or while it holds a paused route', () => {
    expect(reachedOnFoot(102)).toBeNull();
    expect(journeyStepsReached({ route: truck, departed_interval: null, arrives_interval: null }, at('p0', 0, 0), 100.5, frames)).toBeNull();
    expect(journeyStepsReached({ route: null, departed_interval: null, arrives_interval: null }, at('p0', 0, 0), 100.5, frames)).toBeNull();
  });

  // A straight flight through open space: a waypoint every 1.73 cells, 4.5 world units apart.
  const line = [[-5, -11], [-3, -12], [-1, -13], [1, -14], [3, -15], [5, -16]].map(([q, r]) => ({ p: null, q, r }));
  const lineRow = { route: line, departed_interval: 100, arrives_interval: 105 };
  const reachedInFlight = (t: number) => journeyStepsReached(lineRow, at(null, -5, -11), t, frames);

  it('in flight: the waypoints it has flown over and that are still within 4 cells of it', () => {
    expect(reachedInFlight(100)).toEqual([0]);
    expect(reachedInFlight(100.5)).toEqual([0]); // step 1 is ahead
    expect(reachedInFlight(101)).toEqual([0, 1]); // over step 1 exactly
    expect(reachedInFlight(102)).toEqual([0, 1, 2]);
    expect(reachedInFlight(103)).toEqual([1, 2, 3]); // step 0 is now 5.2 cells behind
    expect(reachedInFlight(104.9)).toEqual([3, 4]); // never the destination: that is arriving
    expect(reachedInFlight(105)).toBeNull();
  });

  it('in flight: a waypoint far off its line is never one it reached — back to where it left (F2)', () => {
    // F1's waypoint (0,0) in open space lies 30 units off the straight line it is drawn on.
    const route = [{ p: 'p0', q: 4, r: -2 }, { p: null, q: 0, r: 0, a: true }, { p: 'p1', q: -3, r: 5 }];
    const row = { route, departed_interval: 100, arrives_interval: 103 };
    for (const t of [100.75, 101.5, 102.9]) expect(journeyStepsReached(row, at('p0', 4, -2), t, frames)).toEqual([0]);
  });
});

describe('nearestAllowedStep — which reached step the board picks', () => {
  it('the allowed step nearest the one asked for, ties to the earlier', () => {
    expect(nearestAllowedStep([1, 2], 5)).toBe(2);
    expect(nearestAllowedStep([1, 2], 0)).toBe(1);
    expect(nearestAllowedStep([0], 3)).toBe(0);
    expect(nearestAllowedStep([2, 4], 3)).toBe(2);
    expect(nearestAllowedStep([0, 1, 2], 1)).toBe(1);
  });

  it('falls back to the start when nothing is allowed', () => {
    expect(nearestAllowedStep([], 3)).toBe(0);
  });
});
