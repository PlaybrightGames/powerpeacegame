import { describe, it, expect } from 'vitest';
import {
  boardExtent,
  boardPose,
  DEFAULT_POLAR,
  FOCUS_POLAR,
  fitDistance,
  fitPose,
  planetPose,
} from './cameraFraming';
import { DEFAULT_GEOMETRY, planetCenter } from '../lib/boardGeometry';

/** The old hardcoded opening view, for comparison. */
const OLD = { position: [0, 76, 80], distance: Math.hypot(76, 80) };
const FOV = 44;

/**
 * Where a corner of the subject lands in the camera's own frame — the thing the fit is really about.
 *
 * Deliberately written out here rather than imported: the test projects the subject by hand so it
 * checks the ANSWER (is the board on screen?) and not the module's own arithmetic.
 */
function project(w: { x: number; y: number; z: number }, d: number, polar: number) {
  const sin = Math.sin(polar);
  const cos = Math.cos(polar);
  return { x: w.x, y: w.y * sin - w.z * cos, z: d - w.y * cos - w.z * sin };
}

/** Is every corner of an `extent`-wide, `height`-tall block on screen from `d`, with `margin` spare? */
function fits(
  extent: number,
  height: number,
  d: number,
  polar: number,
  aspect: number,
  margin = 1.12,
): boolean {
  const half = extent / 2;
  const tanY = Math.tan((FOV * Math.PI) / 360) / margin;
  for (const x of [-half, half])
    for (const y of [0, height])
      for (const z of [-half, half]) {
        const p = project({ x, y, z }, d, polar);
        if (!(p.z > 0)) return false;
        if (Math.abs(p.x) > p.z * tanY * aspect + 1e-9) return false;
        if (Math.abs(p.y) > p.z * tanY + 1e-9) return false;
      }
  return true;
}

describe('boardExtent', () => {
  it('is the four planets corner to corner, not the box', () => {
    // Centres at ±37.5, radius 25 → the outermost edges are at ±62.5.
    expect(boardExtent(DEFAULT_GEOMETRY)).toBe(125);
    expect(boardExtent({ boxSize: 60, planetRadius: 9 })).toBe(48);
  });
});

describe('fitDistance', () => {
  it('actually fits — every corner lands inside the frame, at any window shape', () => {
    for (const aspect of [0.8, 1, 1.33, 1.46, 1.78, 2.4]) {
      const d = fitDistance({ extent: 125, height: 12 }, { fovDeg: FOV, aspect, polar: DEFAULT_POLAR });
      expect(fits(125, 12, d, DEFAULT_POLAR, aspect)).toBe(true);
      // ...and not wastefully far: a little nearer and something would be cut off.
      expect(fits(125, 12, d - 2, DEFAULT_POLAR, aspect)).toBe(false);
    }
  });

  it('accounts for the NEAR edge being closer than the middle, which is what cropped the board', () => {
    // The flat-plan answer — fit the board to the frame measured at the TARGET — looks generous and
    // still cuts the near planets off, because tilted 46° that edge is ~45 units closer in.
    const aspect = 1280 / 820;
    const flatPlan = (125 * 1.12 * Math.cos(DEFAULT_POLAR)) / (2 * Math.tan((FOV * Math.PI) / 360));
    expect(fits(125, 12, flatPlan, DEFAULT_POLAR, aspect, 1)).toBe(false);

    const d = fitDistance({ extent: 125, height: 12 }, { fovDeg: FOV, aspect, polar: DEFAULT_POLAR });
    expect(d).toBeGreaterThan(flatPlan);
    expect(fits(125, 12, d, DEFAULT_POLAR, aspect)).toBe(true);
  });

  it('stands further back than the view it replaces — the one the founder could not see the board in', () => {
    const aspect = 1280 / 820;
    expect(fits(125, 12, OLD.distance, DEFAULT_POLAR, aspect, 1)).toBe(false); // the complaint, measured
    const d = fitDistance({ extent: 125, height: 12 }, { fovDeg: FOV, aspect, polar: DEFAULT_POLAR });
    expect(d).toBeGreaterThan(OLD.distance);
  });

  it('pulls back for a narrow window instead of cropping the sides off', () => {
    const wide = fitDistance(125, { fovDeg: FOV, aspect: 2, polar: DEFAULT_POLAR });
    const narrow = fitDistance(125, { fovDeg: FOV, aspect: 0.9, polar: DEFAULT_POLAR });
    expect(narrow).toBeGreaterThan(wide);
  });

  it('fits from every angle, and stands furthest back from overhead', () => {
    // Straight down shows the full 125-unit depth at once, so that is the costliest view. The tilt
    // the board opens at is the cheapest — from near the horizon the depth collapses, but the near
    // edge comes right up to the lens, which costs distance again.
    const angles = [0, FOCUS_POLAR, DEFAULT_POLAR, Math.PI / 2.05];
    const at = (polar: number) =>
      fitDistance({ extent: 125, height: 12 }, { fovDeg: FOV, aspect: 1.6, polar });
    for (const polar of angles) expect(fits(125, 12, at(polar), polar, 1.6)).toBe(true);
    for (const polar of angles.slice(1)) expect(at(0)).toBeGreaterThan(at(polar));
  });

  it('stays within the orbit controls own limits, so the view is reachable by hand', () => {
    expect(fitDistance(125, { fovDeg: FOV, aspect: 1.6, polar: DEFAULT_POLAR, maxDistance: 100 })).toBe(100);
    expect(fitDistance(1, { fovDeg: FOV, aspect: 1.6, polar: DEFAULT_POLAR, minDistance: 20 })).toBe(20);
  });

  it('does not divide by zero on a degenerate window or lens', () => {
    for (const bad of [{ aspect: 0 }, { aspect: -2 }, { fovDeg: 0 }]) {
      const d = fitDistance(125, { fovDeg: FOV, aspect: 1.5, polar: DEFAULT_POLAR, ...bad });
      expect(Number.isFinite(d)).toBe(true);
      expect(d).toBeGreaterThan(0);
    }
    expect(fitDistance(0, { fovDeg: FOV, aspect: 1.5, polar: DEFAULT_POLAR })).toBe(0);
  });
});

describe('fitPose', () => {
  it('keeps the board tilt it has always opened at', () => {
    const pose = fitPose({ x: 0, z: 0 }, 125, { fovDeg: FOV, aspect: 1.6, polar: DEFAULT_POLAR });
    // Same direction as [0, 76, 80], just further out.
    expect(pose.position[1] / pose.position[2]).toBeCloseTo(OLD.position[1] / OLD.position[2], 6);
    expect(pose.target).toEqual([0, 0, 0]);
  });

  it('is a pose the board will accept back', () => {
    const pose = boardPose(DEFAULT_GEOMETRY, { fovDeg: FOV, aspect: 1.6, maxDistance: 360 });
    const d = Math.hypot(...(pose.position.map((p, i) => p - pose.target[i]) as [number, number, number]));
    expect(d).toBeGreaterThan(0);
    expect(d).toBeLessThanOrEqual(360);
  });

  it('shows the whole board at the window shapes the game is actually played at', () => {
    for (const [w, h] of [[1024, 700], [1280, 820], [1440, 900], [1680, 1050], [900, 1200]]) {
      const pose = boardPose(DEFAULT_GEOMETRY, { fovDeg: FOV, aspect: w / h, maxDistance: 360 });
      const d = Math.hypot(pose.position[1], pose.position[2]);
      expect(fits(125, 12, d, DEFAULT_POLAR, w / h)).toBe(true);
    }
  });
});

describe('planetPose — double-clicking a planet', () => {
  it('puts the ORBIT TARGET on that planet, which is the whole point', () => {
    for (const slot of [0, 1, 2, 3]) {
      const c = planetCenter(slot, DEFAULT_GEOMETRY);
      const pose = planetPose(slot, DEFAULT_GEOMETRY, { fovDeg: FOV, aspect: 1.6 });
      expect(pose.target).toEqual([c.x, 0, c.z]);
      // ...and the camera sits over it, not over the middle of the board.
      expect(pose.position[0]).toBeCloseTo(c.x, 6);
    }
  });

  it('looks down on it from much higher than the board view does', () => {
    const one = planetPose(0, DEFAULT_GEOMETRY, { fovDeg: FOV, aspect: 1.6 });
    const all = boardPose(DEFAULT_GEOMETRY, { fovDeg: FOV, aspect: 1.6 });
    const tilt = (p: typeof one) => Math.atan2(p.position[2] - p.target[2], p.position[1]);
    expect(tilt(one)).toBeLessThan(tilt(all)); // nearer to straight down
    expect(tilt(one)).toBeCloseTo(FOCUS_POLAR, 6);
  });

  it('frames the one planet, so it comes in closer than the whole board', () => {
    const one = planetPose(0, DEFAULT_GEOMETRY, { fovDeg: FOV, aspect: 1.6 });
    const all = boardPose(DEFAULT_GEOMETRY, { fovDeg: FOV, aspect: 1.6 });
    const reach = (p: typeof one) => Math.hypot(p.position[1], p.position[2] - p.target[2]);
    expect(reach(one)).toBeLessThan(reach(all) * 0.6);
    expect(fits(50, 12, reach(one), FOCUS_POLAR, 1.6, 1.3)).toBe(true);
  });
});

describe('a subject that is not square', () => {
  const framing = { fovDeg: 50, aspect: 1.5, polar: DEFAULT_POLAR, margin: 1 };

  it('defaults depth to extent, so every existing caller is unaffected', () => {
    expect(fitDistance({ extent: 40 }, framing)).toBe(fitDistance({ extent: 40, depth: 40 }, framing));
  });

  it('does not fit a width the subject has not got', () => {
    // A lineup of rows: 30 across, 52 deep. On a tall narrow window — a phone — width is what
    // drives the camera back, so claiming a width of 52 strands it half as far away again.
    const phone = { ...framing, aspect: 0.6 };
    expect(fitDistance({ extent: 30, depth: 52 }, phone)).toBeLessThan(
      fitDistance({ extent: 52 }, phone),
    );
  });

  it('changes nothing on a wide window, where the deep axis is what binds', () => {
    // Worth stating: on a landscape window this costs the board's framing nothing at all.
    expect(fitDistance({ extent: 30, depth: 52 }, framing)).toBe(fitDistance({ extent: 52 }, framing));
  });

  it('still fits the deep axis, which is the one that would be cut off', () => {
    const deep = fitDistance({ extent: 30, depth: 52 }, framing);
    const shallow = fitDistance({ extent: 30, depth: 20 }, framing);
    expect(deep).toBeGreaterThan(shallow);
  });

  it('is driven by width when width is the larger axis', () => {
    expect(fitDistance({ extent: 60, depth: 10 }, framing)).toBeGreaterThan(
      fitDistance({ extent: 30, depth: 10 }, framing),
    );
  });
});
