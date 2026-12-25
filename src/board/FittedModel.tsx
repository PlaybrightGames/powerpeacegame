import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Box3, Vector3, type Group } from 'three';
import { AssetModel } from './AssetModel';
import { fitAnchorY, resolveScale } from './fitModel';
import { measureInFrame } from './measureInFrame';
import { uprightRotationX } from '../lib/planetOrientation';
import type { PackManifest } from '../lib/assetResolver';

/**
 * FittedModel — draws a pack asset, uniformly scaled, seated on its parent.
 *
 * Two ways to size it, and which one is not a free choice:
 *
 *   • `scale` — a fixed world-units-per-authored-unit. **Pieces use this**, always with
 *     `PIECE_WORLD_SCALE`: the artist authors every piece to a shared scale, so the file's own size
 *     is the truth and one constant is all the board applies (`pieceScale.ts`).
 *   • `footprint` — measure the model and scale its larger horizontal dimension to this many world
 *     units. **Planets use this**, fitted to their board slot (`ArtPlanet`).
 *
 * Either way the scale is uniform, so a model's proportions are never changed — only its size.
 *
 * The model is measured in its PARENT's frame, not world space (`measureInFrame`). A world box
 * around a spinning planet changes size as it turns; fitting to it made square planet art shrink
 * to 71% and back four times a turn underneath pieces that stayed where they were.
 *
 * The fit re-runs every frame — cheap, because `Box3` reads each geometry's cached bounding box, so
 * it is O(meshes) not O(triangles) — because the model arrives late: `<AssetModel>` shows a
 * placeholder first and swaps in the real `.glb` when the load finishes. Dividing the measured box
 * by the transform ALREADY on the object (read back off the object, never from a remembered value)
 * makes the fit self-correcting on that swap. `useFrame` can run several times before React
 * commits, so a remembered scale can describe a transform the scene has not applied yet, and
 * dividing by it squares the error every frame.
 *
 * `align` seats the model on ITS PARENT's origin — the group it was placed into — not on the world
 * origin. That distinction is invisible for a planet, whose tile group sits at y=0, and decisive
 * for anything standing on one: a piece's marker group is positioned at its cell's height, and the
 * arithmetic that forgets the parent drags the model back down to the planet's base plane, under
 * the terrain. The derivation and its regression tests live in `./fitModel.ts`.
 */
interface FittedModelBaseProps {
  assetRef: string | null | undefined;
  manifest: PackManifest | null;
  /** `base` seats the model's lowest point at y=0 (how a thing sits on ground); `center` centres it. */
  align?: 'base' | 'center';
  /**
   * Stand the model up if it was exported Z-up (`planetOrientation.ts`). Only meaningful for flat
   * plates like planet tiles — a piece is not a plate, so its thinnest axis says nothing about
   * which way is up, and guessing would tip it over.
   */
  autoUpright?: boolean;
  /** Flat colour applied to the whole model (nation tint). */
  tint?: string;
  /** The owning nation's colour, applied only where the art is marked for it (`teamColor.ts`). */
  teamColor?: string;
  /** The resource colour for art carrying the `#FF0D00` marker — the mines (`teamColor.ts`). */
  resourceColor?: string | null;
  /** Draw opaque faces from both sides — for art whose winding is not reliable. */
  doubleSided?: boolean;
  /**
   * Vertical shift applied AFTER the fit, in world units — negative sinks the model.
   *
   * `align` can only anchor the model by its own bounding box, and sometimes the height that
   * matters is not a box edge: a planet's ground level is where the data says it is, which on
   * sculpted art sits above the mesh's lowest geometry (`PlanetFieldData.baseOffset`).
   */
  lift?: number;
  /** Build a triangle index so click-tests are fast (heavy clickable art) — see `clickIndex.ts`. */
  indexForClicks?: boolean;
  /**
   * Reports the model's own extents once loaded, in the units it was exported in.
   *
   * `y` is here for the placement preview, which frames a piece by its own height rather than by
   * the footprint every other caller wants. Callers that only declare `{ x, z }` still type-check.
   */
  onMeasure?: (mesh: { x: number; y: number; z: number }) => void;
}

/** Exactly one of `scale` (pieces) or `footprint` (planets) — see the component doc. */
export type FittedModelProps = FittedModelBaseProps &
  (
    | {
        /** Fixed world units per authored unit. */
        scale: number;
        footprint?: never;
      }
    | {
        /** Target size of the model's larger horizontal dimension, in world units. */
        footprint: number;
        scale?: never;
      }
  );

export function FittedModel({
  assetRef,
  manifest,
  footprint,
  scale: fixedScale,
  align = 'base',
  autoUpright = false,
  tint,
  teamColor,
  resourceColor,
  doubleSided,
  lift = 0,
  indexForClicks,
  onMeasure,
}: FittedModelProps) {
  const outer = useRef<Group>(null);
  const inner = useRef<Group>(null);
  const measured = useRef({ x: 0, y: 0, z: 0 });
  /** Scratch box for the per-frame measurement — allocated once, not per frame. */
  const frameBox = useRef(new Box3());
  /** Corrective rotation currently applied to `inner`, in radians about X. */
  const upright = useRef(0);

  useFrame(() => {
    const slot = outer.current;
    const model = inner.current;
    if (!slot || !model) return;

    // In the parent's frame, so the parent's spin (and height) never enter the measurement.
    const box = measureInFrame(model, slot.parent, frameBox.current);
    if (box.isEmpty()) return;

    const applied = slot.scale.x;
    if (applied <= 0) return;
    const size = box.getSize(new Vector3()).divideScalar(applied);

    // Undo the quarter turn to recover the model's own extents. A rotation of -90° about X sends
    // model (x, y, z) to world (x, z, -y), so the world Y and Z sizes swap back. Only axis-aligned
    // turns are ever applied, which is what makes un-permuting an axis-aligned box valid.
    const extents = upright.current === 0 ? size.clone() : new Vector3(size.x, size.z, size.y);

    if (autoUpright) {
      const wanted = uprightRotationX(extents);
      if (wanted !== upright.current) {
        upright.current = wanted;
        model.rotation.x = wanted;
        return; // Re-measure next frame, now that the model is standing correctly.
      }
    }

    // HEIGHT counts as a change too: a model arrives progressively, and a growing tower can leave
    // the footprint untouched for several frames. The preview frames by height, so a report that
    // ignored y would leave it framing a fraction of the piece.
    if (
      Math.abs(extents.x - measured.current.x) > 0.5 ||
      Math.abs(extents.y - measured.current.y) > 0.5 ||
      Math.abs(extents.z - measured.current.z) > 0.5
    ) {
      measured.current = { x: extents.x, y: extents.y, z: extents.z };
      onMeasure?.(measured.current);
    }

    const scale = resolveScale(
      Math.max(size.x, size.z),
      fixedScale !== undefined ? { scale: fixedScale } : { footprint: footprint ?? 0 },
    );
    if (scale === null) return;

    // The box is already in the parent's frame, so the parent's own height is out of the number
    // (parentWorldY 0) — the sink-to-the-base-plane bug `fitModel.ts` guards cannot arise here.
    const anchor = align === 'base' ? box.min.y : box.getCenter(new Vector3()).y;
    const y = fitAnchorY({
      anchorWorldY: anchor,
      parentWorldY: 0,
      currentY: slot.position.y,
      appliedScale: applied,
      nextScale: scale,
      lift,
    });
    if (y === null) return;

    // Mutate directly (the R3F way) — no re-render, so no commit lag to race.
    if (Math.abs(scale - applied) / scale > 1e-4 || Math.abs(y - slot.position.y) > 1e-4) {
      slot.scale.setScalar(scale);
      slot.position.y = y;
    }
  });

  return (
    <group ref={outer}>
      {/* Rotation is set imperatively by the fit loop above, not declared here. */}
      <group ref={inner}>
        <AssetModel
          assetRef={assetRef}
          manifest={manifest}
          tint={tint}
          teamColor={teamColor}
          resourceColor={resourceColor}
          doubleSided={doubleSided}
          indexForClicks={indexForClicks}
        />
      </group>
    </group>
  );
}
