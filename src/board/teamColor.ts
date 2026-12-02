/**
 * teamColor.ts — repaint the owner-coloured regions of a piece, and nothing else.
 *
 * The founder's rule for the art (2026-12-02): *"the color #CCCCCC in every file should be replaced
 * with whatever the owner countries color is, but the rest should stay the same."* So team colour is
 * carried by a **marker colour painted into the art**, not by a named material slot the artist has to
 * remember and not by a second texture. Anything the artist paints `#CCCCCC` becomes the owner's
 * colour; every other pixel of the baked texture survives untouched.
 *
 * This is NOT {@link applyTint}, which flattens a whole model to one flat colour and exists only as a
 * stop-gap for art with no team region at all.
 *
 * **How, and why this way.** The marker lives inside a baked 2048² texture, so there is nothing in
 * the glTF to recolour — the pixels themselves say `#CCCCCC`. Rewriting those pixels would mean one
 * decoded, re-uploaded texture per piece type per nation (16 MB a piece at RGBA 2048²). Instead a
 * three-line patch to the fragment shader compares each sampled albedo against the marker and
 * substitutes a uniform. One uniform per nation, no extra texture memory, and it works on the art
 * exactly as exported.
 *
 * **Colour space.** The texture is tagged sRGB and three decodes it to the working (linear) space
 * before `map_fragment` finishes, so the comparison happens in linear: sRGB `0xCC` (0.8) is linear
 * 0.6039 ({@link MARKER_LINEAR}). `Color` likewise converts on construction, so the uniform it
 * carries is already linear. Comparing sRGB values here would miss the marker entirely.
 *
 * **Sharing.** Patched materials are cached by (source material, colour), so every Tier IV factory
 * owned by the same nation shares one material and one compiled program — a clone per instance would
 * mean a shader compile per piece on the board. The cache is also what keeps the swap off the
 * `useGLTF` cache: drei's `<Clone>` shares materials with the loaded glTF by default, so recolouring
 * in place would bleed one nation's colour into every other instance AND into the original.
 *
 * Three-only (no React, no DOM), so it unit-tests without a canvas.
 */
import { Color, type Material, type Mesh, type Object3D } from 'three';

/** The colour the artist paints on whatever should take the owner's colour. */
export const TEAM_MARKER_HEX = '#CCCCCC';

/**
 * {@link TEAM_MARKER_HEX} in the renderer's working colour space.
 *
 * sRGB 204/255 = 0.8 → linear ((0.8 + 0.055) / 1.055)^2.4 = 0.603827. Written out rather than
 * computed so the shader source stays a constant string, and checked against `Color` in the tests.
 */
export const MARKER_LINEAR = 0.603827;

/**
 * How far from the marker still counts as the marker.
 *
 * Wide enough to survive PNG quantisation and texture filtering at the edges of a painted region —
 * the shipped art holds a few hundred texels within ±4/255 of the marker that are not exactly it —
 * and narrow enough that it cannot catch ordinary light greys: the next-nearest colour in any
 * shipped texture is `#9EA5AA`, which is 0.26 away in linear.
 */
export const MARKER_TOLERANCE = 0.02;

/** The GLSL inserted after the albedo is sampled. */
const SWAP = `
  if (all(lessThan(abs(diffuseColor.rgb - vec3(${MARKER_LINEAR})), vec3(${MARKER_TOLERANCE})))) {
    diffuseColor.rgb = uTeamColor;
  }`;

/** Patched materials, keyed by the source material and the colour asked for. */
const cache = new Map<string, Material>();

/** A material patched to swap the marker for `color`; cached, so instances share one program. */
export function teamColorMaterial(source: Material, color: string): Material {
  const key = `${source.uuid}|${color}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const patched = source.clone();
  const team = new Color(color);
  patched.onBeforeCompile = (shader) => {
    shader.uniforms.uTeamColor = { value: team };
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 uTeamColor;\nvoid main() {')
      .replace('#include <map_fragment>', `#include <map_fragment>${SWAP}`);
  };
  // Without this every patched material shares the base material's program cache entry, and the
  // first nation drawn would decide the colour for all of them.
  patched.customProgramCacheKey = () => `team:${color}`;
  patched.needsUpdate = true;
  cache.set(key, patched);
  return patched;
}

/**
 * Give every mesh under `root` the owner's colour wherever the art is marked for it.
 *
 * A no-op for art with no marked region (the factories, the barge and the hydro plant ship none as
 * of 2026-12-02) — it costs a material swap and changes nothing on screen, which is the right
 * outcome: a piece with no team region is simply not team-coloured.
 */
export function applyTeamColor(root: Object3D, color: string): void {
  root.traverse((obj: Object3D) => {
    const mesh = obj as Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map((m) => teamColorMaterial(m, color))
      : teamColorMaterial(mesh.material, color);
  });
}

/** Drop the shared-material cache. For tests, and for a pack swap. */
export function clearTeamColorCache(): void {
  cache.clear();
}
