import type { Mesh, Object3D } from 'three';
import { acceleratedRaycast, computeBoundsTree } from 'three-mesh-bvh';

/**
 * Give every mesh under `root` a triangle index (a BVH) so a click-test reads the few triangles
 * near the ray instead of all of them.
 *
 * Why the board needs it: react-three-fiber click-tests everything clickable under the pointer on
 * every WHEEL tick and pointer-down, not only on clicks, and three.js tests a mesh by looping over
 * every triangle. A planet's whole group is clickable (`PlanetTile` picks the cell under the
 * pointer), so each scroll tick over the 3.5M-triangle Magister cost ~200 ms and zooming stuttered
 * (measured 2026-12-24; Quoron ~46 ms, Acra ~24 ms). With the index a test is ~0.1 ms and returns
 * the same hits.
 *
 * The index is built on the GEOMETRY, which drei's `<Clone>` shares between every copy of a loaded
 * `.glb`, so it is built once per file and reused; it is never disposed here, because another copy
 * may still be using it (it lives as long as the glTF cache does). Building costs ~1.3 s for
 * Magister, once, when the art arrives.
 *
 * Returns how many indexes it BUILT (meshes that already had one are only switched over).
 */
export function indexMeshesForClicks(root: Object3D): number {
  let built = 0;
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || !mesh.geometry?.getAttribute('position')) return;
    if (!mesh.geometry.boundsTree) {
      computeBoundsTree.call(mesh.geometry);
      built += 1;
    }
    mesh.raycast = acceleratedRaycast;
  });
  return built;
}
