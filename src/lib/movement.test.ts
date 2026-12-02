import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  clamp,
  createCatmullRom,
  heading,
  position,
  progressAt,
  sampleAt,
  toMillis,
  type MovementLeg,
  type Vec3,
} from './movement';

// ————————————————————————————————————————————————————————————————————————
// Helpers
// ————————————————————————————————————————————————————————————————————————

const V = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

const dist = (a: Vec3, b: Vec3) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

const expectVecClose = (a: Vec3, b: Vec3) => {
  expect(a.x).toBeCloseTo(b.x, 5);
  expect(a.y).toBeCloseTo(b.y, 5);
  expect(a.z).toBeCloseTo(b.z, 5);
};

// A simple straight-line leg along +X, 10 units long, departing at t=1000ms, arriving 2000ms.
const straightLeg: MovementLeg = {
  path: [V(0, 0, 0), V(10, 0, 0)],
  departed_at: 1000,
  eta: 2000,
};

// ————————————————————————————————————————————————————————————————————————
// clamp / toMillis
// ————————————————————————————————————————————————————————————————————————

describe('clamp', () => {
  it('bounds values into range', () => {
    expect(clamp(-1, 0, 1)).toBe(0);
    expect(clamp(2, 0, 1)).toBe(1);
    expect(clamp(0.5, 0, 1)).toBe(0.5);
  });
});

describe('toMillis', () => {
  it('passes epoch numbers through', () => {
    expect(toMillis(1234)).toBe(1234);
  });

  it('parses ISO strings (Postgres timestamptz over the wire)', () => {
    expect(toMillis('1970-01-01T00:00:01.000Z')).toBe(1000);
  });

  it('reads Date objects', () => {
    expect(toMillis(new Date(5000))).toBe(5000);
  });

  it('throws on an unparseable string', () => {
    expect(() => toMillis('not-a-date')).toThrow();
  });
});

// ————————————————————————————————————————————————————————————————————————
// progressAt — t = clamp((now - departed) / (eta - departed), 0, 1)
// ————————————————————————————————————————————————————————————————————————

describe('progressAt', () => {
  it('is 0 before departure and clamps earlier times', () => {
    expect(progressAt(straightLeg, 1000)).toBe(0);
    expect(progressAt(straightLeg, 0)).toBe(0);
  });

  it('is 1 at and after ETA', () => {
    expect(progressAt(straightLeg, 2000)).toBe(1);
    expect(progressAt(straightLeg, 9999)).toBe(1);
  });

  it('interpolates linearly in between', () => {
    expect(progressAt(straightLeg, 1250)).toBeCloseTo(0.25, 10);
    expect(progressAt(straightLeg, 1500)).toBeCloseTo(0.5, 10);
    expect(progressAt(straightLeg, 1750)).toBeCloseTo(0.75, 10);
  });

  it('accepts ISO-string and Date timestamps for the leg and for now', () => {
    const isoLeg: MovementLeg = {
      path: straightLeg.path,
      departed_at: '1970-01-01T00:00:01.000Z',
      eta: '1970-01-01T00:00:02.000Z',
    };
    expect(progressAt(isoLeg, new Date(1500))).toBeCloseTo(0.5, 10);
  });

  it('degenerates to a step when eta <= departed_at', () => {
    const instant: MovementLeg = { path: straightLeg.path, departed_at: 1000, eta: 1000 };
    expect(progressAt(instant, 999)).toBe(0);
    expect(progressAt(instant, 1000)).toBe(1);
    expect(progressAt(instant, 1001)).toBe(1);
  });
});

// ————————————————————————————————————————————————————————————————————————
// position — endpoints, midpoint, clamping, degenerate paths
// ————————————————————————————————————————————————————————————————————————

describe('position', () => {
  it('returns the first waypoint at t=0 and the last at t=1', () => {
    expectVecClose(position(straightLeg, 0), V(0, 0, 0));
    expectVecClose(position(straightLeg, 1), V(10, 0, 0));
  });

  it('returns the geometric midpoint of a straight line at t=0.5', () => {
    expectVecClose(position(straightLeg, 0.5), V(5, 0, 0));
  });

  it('clamps t outside [0,1] to the endpoints', () => {
    expectVecClose(position(straightLeg, -3), V(0, 0, 0));
    expectVecClose(position(straightLeg, 42), V(10, 0, 0));
  });

  it('passes through all waypoints of a multi-segment path at the endpoints', () => {
    const leg: MovementLeg = {
      path: [V(0, 0, 0), V(0, 4, 0), V(4, 4, 0)],
      departed_at: 0,
      eta: 1,
    };
    expectVecClose(position(leg, 0), V(0, 0, 0));
    expectVecClose(position(leg, 1), V(4, 4, 0));
  });

  it('holds still at the only waypoint for a single-point path', () => {
    const parked: MovementLeg = { path: [V(3, 2, 1)], departed_at: 0, eta: 10 };
    expectVecClose(position(parked, 0), V(3, 2, 1));
    expectVecClose(position(parked, 0.5), V(3, 2, 1));
    expectVecClose(position(parked, 1), V(3, 2, 1));
  });

  it('is deterministic — identical inputs give identical outputs (pure)', () => {
    const a = position(straightLeg, 0.37);
    const b = position(straightLeg, 0.37);
    expect(a).toEqual(b);
  });
});

// ————————————————————————————————————————————————————————————————————————
// Constant-speed (arc-length) parameterisation
// ————————————————————————————————————————————————————————————————————————

describe('arc-length parameterisation (constant speed)', () => {
  it('advances equal distances for equal t steps on a straight line', () => {
    const p0 = position(straightLeg, 0);
    const p1 = position(straightLeg, 0.25);
    const p2 = position(straightLeg, 0.5);
    const p3 = position(straightLeg, 0.75);
    const p4 = position(straightLeg, 1);
    const steps = [dist(p0, p1), dist(p1, p2), dist(p2, p3), dist(p3, p4)];
    for (const s of steps) expect(s).toBeCloseTo(2.5, 4);
  });

  it('places t=0.5 at the half-arc-length point of an asymmetric L-path', () => {
    // Legs of length 2 then 8 (total 10). Half arc length (5) sits 3 units up the long leg.
    const leg: MovementLeg = {
      path: [V(0, 0, 0), V(0, 2, 0), V(8, 2, 0)],
      departed_at: 0,
      eta: 1,
    };
    const mid = position(leg, 0.5);
    // Corner is at (0,2); 3 units along +X from there → (3,2). Catmull-Rom rounds the
    // corner slightly, so allow a small tolerance rather than exact equality.
    expect(mid.x).toBeGreaterThan(2.0);
    expect(mid.x).toBeLessThan(4.0);
    expect(mid.y).toBeCloseTo(2, 0);
    // Distinct from the *raw* (non-arc-length) midpoint, proving reparameterisation ran.
    const raw = createCatmullRom(leg.path).getPoint(0.5);
    expect(dist(mid, raw)).toBeGreaterThan(0.5);
  });
});

// ————————————————————————————————————————————————————————————————————————
// heading — unit tangent in the direction of travel
// ————————————————————————————————————————————————————————————————————————

describe('heading', () => {
  it('points along the direction of travel and is unit length', () => {
    const h = heading(straightLeg, 0.5);
    expectVecClose(h, V(1, 0, 0));
    expect(Math.hypot(h.x, h.y, h.z)).toBeCloseTo(1, 6);
  });

  it('is the zero vector for a single-waypoint (directionless) path', () => {
    const parked: MovementLeg = { path: [V(3, 2, 1)], departed_at: 0, eta: 10 };
    expectVecClose(heading(parked, 0.5), V(0, 0, 0));
  });

  it('turns to follow a bend in the path', () => {
    const leg: MovementLeg = {
      path: [V(0, 0, 0), V(5, 0, 0), V(5, 5, 0)],
      departed_at: 0,
      eta: 1,
    };
    const start = heading(leg, 0); // heading out along +X
    const end = heading(leg, 1); // heading in along +Y
    expect(start.x).toBeGreaterThan(0.9);
    expect(end.y).toBeGreaterThan(0.9);
  });
});

// ————————————————————————————————————————————————————————————————————————
// sampleAt — the combined time → (t, position, heading) entry point
// ————————————————————————————————————————————————————————————————————————

describe('sampleAt', () => {
  it('combines progressAt + position + heading at a wall-clock time', () => {
    const s = sampleAt(straightLeg, 1500);
    expect(s.t).toBeCloseTo(0.5, 10);
    expectVecClose(s.position, V(5, 0, 0));
    expectVecClose(s.heading, V(1, 0, 0));
  });

  it('pins to the origin before departure and the destination after ETA', () => {
    expectVecClose(sampleAt(straightLeg, 0).position, V(0, 0, 0));
    expectVecClose(sampleAt(straightLeg, 5000).position, V(10, 0, 0));
  });

  it('agrees with position()/heading() for the same computed t (single shared truth)', () => {
    const now = 1600;
    const s = sampleAt(straightLeg, now);
    const t = progressAt(straightLeg, now);
    expect(s.position).toEqual(position(straightLeg, t));
    expect(s.heading).toEqual(heading(straightLeg, t));
  });
});

// ————————————————————————————————————————————————————————————————————————
// createCatmullRom — direct curve behaviour
// ————————————————————————————————————————————————————————————————————————

describe('createCatmullRom', () => {
  it('throws on an empty path', () => {
    expect(() => createCatmullRom([])).toThrow();
  });

  it('reports total arc length equal to the straight distance for two points', () => {
    const curve = createCatmullRom([V(0, 0, 0), V(0, 0, 10)]);
    expect(curve.length).toBeCloseTo(10, 3);
  });

  it('interpolates each interior waypoint exactly at its raw-parameter node', () => {
    const pts = [V(0, 0, 0), V(2, 3, 0), V(6, 3, 4)];
    const curve = createCatmullRom(pts);
    // For n points there are n-1 segments; waypoint i sits at raw u = i/(n-1).
    expectVecClose(curve.getPoint(0), pts[0]);
    expectVecClose(curve.getPoint(0.5), pts[1]);
    expectVecClose(curve.getPoint(1), pts[2]);
  });
});

// ————————————————————————————————————————————————————————————————————————
// Framework-agnostic guarantee (roadmap: usable by BOTH server and client)
// ————————————————————————————————————————————————————————————————————————

describe('purity / dependency guarantee', () => {
  it('imports neither three.js nor React', () => {
    // Resolved from the project root (vitest's cwd) so it works under any test
    // environment — `import.meta.url` is not a file:// URL under jsdom.
    const src = readFileSync(resolve(process.cwd(), 'src/lib/movement.ts'), 'utf8');
    expect(src).not.toMatch(/from\s+['"]three['"]/);
    expect(src).not.toMatch(/from\s+['"]@react-three\//);
    expect(src).not.toMatch(/from\s+['"]react['"]/);
  });
});
