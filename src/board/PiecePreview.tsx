/**
 * PiecePreview — the piece you are about to place, at the facing you have chosen.
 *
 * Why this exists: the rotate control used to be a bare number ("facing 180°"), which told you
 * nothing about what 180° looked like for THAT piece. You committed blind and found out after the
 * row was written. This is the missing half of "rotate before placing" (founder, 2026-12-11).
 *
 * It is a separate component, not markup inside `PlacementBar`, because that bar deliberately
 * knows nothing about three.js — which is what lets its tests run in jsdom. The board renders
 * this and hands it to the bar through a slot.
 *
 * It draws the piece the way the BOARD draws it: `FittedModel` at `PIECE_WORLD_SCALE`, seated on a
 * cell of the real board size. No per-piece fitting — see `previewFit.ts` for why that is gone, and
 * `pieceScale.ts` for the founder's one-shared-scale ruling it was quietly breaking. The box is
 * sized to hold the biggest piece in the pack, so everything smaller simply fits.
 */
import { useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { FittedModel } from './FittedModel';
import { PIECE_CATEGORY, pieceColor, type PieceKind } from './livePieces';
import { PIECE_WORLD_SCALE, TALLEST_PIECE_WORLD_HEIGHT, cellSpan } from './pieceScale';
import { facingRotationY } from '../lib/rotation';
import { DEFAULT_HEX_CELL_SIZE } from '../lib/planetPresets';
import { assetRefForKey, resourceColorForKey, type PackManifest } from '../lib/assetResolver';
import {
  PREVIEW_ASPECT,
  PREVIEW_FOV,
  previewCameraDistance,
  previewCameraPosition,
  previewContentOffsetY,
  previewFrameSide,
} from '../lib/previewFit';

export interface PiecePreviewProps {
  kind: PieceKind;
  /** DB type key — the manifest key for the art. */
  typeKey: string | null;
  /** Quarter-turn to show, in degrees. */
  facing: number;
  /** Owning nation, so the preview takes the same colour the placed piece will. */
  nationId: string | null;
  /** The host's nation colours (`nation_scores`), so that colour is the one the board draws. */
  chosenColors?: Readonly<Record<string, string>>;
  /** Passed down from the board, which already loaded it — not fetched again here. */
  manifest: PackManifest | null;
}

/** The world-space box the camera shows: big enough for the tallest piece on a full-size cell. */
const FRAME_SIDE = previewFrameSide(cellSpan(DEFAULT_HEX_CELL_SIZE).x, TALLEST_PIECE_WORLD_HEIGHT);

/** Where the camera sits for that box to fit with room to spare — straight on, slightly above. */
const CAMERA_POSITION = previewCameraPosition(previewCameraDistance(FRAME_SIDE));

export function PiecePreview({ kind, typeKey, facing, nationId, chosenColors, manifest }: PiecePreviewProps) {
  const artRef = manifest ? assetRefForKey(manifest, PIECE_CATEGORY[kind], typeKey ?? '') : null;
  const color = pieceColor(nationId, chosenColors);
  const resourceColor = manifest
    ? resourceColorForKey(manifest, PIECE_CATEGORY[kind], typeKey ?? '')
    : null;

  // The drawn height of THIS piece, so the camera can look at its middle instead of the middle of
  // the frame. Null until the model has arrived — `previewContentOffsetY` frames the whole box
  // meanwhile, which is the only choice that cannot crop a piece it has not measured yet.
  const [drawnHeight, setDrawnHeight] = useState<number | null>(null);
  // A new piece is a new height. Without this the box keeps the previous piece's framing until the
  // new model finishes loading, which looks like the preview ignoring the piece you just chose.
  // Reset during render when the piece changes (not in an effect), so the old framing is never drawn.
  const [heightFor, setHeightFor] = useState(artRef);
  if (heightFor !== artRef) {
    setHeightFor(artRef);
    setDrawnHeight(null);
  }

  if (!artRef) {
    // The pack has no art for this type yet. Say so plainly rather than showing an empty box the
    // player would read as "rotation is broken".
    return (
      <div style={{ ...BOX_STYLE, ...EMPTY_STYLE }}>
        No art for this piece yet — it will still be placed, facing {facing}°.
      </div>
    );
  }

  return (
    <div style={BOX_STYLE} aria-hidden="true">
      <Canvas camera={{ position: [...CAMERA_POSITION], fov: PREVIEW_FOV }} dpr={[1, 1.5]}>
        <ambientLight intensity={1.2} />
        <directionalLight position={[3, 5, 2]} intensity={1.7} />
        <directionalLight position={[-3, 2, -2]} intensity={0.5} />
        {/*
          * Lowered by half the frame so the FRAME straddles the origin, which is where the camera
          * looks. A piece stands on y = 0 (it has to — it must sit ON the cell), so without this it
          * occupies the top half of the view only and anything approaching full height is cut off.
          */}
        <group position={[0, previewContentOffsetY(drawnHeight, FRAME_SIDE), 0]}>
          {/* The cell gives the turn something to read against: a rotating silhouette with no
              fixed reference is much harder to judge than one standing on a visible footprint.
              A FILLED flat-top hex at the board's own cell size, so the piece reads against its
              cell exactly as it will once placed. `circleGeometry` starts its first vertex on +x,
              which is pointy-top — the extra sixth of a turn is what makes it flat-top. */}
          <mesh rotation={[-Math.PI / 2, 0, Math.PI / 6]}>
            <circleGeometry args={[DEFAULT_HEX_CELL_SIZE, 6]} />
            <meshBasicMaterial color={color} transparent opacity={0.22} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, Math.PI / 6]} position={[0, 0.004, 0]}>
            <ringGeometry args={[DEFAULT_HEX_CELL_SIZE * 0.97, DEFAULT_HEX_CELL_SIZE, 6]} />
            <meshBasicMaterial color={color} transparent opacity={0.9} />
          </mesh>
          {/* Facing on a wrapper, not inside `FittedModel`: that component drives its own groups
              from its fit loop, so a parent yaw composes with it instead of racing it. */}
          <group rotation={[0, facingRotationY(facing), 0]}>
            <FittedModel
              assetRef={artRef}
              manifest={manifest}
              scale={PIECE_WORLD_SCALE}
              teamColor={color}
              resourceColor={resourceColor}
              onMeasure={(m) => setDrawnHeight(m.y * PIECE_WORLD_SCALE)}
            />
          </group>
        </group>
      </Canvas>
    </div>
  );
}

/**
 * Square, and as wide as the panel allows.
 *
 * The height is not a number here on purpose: `aspectRatio` ties it to the box's own width, which
 * is what keeps it matching `PREVIEW_ASPECT` — the aspect the camera distance was worked out for.
 * A fixed pixel height drifts from that the moment the panel changes width, and a camera framed for
 * one aspect in a box of another is exactly how the City ended up clipped.
 *
 * The `vh` cap is for short screens: the panel is anchored to the bottom of the board and grows
 * upward, so a full-width square plus the controls above it would run off the top of a laptop in
 * landscape. Capping the WIDTH keeps the square square — the box just gets smaller — where capping
 * the height would squash it and bring the clipping straight back.
 */
const BOX_STYLE: React.CSSProperties = {
  margin: '8px auto 0',
  width: 'min(100%, 42vh)',
  aspectRatio: `${PREVIEW_ASPECT}`,
  borderRadius: 4,
  border: '1px solid rgba(255,255,255,0.14)',
  background: 'rgba(0,0,0,0.25)',
  overflow: 'hidden',
};

const EMPTY_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  padding: '0 10px',
  width: '100%',
  height: 'auto',
  aspectRatio: 'auto',
  minHeight: 48,
  fontSize: 12,
  lineHeight: 1.4,
  color: 'rgba(255,255,255,0.55)',
};
