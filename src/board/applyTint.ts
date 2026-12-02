import { Color, type Material, type Mesh, type Object3D } from 'three';

/**
 * STOP-GAP nation tint for pieces that don't yet ship a dedicated `team`
 * material slot (ART_SPEC §9). It recolours the **whole** piece to one flat
 * base colour — metalness / roughness / normal maps are left intact, only the
 * albedo `color` changes. Replace with per-slot tinting once the art carries a
 * named `team` region.
 *
 * Each mesh's material is **cloned before** recolouring, for two reasons:
 *   1. drei's `<Clone>` shares materials with the cached glTF by default, so
 *      mutating in place would bleed the tint into every other instance and the
 *      original; and
 *   2. pieces with no authored material (e.g. the barge) get glTFLoader's shared
 *      default material — recolouring that in place would tint unrelated meshes.
 *
 * Pure and three-only (no React/DOM), so it unit-tests without a canvas.
 */

/** A material that exposes a tintable base `.color` (Standard/Basic/Phong…). */
interface Colorable extends Material {
  color: Color;
}

function isColorable(m: Material): m is Colorable {
  return 'color' in m && (m as { color?: unknown }).color instanceof Color;
}

/** Recolour every mesh under `root` to `color` (see module doc for the why). */
export function applyTint(root: Object3D, color: string): void {
  const c = new Color(color);
  root.traverse((obj: Object3D) => {
    const mesh = obj as Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map((m) => tintClone(m, c));
    } else {
      mesh.material = tintClone(mesh.material, c);
    }
  });
}

function tintClone(material: Material, c: Color): Material {
  const clone = material.clone();
  if (isColorable(clone)) clone.color.copy(c);
  return clone;
}
