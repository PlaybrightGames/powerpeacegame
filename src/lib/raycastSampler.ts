/**
 * raycastSampler.ts — the three.js adapter for the bake: a downward raycast onto a planet mesh.
 *
 * This is the ONLY part of the bake that touches three.js. It builds a {@link HeightColorSampler}
 * (consumed by `./bake.ts`) that, for a world `(x, z)`, casts a ray straight DOWN from high above
 * onto the planet and returns the hit height (`point.y`, +Y up per `ART_SPEC.md` §2), the name of
 * the object hit, and the vertex colour interpolated across the hit triangle — the last two being
 * the two terrain-type signals `bake.ts` classifies from.
 *
 * It takes any `Object3D`, not just a single mesh, and raycasts it **recursively**: the
 * Minecraft-sourced planets are exported one mesh per block type (29–32 of them), so the name of
 * the object a ray lands on IS the terrain label. A single-mesh planet (our generated ones) still
 * works unchanged — it's an `Object3D` with no children.
 *
 * The planet is assumed already standing upright and at board scale, with no outstanding transform
 * (§2 — see `./planetOrientation.ts` and `tools/bake-planet.ts`, which normalise both before
 * sampling). Isolating three.js to this file keeps the rest of the bake pure.
 */
import * as THREE from 'three';
import type { HeightColorSampler, RaycastSample } from './bake';
import type { RGB } from './terrainDictionary';

export interface RaycastSamplerOptions {
  /** Y height to cast the ray from — must be above the mesh's highest point. Default 1e4. */
  castHeight?: number;
  /**
   * Hook to configure the `Raycaster` before use. Exists so a caller can opt into an accelerator
   * (the bake tool builds BVHs) without this module — or the app bundle — taking a dependency on one.
   */
  configureRaycaster?: (raycaster: THREE.Raycaster) => void;
  /**
   * Objects whose surface is NOT ground — water, typically. The sample's terrain type still comes
   * from the topmost hit (so a lake still reads as ocean), but its HEIGHT comes from the first hit
   * that isn't skipped, i.e. the bed underneath.
   *
   * Without this, a downward ray stops on the water surface and every ocean cell records sea level
   * as its ground height. The renderer then draws its water plane at exactly that height, and the
   * two coplanar surfaces z-fight across the whole ocean.
   */
  skipForHeight?: (name: string) => boolean;
}

const DOWN = new THREE.Vector3(0, -1, 0);
const WHITE: RGB = { r: 1, g: 1, b: 1 };

/** Barycentric weights of point `p` within triangle `(a, b, c)`, all in the XZ plane (ignores Y). */
function barycentricXZ(
  p: THREE.Vector3,
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
): [number, number, number] {
  // Standard 2D barycentric using the XZ projection (the raycast is vertical, so XZ is enough).
  const v0x = b.x - a.x, v0z = b.z - a.z;
  const v1x = c.x - a.x, v1z = c.z - a.z;
  const v2x = p.x - a.x, v2z = p.z - a.z;
  const den = v0x * v1z - v1x * v0z;
  if (den === 0) return [1, 0, 0]; // degenerate triangle → fall back to vertex a
  const v = (v2x * v1z - v1x * v2z) / den;
  const w = (v0x * v2z - v2x * v0z) / den;
  return [1 - v - w, v, w];
}

/**
 * Build a downward-raycast sampler over `root` (a mesh, group, or whole loaded scene). The returned
 * function samples at a world `(x, z)`, returning `{ height, color, block }` or `null` if the ray
 * misses everything. Reuses one `Raycaster` and one set of scratch vectors.
 */
export function makeRaycastSampler(
  root: THREE.Object3D,
  options: RaycastSamplerOptions = {},
): HeightColorSampler {
  const castHeight = options.castHeight ?? 1e4;
  const raycaster = new THREE.Raycaster();
  options.configureRaycaster?.(raycaster);
  const origin = new THREE.Vector3();

  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();

  /**
   * Vertex colour at the hit. Read off the object that was actually hit, not a mesh captured up
   * front, because a recursive raycast can land on any of the planet's meshes. Art with no COLOR_0
   * (all the Minecraft exports) reports white, and `bake.ts` types it by block name instead.
   */
  const colorAt = (hit: THREE.Intersection): RGB => {
    const mesh = hit.object as THREE.Mesh;
    const geometry = mesh.geometry as THREE.BufferGeometry | undefined;
    const colorAttr = geometry?.getAttribute('color') as THREE.BufferAttribute | undefined;
    const posAttr = geometry?.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!colorAttr || !posAttr || hit.face == null) return WHITE;

    const { a, b, c } = hit.face;
    va.fromBufferAttribute(posAttr, a);
    vb.fromBufferAttribute(posAttr, b);
    vc.fromBufferAttribute(posAttr, c);
    const [wa, wb, wc] = barycentricXZ(hit.point, va, vb, vc);
    return {
      r: wa * colorAttr.getX(a) + wb * colorAttr.getX(b) + wc * colorAttr.getX(c),
      g: wa * colorAttr.getY(a) + wb * colorAttr.getY(b) + wc * colorAttr.getY(c),
      b: wa * colorAttr.getZ(a) + wb * colorAttr.getZ(b) + wc * colorAttr.getZ(c),
    };
  };

  const { skipForHeight } = options;

  return (x: number, z: number): RaycastSample | null => {
    origin.set(x, castHeight, z);
    raycaster.set(origin, DOWN);
    const hits = raycaster.intersectObject(root, true);
    if (hits.length === 0) return null;

    const surface = hits[0]; // nearest along the ray = the topmost surface → the terrain TYPE
    // Ground is the first hit that counts as ground. Falls back to the surface when everything
    // under the ray is skipped, so a sample can never come back without a height.
    const ground = skipForHeight
      ? (hits.find((h) => !skipForHeight(h.object.name)) ?? surface)
      : surface;

    return {
      height: ground.point.y,
      color: colorAt(surface),
      block: surface.object.name || undefined,
    };
  };
}
