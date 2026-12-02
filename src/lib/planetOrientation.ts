/**
 * planetOrientation.ts — which way is up on a planet mesh, worked out by measuring it.
 *
 * `ART_SPEC.md` §2 is firm that a planet `.glb` ships **+Y up**. Art exported with
 * Blender's "+Y Up" switched off arrives Z-up instead and renders standing on
 * edge, like a wall.
 *
 * A planet tile is a flat plate, so the axis it is *thinnest* on is the one that
 * should point up. Measuring beats a manifest flag: a missing or wrong flag fails
 * silently and looks like broken art, whereas the mesh always knows its own shape.
 *
 * ⚠️ MEASURE THE WORLD BOX, NOT THE MESH DATA. The Blender exporter writes Z-up
 * vertex data and puts the Y-up conversion on each NODE (a +90° X quaternion), so
 * reading accessor min/max makes correct art look Z-up. Both current test planets
 * are exported correctly and this function returns 0 for them — an earlier
 * `"up_axis": "z"` manifest flag, added off exactly that misreading, was what tipped
 * them onto their edge. Pass extents from `Box3.setFromObject`, which includes node
 * transforms; this is a safety net for genuinely bad exports, not a routine fixup.
 *
 * Shared by the viewer (`/asset-demo`) and the offline bake so both stand a given
 * planet up the same way — a bake that disagreed with the render would put every
 * hex in the wrong place. Pure: no three.js, no React.
 */

/** A model's size along each axis. Structurally compatible with `THREE.Vector3`. */
export interface Extents {
  x: number;
  y: number;
  z: number;
}

/**
 * Rotation about X, in radians, that stands a planet mesh upright: `0` when the
 * model is already +Y up, `-π/2` when it is Z-up.
 *
 * A rotation of -π/2 about X sends model `(x, y, z)` to world `(x, z, -y)`, so
 * the thin Z axis becomes the vertical one.
 *
 * @param extents the model's own X/Y/Z size, with any applied transform removed.
 */
export function uprightRotationX(extents: Extents): number {
  const { x, y, z } = extents;
  return z < x && z < y ? -Math.PI / 2 : 0;
}
