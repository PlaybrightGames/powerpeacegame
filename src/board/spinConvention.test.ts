/**
 * The engine and the renderer must agree on where a spinning planet's cells are.
 *
 * The board DRAWS a piece as a child of the planet's spinning group; the engine COMPUTES a cell's
 * world position with `boardGeometry.planetLocalToWorld` (cross-planet routing plans rim launches
 * from it). They used to rotate in opposite senses — three.js `rotation.y` turns +X toward −Z,
 * `rotateXZ` turns +X toward +Z — so everywhere but 0° and 180° the engine's cell was the mirror
 * of the drawn one. `toThreeRotationY` is the single conversion; this pins it.
 */
import { describe, it, expect } from 'vitest';
import { Group, Object3D, Vector3 } from 'three';
import { planetCenter, planetLocalToWorld } from '../lib/boardGeometry';
import { axialToWorld } from '../lib/hex';
import { planetLayout } from '../lib/planetPresets';
import { planetRotationAngle, toThreeRotationY, type SpinDirection } from '../lib/rotation';

/**
 * Build the board's tile hierarchy — tile group at the slot centre, spin group inside it — and
 * return where a point at planet-local (x, z) is drawn in the world.
 */
function drawnAt(slot: number, angle: number, x: number, z: number): Vector3 {
  const c = planetCenter(slot);
  const tile = new Group();
  tile.position.set(c.x, 0, c.z);
  const spin = new Group();
  spin.rotation.y = toThreeRotationY(angle);
  tile.add(spin);
  const piece = new Object3D();
  piece.position.set(x, 0, z);
  spin.add(piece);
  tile.updateMatrixWorld(true);
  return piece.getWorldPosition(new Vector3());
}

/** Where a hex cell is drawn in the world. */
function drawnWorld(slot: number, angle: number, q: number, r: number): Vector3 {
  const local = axialToWorld({ q, r }, planetLayout());
  return drawnAt(slot, angle, local.x, local.z);
}

describe('spin convention', () => {
  it('the drawn cell and the engine’s cell are the same point, for every direction and time', () => {
    const directions: SpinDirection[] = ['clockwise', 'counterclockwise'];
    for (const direction of directions) {
      for (const [interval, progress] of [[0, 0], [1, 0.3], [3, 0.75], [7, 0.1], [12, 0.5]]) {
        const angle = planetRotationAngle(interval, progress, direction);
        for (const slot of [0, 1, 2, 3]) {
          const drawn = drawnWorld(slot, angle, 4, -2);
          const engine = planetLocalToWorld({ q: 4, r: -2 }, slot, angle, planetLayout());
          expect(drawn.x).toBeCloseTo(engine.x, 9);
          expect(drawn.z).toBeCloseTo(engine.z, 9);
        }
      }
    }
  });

  it('“clockwise” really is clockwise seen from above', () => {
    // From above (+Y looking down) with +X to the right, +Z points DOWN the screen, so a clockwise
    // turn carries a point on +X toward +Z. A raw point ON the +X axis is used (a hex cell is not
    // on it), and slot 0's centre is subtracted to look at the spin alone.
    const c = planetCenter(0);
    const cw = drawnAt(0, planetRotationAngle(0, 0.5, 'clockwise'), 5, 0);
    expect(cw.z - c.z).toBeGreaterThan(0);
    const ccw = drawnAt(0, planetRotationAngle(0, 0.5, 'counterclockwise'), 5, 0);
    expect(ccw.z - c.z).toBeLessThan(0);
  });
});
