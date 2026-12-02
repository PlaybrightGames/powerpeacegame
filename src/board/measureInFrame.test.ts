import { describe, it, expect } from 'vitest';
import { Box3, BoxGeometry, Group, Mesh, Vector3 } from 'three';
import { measureInFrame } from './measureInFrame';

/** A square 2 × 0.1 × 2 plate — the shape of square planet art (Acra). */
function plate(): Mesh {
  return new Mesh(new BoxGeometry(2, 0.1, 2));
}

describe('measureInFrame', () => {
  it('does not change size as the frame spins (the floating-pieces bug)', () => {
    const spin = new Group();
    const model = plate();
    spin.add(model);
    for (const deg of [0, 15, 30, 45, 60, 75, 90]) {
      spin.rotation.y = (deg * Math.PI) / 180;
      const size = measureInFrame(model, spin).getSize(new Vector3());
      expect(size.x, `${deg}°`).toBeCloseTo(2, 9);
      expect(size.z, `${deg}°`).toBeCloseTo(2, 9);
    }
  });

  it('is exactly the world box that used to breathe — 1.41× wider at 45°', () => {
    // Pins the failure it replaces, so nobody swaps setFromObject back in believing it equivalent.
    const spin = new Group();
    const model = plate();
    spin.add(model);
    spin.rotation.y = Math.PI / 4;
    // setFromObject only refreshes the object's OWN matrix; the renderer refreshes parents each
    // frame, so do that here to reproduce what the board actually measured.
    spin.updateMatrixWorld(true);
    expect(new Box3().setFromObject(model).getSize(new Vector3()).x).toBeCloseTo(2 * Math.SQRT2, 6);
  });

  it('includes transforms BELOW the frame — the fit reads its own scale and offset back off it', () => {
    const frame = new Group();
    const slot = new Group();
    slot.scale.setScalar(0.5);
    slot.position.y = 3;
    const model = plate();
    slot.add(model);
    frame.add(slot);
    frame.rotation.y = 1.1; // and the frame's own spin still does not leak in
    frame.position.set(40, 7, -40); // nor its position
    const box = measureInFrame(model, frame);
    expect(box.getSize(new Vector3()).x).toBeCloseTo(1, 9);
    expect(box.min.y).toBeCloseTo(3 - 0.025, 9);
  });

  it('measures in world space when there is no frame', () => {
    const model = plate();
    model.position.set(5, 1, 0);
    const box = measureInFrame(model, null);
    // Geometry is Float32, so compare to float precision.
    expect(box.min.x).toBeCloseTo(4, 6);
    expect(box.max.y).toBeCloseTo(1.05, 6);
  });

  it('reports an empty box for something with no geometry yet (the model is still loading)', () => {
    expect(measureInFrame(new Group(), null).isEmpty()).toBe(true);
  });
});
