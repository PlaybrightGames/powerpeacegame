import { describe, expect, it } from 'vitest';
import {
  Group,
  Mesh,
  MeshBasicMaterial,
  DoubleSide,
  PlaneGeometry,
  Raycaster,
  SphereGeometry,
  Vector3,
} from 'three';
import { indexMeshesForClicks } from './clickIndex';

/** A bumpy, double-sided "planet": enough triangles that a ray crosses it more than once. */
function planet(): Group {
  const g = new Group();
  const ground = new Mesh(new PlaneGeometry(10, 10, 40, 40), new MeshBasicMaterial({ side: DoubleSide }));
  ground.rotation.x = -Math.PI / 2;
  const hill = new Mesh(new SphereGeometry(2, 24, 16), new MeshBasicMaterial({ side: DoubleSide }));
  hill.position.set(1, 0.5, -1);
  g.add(ground, hill);
  g.scale.setScalar(2.5); // a parent transform, as the board's fit applies
  g.updateMatrixWorld(true);
  return g;
}

function hits(root: Group, origin: Vector3, dir: Vector3) {
  return new Raycaster(origin, dir.normalize())
    .intersectObject(root, true)
    .map((h) => ({ d: +h.distance.toFixed(5), p: h.point.toArray().map((v) => +v.toFixed(5)) }));
}

const RAYS: [Vector3, Vector3][] = [
  [new Vector3(0, 30, 0), new Vector3(0, -1, 0)],
  [new Vector3(2.5, 30, -2.5), new Vector3(0, -1, 0)], // straight down through the hill
  [new Vector3(-20, 12, 6), new Vector3(1, -0.6, -0.2)], // at an angle, crossing the hill
  [new Vector3(40, 30, 40), new Vector3(0, -1, 0)], // misses entirely
];

describe('indexMeshesForClicks', () => {
  it('returns exactly the same hits as the un-indexed click-test', () => {
    const plain = planet();
    const indexed = planet();
    indexMeshesForClicks(indexed);
    for (const [o, d] of RAYS) {
      expect(hits(indexed, o.clone(), d.clone())).toEqual(hits(plain, o.clone(), d.clone()));
    }
    // and the angled ray really does cross more than one surface, so ordering is exercised
    expect(hits(indexed, RAYS[2][0].clone(), RAYS[2][1].clone()).length).toBeGreaterThan(1);
  });

  it('switches every mesh over to the indexed test', () => {
    const root = planet();
    indexMeshesForClicks(root);
    root.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) {
        expect(m.geometry.boundsTree).toBeDefined();
        expect(m.raycast).not.toBe(Mesh.prototype.raycast);
      }
    });
  });

  it('builds each shared geometry once (copies of one loaded file share it)', () => {
    const shared = new SphereGeometry(1, 16, 12);
    const a = new Group().add(new Mesh(shared, new MeshBasicMaterial()));
    const b = new Group().add(new Mesh(shared, new MeshBasicMaterial()));
    expect(indexMeshesForClicks(a)).toBe(1);
    const tree = shared.boundsTree;
    expect(indexMeshesForClicks(b)).toBe(0); // reused, not rebuilt
    expect(shared.boundsTree).toBe(tree);
    b.traverse((o) => {
      if ((o as Mesh).isMesh) expect((o as Mesh).raycast).not.toBe(Mesh.prototype.raycast);
    });
  });
});
