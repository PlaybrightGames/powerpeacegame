/**
 * previewFit — framing the placement thumbnail.
 *
 * Every piece in the thumbnail is drawn at the ONE shared scale the board uses (`PIECE_WORLD_SCALE`
 * — see `src/board/pieceScale.ts`), standing on a real board cell. There is deliberately no
 * per-piece fit here any more. Fitting each piece to the box is what broke this three times: a
 * footprint fit ignored height and ran tall pieces out of the top, a height fit had to be measured
 * from a model that arrives progressively, and a measured fit on a scaled group fed back on itself.
 * Worse, it threw the artist's proportions away in the one place a player compares pieces.
 *
 * The frame is sized ONCE, from the art, to hold the biggest piece in the pack (the City). Nothing
 * else in the pack is bigger, so nothing else can overflow — which is why no piece needs measuring
 * to be framed. `pieceClearance.integration.test.ts` measures the shipped `.glb` files and fails if
 * new art outgrows that, so the premise is checked rather than assumed.
 *
 * Pure: no three.js, no React. These numbers decide whether something is visible, and that belongs
 * in a test rather than in an eyeball.
 */

/** Vertical field of view of the preview camera, in degrees. */
export const PREVIEW_FOV = 34;

/** How far above the horizon the camera sits. Low, so the piece is seen nearly straight on. */
export const PREVIEW_ELEVATION_DEG = 18;

/** Spare room around the frame — the "little extra for padding" the box is sized with. */
export const PREVIEW_PADDING = 1.15;

/** The box is square, so neither a tall piece nor a wide cell wastes one axis. */
export const PREVIEW_ASPECT = 1;

/**
 * The side of the square world-space box the camera must show, in world units.
 *
 * `cellWidth` is the board cell the piece stands on (corner to corner); `tallestPieceHeight` is the
 * drawn height of the biggest piece in the pack. Taking the larger of the two means the frame holds
 * both, and since the biggest piece is no wider than it is tall, a square frame holds every piece
 * at every facing — a quarter turn only swaps x and z.
 */
export function previewFrameSide(cellWidth: number, tallestPieceHeight: number): number {
  return Math.max(cellWidth, tallestPieceHeight);
}

/**
 * How far back the camera has to sit for a `side`-wide, `side`-tall box to fit, with padding.
 *
 * Checks BOTH axes: a perspective camera's horizontal field follows from the vertical one and the
 * canvas aspect, so a box that fits vertically can still be clipped left and right.
 */
export function previewCameraDistance(
  side: number,
  aspect: number = PREVIEW_ASPECT,
  fovDeg: number = PREVIEW_FOV,
  padding: number = PREVIEW_PADDING,
): number {
  const half = (side / 2) * padding;
  const t = Math.tan((fovDeg / 2) * (Math.PI / 180));
  return Math.max(half / t, half / (t * aspect));
}

/**
 * Where the camera sits, looking at the origin.
 *
 * x is zero: the founder asked for the piece seen straight on rather than from the side ("a little
 * more straight on instead of viewing it from the side", 2026-12-12), so the only tilt is the small
 * elevation that keeps the cell readable as a surface instead of a line.
 */
export function previewCameraPosition(
  distance: number,
  elevationDeg: number = PREVIEW_ELEVATION_DEG,
): [number, number, number] {
  const e = elevationDeg * (Math.PI / 180);
  return [0, distance * Math.sin(e), distance * Math.cos(e)];
}

/**
 * How far to lower the composition so the camera, which looks at the origin, looks at the middle of
 * the PIECE rather than the middle of the frame.
 *
 * The scale is untouched — a truck stays as small next to a city as it really is (`pieceScale.ts`).
 * All this decides is where in the box that truck sits. Centred on the frame, a short piece hugs
 * the bottom with half the box empty above it; centred on itself, it sits in the middle and reads
 * at the same size. Founder, 2026-12-12: "aim the camera at the piece's own middle", with every
 * piece still fully inside the window.
 *
 * `drawnHeight` is the piece's height in world units, which is why the fall-back matters: until the
 * model has arrived there is no height to centre on, and framing the whole box is the one choice
 * that cannot cut anything off.
 */
export function previewContentOffsetY(drawnHeight: number | null, side: number): number {
  const h = drawnHeight !== null && Number.isFinite(drawnHeight) && drawnHeight > 0 ? drawnHeight : side;
  // Never centre on something taller than the frame was built for: that would push its top out of
  // view. `pieceClearance.integration.test.ts` measures the pack so this cannot happen in practice,
  // and the clamp means a future over-tall piece is framed badly rather than cropped.
  return -Math.min(h, side) / 2;
}

/**
 * Is a piece of `drawnHeight`, centred by {@link previewContentOffsetY}, entirely in view — the
 * piece itself AND the cell it stands on?
 *
 * The cell is the catch. Centring on a short piece lowers it only a little, so the cell at its feet
 * stays near the middle of the frame; centring on a TALL one lowers the whole composition by half
 * that height, and it is the cell, not the piece, that approaches the bottom edge. Both ends are
 * checked here for that reason.
 */
export function centredContentFits(
  drawnHeight: number,
  side: number,
  distance: number,
  fovDeg: number = PREVIEW_FOV,
): boolean {
  const offset = previewContentOffsetY(drawnHeight, side);
  const halfHeight = visibleHalfHeight(distance, fovDeg);
  // After the offset the cell sits at `offset` and the piece's top at `offset + drawnHeight`.
  return offset >= -halfHeight && offset + drawnHeight <= halfHeight;
}

/** Distance from the camera to the origin, which is what it looks at. */
export function cameraDistance(position: readonly [number, number, number]): number {
  const [x, y, z] = position;
  return Math.sqrt(x * x + y * y + z * z);
}

/**
 * Half the world-space height visible at `distance`, for a vertical field of view of `fovDeg`.
 * Content centred on the origin is fully in frame when its own half-height is less than this.
 */
export function visibleHalfHeight(distance: number, fovDeg: number): number {
  return distance * Math.tan((fovDeg / 2) * (Math.PI / 180));
}

/** Half the world-space width visible at `distance` — the vertical field, widened by the aspect. */
export function visibleHalfWidth(distance: number, fovDeg: number, aspect: number): number {
  return visibleHalfHeight(distance, fovDeg) * aspect;
}
