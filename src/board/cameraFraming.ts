/**
 * cameraFraming.ts — where to put the camera so a thing fits on screen.
 *
 * The board's opening view used to be three hardcoded numbers (`[0, 76, 80]`, fov 44), and from
 * there the near planets ran off the bottom of the frame. The founder, 2026-12-02: "it is very
 * difficult to see all the planets at once, and even to see the top of one planet itself is really
 * hard."
 *
 * So the distance is computed instead, from what has to fit and the shape of the window it has to
 * fit in — which also means a narrow window pulls back rather than cropping, and focusing a single
 * planet uses the same arithmetic with a smaller subject.
 *
 * **Perspective, not a flat plan.** The obvious version of this — work out how wide the frame is at
 * the distance of the TARGET and make the board fit that — is wrong, and wrong in the direction
 * that crops. Tilted 46° the near edge of the board is some 45 units closer to the camera than the
 * middle, so it subtends far more angle than its size at the target plane suggests. The fit here is
 * on the subject's CORNERS in camera space, which is exact (see `fitDistance`).
 *
 * Angles here are POLAR, measured from straight down (+Y): 0 looks at the board from directly
 * overhead, π/2 from the horizon. Pure: no three.js, no React.
 */
import type { BoardGeometry } from '../lib/boardGeometry';
import { planetCenter, SLOT_COUNT } from '../lib/boardGeometry';
import type { CameraPose } from './cameraPose';

/** How the view is shaped: the lens, the window, and how steeply the camera looks down. */
export interface Framing {
  /** Vertical field of view, in degrees — the `fov` the Canvas camera is built with. */
  fovDeg: number;
  /** Viewport width ÷ height. */
  aspect: number;
  /** Polar angle from straight down (+Y), in radians. */
  polar: number;
  /** Breathing room around the subject; 1 fits it exactly to the frame edges. */
  margin?: number;
  /** Clamp to the orbit controls' own limits, so a computed pose is always reachable by hand. */
  minDistance?: number;
  maxDistance?: number;
}

/** What has to fit: a patch of ground, and how far it stands up off that ground. */
export interface Subject {
  /** Full width of the ground it covers (X), in world units — and its depth too, unless `depth`
   * says otherwise. */
  extent: number;
  /**
   * Full depth (Z), when the subject is not square.
   *
   * The board is as wide as it is deep, so it never needed this. A lineup of labelled rows is
   * much deeper than it is wide, and calling it square would fit a width that is not there —
   * pushing the camera far enough back to leave a third of the screen empty above and below.
   */
  depth?: number;
  /** How high its peaks rise above the ground plane. */
  height?: number;
}

/** The tilt the board has always opened at — `[0, 76, 80]` looking at the origin. */
export const DEFAULT_POLAR = Math.atan2(80, 76);

/**
 * Looking at ONE planet, the camera comes most of the way over the top of it, because that is the
 * thing that was hard to do by hand: "even to see the top of one planet itself is really hard".
 */
export const FOCUS_POLAR = (25 * Math.PI) / 180;

/** Terrain peaks stand about this far above the datum (`LABEL_HEIGHT` clears them at +14). */
export const PLANET_PEAK_HEIGHT = 12;

/** The square of ground the whole board occupies: the outermost planet edges, corner to corner. */
export function boardExtent(geo: BoardGeometry): number {
  let far = 0;
  for (let slot = 0; slot < SLOT_COUNT; slot += 1) {
    const c = planetCenter(slot, geo);
    far = Math.max(far, Math.abs(c.x), Math.abs(c.z));
  }
  return 2 * (far + geo.planetRadius);
}

/**
 * How far back the camera must sit for `subject` to fit on screen, in full, at this tilt.
 *
 * Exact, and closed-form. Put the camera at `target + d·u`, where `u = (0, cos p, sin p)`. In that
 * camera's frame right is `(1, 0, 0)`, up is `(0, sin p, −cos p)` and forward is `(0, −cos p, −sin p)`,
 * so for a corner `w` measured FROM the target:
 *
 *     x = w.x                              (does not move with d)
 *     y = w.y·sin p − w.z·cos p            (does not move with d)
 *     z = d − w.y·cos p − w.z·sin p        (moves with d, one-for-one)
 *
 * The corner is on screen while `|x| ≤ z·tan(½fov)·aspect` and `|y| ≤ z·tan(½fov)`. Both are linear
 * in `d`, so each corner states a minimum distance outright and the answer is the largest of them —
 * no iteration, and no assumption that the subject is flat against the target plane.
 */
export function fitDistance(subject: Subject | number, framing: Framing): number {
  const { extent, depth, height = 0 } =
    typeof subject === 'number' ? { extent: subject, depth: undefined } : subject;
  const { fovDeg, aspect, polar, margin = 1.12, minDistance = 0, maxDistance = Infinity } = framing;

  // The margin is room around the subject, so it shrinks the frame rather than growing the corners.
  const room = Math.max(1, margin);
  const tanY = Math.tan((Math.max(1, fovDeg) * Math.PI) / 360) / room;
  const tanX = tanY * Math.max(0.2, aspect);

  const halfX = Math.max(0, extent) / 2;
  const halfZ = Math.max(0, depth ?? extent) / 2;
  const sin = Math.sin(polar);
  const cos = Math.cos(polar);

  let needed = 0;
  for (const wy of [0, Math.max(0, height)]) {
    for (const wz of [-halfZ, halfZ]) {
      // |x| is the same at both ±halfX, so one side of the box settles the width.
      const y = wy * sin - wz * cos;
      const toward = wy * cos + wz * sin; // how much nearer the camera this corner is
      needed = Math.max(needed, halfX / tanX + toward, Math.abs(y) / tanY + toward);
    }
  }
  return Math.min(maxDistance, Math.max(minDistance, needed));
}

/** The camera pose that frames `subject` centred on `center`. */
export function fitPose(
  center: { x: number; z: number },
  subject: Subject | number,
  framing: Framing,
): CameraPose {
  const d = fitDistance(subject, framing);
  return {
    position: [center.x, d * Math.cos(framing.polar), center.z + d * Math.sin(framing.polar)],
    target: [center.x, 0, center.z],
  };
}

/** The opening view: the whole board, with room around it. */
export const boardPose = (geo: BoardGeometry, framing: Omit<Framing, 'polar'> & { polar?: number }): CameraPose =>
  fitPose(
    { x: 0, z: 0 },
    { extent: boardExtent(geo), height: PLANET_PEAK_HEIGHT },
    // A wider margin than a bare fit: the clock, the piece panel and the nation labels all sit over
    // the corners of the canvas, so planets pressed against the frame edge are still half-hidden.
    { polar: DEFAULT_POLAR, margin: 1.2, ...framing },
  );

/**
 * A view of ONE planet, from most of the way above it.
 *
 * The other half of this is the TARGET: with the orbit centre on the planet instead of the middle
 * of the board, the drag that takes the camera the rest of the way overhead swings around the
 * planet rather than around the board — getting there by hand was pan, then rotate, then pan again.
 * A tighter margin than the board's: one planet is the subject, so it should fill the frame.
 */
export function planetPose(
  slot: number,
  geo: BoardGeometry,
  framing: Omit<Framing, 'polar'> & { polar?: number },
): CameraPose {
  const c = planetCenter(slot, geo);
  return fitPose(
    c,
    { extent: 2 * geo.planetRadius, height: PLANET_PEAK_HEIGHT },
    { polar: FOCUS_POLAR, margin: 1.3, ...framing },
  );
}
