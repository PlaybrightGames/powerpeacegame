/**
 * fitModel.ts — the arithmetic behind {@link FittedModel}, as pure functions.
 *
 * Fitting a model is two numbers: how much to scale it (a fixed constant for
 * pieces, or whatever fits a planet to its slot) and how far to move it vertically so it sits where it was asked to sit. Both are
 * computed every frame from a MEASURED bounding box, because the model arrives asynchronously — so
 * they have to be a self-correcting iteration rather than a one-shot calculation, and that is
 * exactly the kind of thing worth having in a pure, tested function instead of inside a render loop.
 *
 * Pure: no three.js, no React.
 */

/** Scale that makes a model of measured width `widest` occupy `footprint` world units. */
export function fitScale(widest: number, footprint: number): number | null {
  if (!Number.isFinite(widest) || widest <= 0) return null;
  if (!Number.isFinite(footprint) || footprint <= 0) return null;
  return footprint / widest;
}

/** How a model is sized: a fixed scale (pieces), or fitted to a footprint (planets). */
export type Sizing = { scale: number } | { footprint: number };

/**
 * The scale to apply: the fixed one when the caller gave it, otherwise the one that fits the
 * measured `widest` to the footprint. A fixed scale ignores `widest` entirely — that is the point:
 * the artist's authored size is kept, not re-derived from the mesh.
 */
export function resolveScale(widest: number, sizing: Sizing): number | null {
  if ('scale' in sizing) {
    return Number.isFinite(sizing.scale) && sizing.scale > 0 ? sizing.scale : null;
  }
  return fitScale(widest, sizing.footprint);
}

export interface AnchorInput {
  /** The measured anchor — the model's world-space lowest point, or its world centre. */
  anchorWorldY: number;
  /** World Y of the group the model is being placed INTO. */
  parentWorldY: number;
  /** The vertical offset currently applied to the fitting group, in its parent's space. */
  currentY: number;
  /** The scale currently applied to the fitting group. */
  appliedScale: number;
  /** The scale about to be applied. */
  nextScale: number;
  /** Extra shift after the fit, in world units. Negative sinks the model. */
  lift?: number;
}

/**
 * Vertical offset that lands the model's anchor on its PARENT's origin.
 *
 * The subtlety, and a bug this function exists to keep fixed: the anchor is measured in WORLD
 * space, but the offset is applied in the parent's space. Subtracting only the offset already
 * applied (`currentY`) leaves the parent's own height in the number, and the iteration then
 * converges on "the model's base sits at world Y = 0" — correct only while the parent happens to
 * be at the origin.
 *
 * That held for planets, whose tile groups sit at y=0, and quietly broke every piece placed ON one:
 * a marker group positioned at its cell's height had its model dragged back down to the planet's
 * base plane, i.e. under the terrain. It showed up as a truck that could only be seen from beneath
 * the planet, and pieces sunk deepest on the moon, whose ground is highest above that plane.
 * Subtracting `parentWorldY` too is the whole fix: the anchor lands on the parent's origin, wherever
 * that is. Parents here only translate and spin about Y, so decomposing the world Y like this is
 * exact.
 */
export function fitAnchorY({
  anchorWorldY,
  parentWorldY,
  currentY,
  appliedScale,
  nextScale,
  lift = 0,
}: AnchorInput): number | null {
  if (!Number.isFinite(appliedScale) || appliedScale <= 0) return null;
  if (!Number.isFinite(nextScale) || nextScale <= 0) return null;
  const localAnchor = (anchorWorldY - parentWorldY - currentY) / appliedScale;
  if (!Number.isFinite(localAnchor)) return null;
  return -localAnchor * nextScale + lift;
}
