import { FittedModel } from './FittedModel';
import type { PackManifest } from '../lib/assetResolver';

/**
 * ArtPlanet — renders an authored planet `.glb` at a board slot's physical size.
 *
 * This is the ART_SPEC §0 split made literal: the art draws the planet, and `mapData` (baked from
 * the same `.glb`) rules it. Nothing here reads or produces game truth.
 *
 * Both corrections it needs are MEASURED rather than declared, by {@link FittedModel}:
 *
 *   • **Size** — the mesh is authored in whatever units it likes (1296 and 2112 units across here);
 *     it is scaled so its footprint matches the slot's `worldRadius`. Size is board data, never
 *     mesh data, so re-exporting the art at any scale changes nothing.
 *   • **Orientation** — art exported Z-up lies on its edge like a wall. This returns 0 for the
 *     current art, which is exported correctly: Blender puts the Y-up conversion on the node, so
 *     only the raw vertex data looks Z-up. A manifest flag written off that misreading is what
 *     tipped the planets onto their edge in the first place. The bake calls the same function, so
 *     render and data cannot disagree.
 */
export interface ArtPlanetProps {
  /** Manifest asset key, e.g. `planets/acra_test`. */
  assetRef: string | null | undefined;
  manifest: PackManifest | null;
  /** Physical radius to fit the art to, in world units. */
  worldRadius: number;
  /** `base` sits the planet on y=0 (how it sits on the board); `center` centres it for comparison. */
  align?: 'base' | 'center';
  /**
   * Lower the art so its GROUND — the height the baked field calls zero — lands on y=0, in world
   * units (`PlanetFieldData.baseOffset` × this slot's radius).
   *
   * `align: 'base'` can only seat the mesh by its lowest geometry, which on sculpted art sits
   * below the lowest surface any ray reached; pieces are drawn at field heights, so without this
   * they stand that far inside the ground. Zero for art whose underside is its lowest surface
   * (the Minecraft worlds) and for a field baked before the offset was recorded.
   */
  sink?: number;
  /** Reports the model's own footprint once loaded, in the units it was exported in. */
  onMeasure?: (mesh: { x: number; z: number }) => void;
}

export function ArtPlanet({
  assetRef,
  manifest,
  worldRadius,
  align = 'base',
  sink = 0,
  onMeasure,
}: ArtPlanetProps) {
  return (
    <FittedModel
      assetRef={assetRef}
      manifest={manifest}
      footprint={worldRadius * 2}
      align={align}
      autoUpright
      // Planet art is Minecraft-export geometry with unreliable winding: Magister carries ~19k
      // inward-wound triangles, and culled they tear visible holes in the mountains close up. The
      // bake already reads this art double-sided; the renderer now matches it.
      doubleSided
      // The whole planet is clickable, and the 3D library click-tests it on every scroll tick as
      // well as every click; without an index that read all 3.5M of Magister's triangles each time
      // and zooming stuttered (`clickIndex.ts`).
      indexForClicks
      lift={-sink}
      onMeasure={onMeasure}
    />
  );
}
