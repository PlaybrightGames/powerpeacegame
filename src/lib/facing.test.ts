import { describe, it, expect } from 'vitest';
import { facingFromDirection, turnToward, unitFacingOf, worldFacing } from './facing';
import { facingRotationY } from './rotation';
import { rotateXZ } from './boardGeometry';

const TAU = Math.PI * 2;
/** Where a model's forward (+Z) points after three.js `rotation.y = yaw`. */
const forwardOf = (yaw: number) => ({ x: Math.sin(yaw), z: Math.cos(yaw) });
/** Smallest angle between two yaws. */
const yawGap = (a: number, b: number) => {
  const d = (((a - b) % TAU) + TAU) % TAU;
  return Math.min(d, TAU - d);
};

describe('facingFromDirection — the convention the board draws', () => {
  it('a piece drawn at the facing points (to within half a degree) along the direction', () => {
    for (let i = 0; i < 360; i += 7) {
      const a = (i * Math.PI) / 180 + 0.123;
      const dx = Math.cos(a) * 3.7;
      const dz = Math.sin(a) * 3.7;
      const f = facingFromDirection(dx, dz)!;
      const fwd = forwardOf(facingRotationY(f));
      const gap = Math.acos(Math.min(1, (fwd.x * dx + fwd.z * dz) / Math.hypot(dx, dz)));
      expect(gap).toBeLessThanOrEqual((0.5 * Math.PI) / 180 + 1e-12);
    }
  });

  it('matches the heading MovingPiece drives at (rotation.y = atan2(dx, dz))', () => {
    for (const [dx, dz] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1.5, 0.866], [-2, 3]] as const) {
      expect(yawGap(facingRotationY(facingFromDirection(dx, dz)!), Math.atan2(dx, dz))).toBeLessThan(0.0088);
    }
  });

  it('names the cardinal directions: +Z is 0, −X is 90, −Z is 180, +X is 270', () => {
    expect(facingFromDirection(0, 1)).toBe(0);
    expect(facingFromDirection(-1, 0)).toBe(90);
    expect(facingFromDirection(0, -1)).toBe(180);
    expect(facingFromDirection(1, 0)).toBe(270);
  });

  it('is always a whole degree 0..359 — a hair short of a full turn folds to 0', () => {
    expect(facingFromDirection(0.001, 1)).toBe(0); // 359.94° rounds to 360 → 0
    for (let i = 0; i < 1000; i++) {
      const f = facingFromDirection(Math.cos(i), Math.sin(i * 1.7))!;
      expect(Number.isInteger(f)).toBe(true);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(360);
    }
  });

  it('has no direction when the two points coincide, or for junk', () => {
    expect(facingFromDirection(0, 0)).toBeNull();
    expect(facingFromDirection(1e-12, -1e-12)).toBeNull();
    expect(facingFromDirection(Number.NaN, 1)).toBeNull();
  });
});

describe('worldFacing — a world direction seen from a spinning planet', () => {
  it('undoes the spin: a local direction spun into the world reads back as the local facing', () => {
    for (const angle of [0, 0.4, -1.3, 2.9, 7.5]) {
      for (const [dx, dz] of [[1, 0], [0.3, -2], [-1.5, 0.866]] as const) {
        const w = rotateXZ({ x: dx, z: dz }, angle);
        expect(worldFacing(w.x, w.z, angle)).toBe(facingFromDirection(dx, dz));
      }
    }
  });

  it('open space (angle 0) is the world frame', () => {
    expect(worldFacing(-1, 0, 0)).toBe(90);
  });
});

describe('unitFacingOf — a stored unit facing, read defensively', () => {
  it('keeps any whole degree 0..359, from a number or a numeric string', () => {
    expect(unitFacingOf(0)).toBe(0);
    expect(unitFacingOf(37)).toBe(37);
    expect(unitFacingOf(359)).toBe(359);
    expect(unitFacingOf('214')).toBe(214);
  });
  it('folds anything else to 0', () => {
    for (const v of [null, undefined, '', 'east', 360, -1, 12.5, Number.NaN]) expect(unitFacingOf(v)).toBe(0);
  });
});

describe('turnToward — a short turn, never the long way round', () => {
  it('steps by at most maxStep toward the target', () => {
    expect(turnToward(0, 1, 0.25)).toBeCloseTo(0.25);
    expect(turnToward(0, -1, 0.25)).toBeCloseTo(-0.25);
  });
  it('lands on the target when within a step', () => {
    expect(turnToward(0.9, 1, 0.25)).toBeCloseTo(1);
  });
  it('goes the short way across the ±π seam', () => {
    // 170° → −170° is 20° clockwise-through-180, not 340° back round.
    const from = (170 * Math.PI) / 180;
    const to = (-170 * Math.PI) / 180;
    const next = turnToward(from, to, 0.05);
    expect(next).toBeGreaterThan(from);
    expect(yawGap(turnToward(from, to, Infinity), to)).toBeLessThan(1e-12);
  });
  it('snaps under reduced motion (an infinite step)', () => {
    expect(yawGap(turnToward(0, 3, Infinity), 3)).toBeLessThan(1e-12);
  });
  it('treats a yaw many turns away as the same pose', () => {
    expect(yawGap(turnToward(10 * TAU + 0.1, 0.1, 0.01), 0.1)).toBeLessThan(1e-12);
  });
});
