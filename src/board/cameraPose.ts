/**
 * cameraPose.ts — where the board camera was left, so coming back to the Board tab shows the view
 * you left, not the opening overview.
 *
 * In the tabbed shell the board UNMOUNTS when another tab is selected (`isBoardMounted`), so the
 * camera is rebuilt from its defaults on every return — you lose the planet you had zoomed into.
 * The founder, 2026-11-29: "switching back to board should show the same view the board was left
 * off on."
 *
 * **It lasts for the page, and no longer.** This began life in `localStorage`, which meant a
 * close-up became the view the board opened on for ever — every reload, every new day, with no
 * control to get back out: "it is very difficult to see all the planets at once" (founder,
 * 2026-12-02). A tab switch is what the request was about, and a module-level variable already
 * outlives that, since the module stays loaded while the component comes and goes. A reload now
 * opens on the computed overview (`cameraFraming.boardPose`).
 *
 * Pure and serialisable: no three.js, no React, so the validation is unit-testable.
 */

/** Camera position and the point it orbits, both in world units. */
export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

/**
 * Anything further out than this is not a view worth restoring — it is a mis-scroll, and the
 * board's own `maxDistance` is 360. Guards a pose that would come back showing empty space.
 */
const MAX_DISTANCE = 400;

/** The pose for this page's lifetime. Deliberately not persisted — see the note above. */
let cached: CameraPose | null = null;

function triple(value: unknown): [number, number, number] | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const out = value.map(Number);
  if (out.some((n) => !Number.isFinite(n))) return null;
  return [out[0], out[1], out[2]];
}

/** A pose is usable only if both points are real and the camera is not parked at infinity. */
export function validPose(value: unknown): CameraPose | null {
  if (!value || typeof value !== 'object') return null;
  const position = triple((value as CameraPose).position);
  const target = triple((value as CameraPose).target);
  if (!position || !target) return null;
  const d = Math.hypot(position[0] - target[0], position[1] - target[1], position[2] - target[2]);
  if (!(d > 0) || d > MAX_DISTANCE) return null;
  return { position, target };
}

/** The pose to open on, or null to frame the whole board afresh. */
export function loadCameraPose(): CameraPose | null {
  return cached;
}

/** Remember a pose for the rest of this page's life. */
export function saveCameraPose(pose: CameraPose): void {
  const ok = validPose(pose);
  if (ok) cached = ok;
}

/** Forget the remembered view, so the board frames itself again. Behind "Reset view". */
export function clearCameraPose(): void {
  cached = null;
}
