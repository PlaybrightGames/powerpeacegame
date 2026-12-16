// Unit tests for the missile arc (founder, round 3 — R3-4): a smooth parabola-like path that starts
// and ends on the straight line, with the nose along its exact tangent.
import { describe, it, expect } from 'vitest';
import {
  MISSILE_ARC_MAX_PEAK,
  MISSILE_ARC_MIN_PEAK,
  MISSILE_ARC_PEAK_PER_DISTANCE,
  arcLift,
  arcPath,
  arcPeak,
  arcPoint,
  arcTangent,
  groundDistance,
  noseAttitude,
  noseRotation,
  type Vec3,
} from './missileArc';

const from: Vec3 = [0, 0, 0];
const to: Vec3 = [40, 2, 0];
const peak = arcPeak(groundDistance(from, to)); // 40 × 0.25 = 10

/** Where the rotation sends a nose that points along +Y — three.js Euler order 'YXZ' (Ry · Rx). */
function rotateUp({ x, y }: { x: number; y: number }): [number, number, number] {
  const [vx, vy, vz] = [0, Math.cos(x), Math.sin(x)]; // Rx(x) · (0, 1, 0)
  return [vx * Math.cos(y) + vz * Math.sin(y), vy, -vx * Math.sin(y) + vz * Math.cos(y)]; // Ry(y)
}
const unit = (v: readonly number[]) => {
  const n = Math.hypot(...v);
  return v.map((c) => c / n);
};

describe('arcPeak — how high, by distance', () => {
  it('is a quarter of the ground distance in the middle range', () => {
    expect(MISSILE_ARC_PEAK_PER_DISTANCE).toBe(0.25);
    expect(peak).toBe(10);
    expect(arcPeak(60)).toBe(15);
  });
  it('is clamped: never under the minimum, never over the maximum', () => {
    expect(arcPeak(0)).toBe(MISSILE_ARC_MIN_PEAK);
    expect(arcPeak(2.6)).toBe(MISSILE_ARC_MIN_PEAK);
    expect(arcPeak(150)).toBe(MISSILE_ARC_MAX_PEAK);
    expect(arcPeak(Number.NaN)).toBe(MISSILE_ARC_MIN_PEAK);
    expect(arcPeak(-5)).toBe(MISSILE_ARC_MIN_PEAK);
  });
  it('measures ground distance only: height does not count', () => {
    expect(groundDistance([0, 0, 0], [3, 50, 4])).toBe(5);
  });
});

describe('arcLift / arcPoint — the path', () => {
  it('adds nothing at the ends, the whole peak half-way', () => {
    expect(arcLift(0, 10)).toBe(0);
    expect(arcLift(0.5, 10)).toBe(10);
    expect(arcLift(1, 10)).toBe(0);
    expect(arcLift(0.25, 10)).toBe(7.5);
  });
  it('starts on the launch point and ends on the target exactly', () => {
    expect(arcPoint(from, to, 0, peak)).toEqual([0, 0, 0]);
    expect(arcPoint(from, to, 1, peak)).toEqual([40, 2, 0]);
  });
  it('is the peak above the straight line half-way', () => {
    expect(arcPoint(from, to, 0.5, peak)).toEqual([20, 1 + 10, 0]);
  });
  it('clamps progress outside 0..1 to the ends', () => {
    expect(arcPoint(from, to, -0.2, peak)).toEqual([0, 0, 0]);
    expect(arcPoint(from, to, 1.3, peak)).toEqual([40, 2, 0]);
    expect(arcLift(Number.NaN, 10)).toBe(0);
  });
  it('is continuous: no jump between nearby moments', () => {
    for (let s = 0; s < 1; s += 0.01) {
      const a = arcPoint(from, to, s, peak);
      const b = arcPoint(from, to, s + 0.001, peak);
      expect(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])).toBeLessThan(0.1);
    }
  });
});

describe('arcTangent / noseAttitude — which way the nose points', () => {
  it('pitches up before the top, about level at it, down after', () => {
    expect(noseAttitude(arcTangent(from, to, 0, peak)).pitch).toBeGreaterThan(0.7); // ~45°
    expect(noseAttitude(arcTangent(from, to, 0.25, peak)).pitch).toBeGreaterThan(0);
    // The top of the curve is a touch past half-way here, because the target sits 2 higher.
    const top = 0.5 + (to[1] - from[1]) / (8 * peak);
    expect(noseAttitude(arcTangent(from, to, top, peak)).pitch).toBeCloseTo(0, 12);
    expect(Math.abs(noseAttitude(arcTangent(from, to, 0.5, peak)).pitch)).toBeLessThan(0.06);
    expect(noseAttitude(arcTangent(from, to, 0.75, peak)).pitch).toBeLessThan(0);
    expect(noseAttitude(arcTangent(from, to, 1, peak)).pitch).toBeLessThan(-0.7);
  });
  it('turns smoothly: pitch only ever falls, a little at a time', () => {
    let last = Infinity;
    for (let s = 0; s <= 1.0001; s += 0.01) {
      const pitch = noseAttitude(arcTangent(from, to, s, peak)).pitch;
      expect(pitch).toBeLessThan(last);
      if (last !== Infinity) expect(last - pitch).toBeLessThan(0.05);
      last = pitch;
    }
  });
  it('matches the slope of the path itself (an exact derivative)', () => {
    const s = 0.3;
    const h = 1e-6;
    const a = arcPoint(from, to, s - h, peak);
    const b = arcPoint(from, to, s + h, peak);
    const numeric = [0, 1, 2].map((i) => (b[i] - a[i]) / (2 * h));
    arcTangent(from, to, s, peak).forEach((v, i) => expect(v).toBeCloseTo(numeric[i], 4));
  });
  it('faces the heading: yaw from +Z toward +X, none when straight up', () => {
    expect(noseAttitude([1, 0, 0]).yaw).toBeCloseTo(Math.PI / 2, 12);
    expect(noseAttitude([0, 0, 1]).yaw).toBe(0);
    expect(noseAttitude([0, 0, -1]).yaw).toBeCloseTo(Math.PI, 12);
    expect(noseAttitude([0, 5, 0])).toEqual({ pitch: Math.PI / 2, yaw: null });
  });
});

describe('noseRotation — turns upright art (nose +Y) onto the direction of travel', () => {
  it.each([
    [[1, 1, 0]],
    [[0, -1, 2]],
    [[-3, 0.5, -1]],
    [[2, -4, 1]],
    [[0, 0, 1]],
  ])('sends +Y along %j', (direction) => {
    const nose = rotateUp(noseRotation(direction as unknown as Vec3));
    const want = unit(direction);
    nose.forEach((v, i) => expect(v).toBeCloseTo(want[i], 12));
  });
  it('leaves straight up as upright', () => {
    expect(noseRotation([0, 1, 0])).toEqual({ x: 0, y: 0 });
  });
});

describe('arcPath — the dashed line ahead', () => {
  it('runs from where the missile is now to the target, on the arc', () => {
    const path = arcPath(from, to, 0.4, peak, 6);
    expect(path).toHaveLength(7);
    expect(path[0]).toEqual(arcPoint(from, to, 0.4, peak));
    expect(path[3]).toEqual(arcPoint(from, to, 0.7, peak));
    expect(path[6]).toEqual([40, 2, 0]);
  });
  it('is empty once it has arrived, and has at least one segment', () => {
    expect(arcPath(from, to, 1, peak, 8)).toEqual([]);
    expect(arcPath(from, to, 0, peak, 0)).toHaveLength(2);
  });
});
