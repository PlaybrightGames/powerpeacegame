import { Box3, Matrix4, type BufferGeometry, type Object3D } from 'three';

/** Scratch objects — allocated once, reused every frame. */
const toFrame = new Matrix4();
const nodeToFrame = new Matrix4();
const part = new Box3();

/**
 * Bounding box of `object`'s geometry, in `frame`'s own coordinates (world space when `frame` is
 * null).
 *
 * `Box3.setFromObject` measures in WORLD space, which is the wrong ruler for anything inside a
 * spinning planet: an axis-aligned world box around a turning shape changes size as it turns. For
 * square planet art that box is 1.41× wider at 45° than at 0°, so a fit driven by it shrank the
 * planet to 71% and back four times per turn while the pieces standing on it stayed put — which is
 * how pieces came to hang in the air. Measured in the frame that spins WITH the model, the box (and
 * so the fit) no longer depends on the spin at all.
 *
 * Uses each geometry's cached bounding box, so this is O(meshes), not O(vertices).
 */
export function measureInFrame(object: Object3D, frame: Object3D | null, target: Box3 = new Box3()): Box3 {
  target.makeEmpty();
  object.updateWorldMatrix(true, true);
  if (frame) toFrame.copy(frame.matrixWorld).invert();
  else toFrame.identity();

  object.traverse((node) => {
    const geometry = (node as { geometry?: BufferGeometry }).geometry;
    if (!geometry?.isBufferGeometry) return;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!geometry.boundingBox || geometry.boundingBox.isEmpty()) return;
    nodeToFrame.multiplyMatrices(toFrame, node.matrixWorld);
    target.union(part.copy(geometry.boundingBox).applyMatrix4(nodeToFrame));
  });
  return target;
}
