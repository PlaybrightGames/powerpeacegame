/**
 * The placement thumbnail's framing, asserted rather than eyeballed.
 *
 * Every bug in this thumbnail has been arithmetic that looked fine in the source: fitting on the
 * footprint and ignoring height, framing a piece that stands on y = 0 with a camera aimed at the
 * origin, and finally a box whose pixel height no longer matched the aspect the camera was framed
 * for, which clipped the City. Numbers that decide whether something is visible belong here.
 */
import { describe, it, expect } from 'vitest';
import * as previewFitModule from './previewFit';
import {
  centredContentFits,
  previewContentOffsetY,
  PREVIEW_ASPECT,
  PREVIEW_ELEVATION_DEG,
  PREVIEW_FOV,
  PREVIEW_PADDING,
  cameraDistance,
  previewCameraDistance,
  previewCameraPosition,
  previewFrameSide,
  visibleHalfHeight,
  visibleHalfWidth,
} from './previewFit';
import { DEFAULT_HEX_CELL_SIZE } from './planetPresets';
import { TALLEST_PIECE_WORLD_HEIGHT, cellSpan } from '../board/pieceScale';

/** The real board numbers the preview is framed for. */
const CELL_WIDTH = cellSpan(DEFAULT_HEX_CELL_SIZE).x;
const SIDE = previewFrameSide(CELL_WIDTH, TALLEST_PIECE_WORLD_HEIGHT);
const DISTANCE = previewCameraDistance(SIDE);

describe('previewFrameSide', () => {
  it('takes whichever is bigger, the cell or the tallest piece', () => {
    expect(previewFrameSide(3, 5)).toBe(5);
    expect(previewFrameSide(7, 5)).toBe(7);
  });

  it('is driven by the City, which is taller than a board cell is wide', () => {
    // If this flips, the art shrank — the frame still holds everything, it is just the cell that
    // now sets the size. Worth knowing rather than silently changing meaning.
    expect(TALLEST_PIECE_WORLD_HEIGHT).toBeGreaterThan(CELL_WIDTH);
    expect(SIDE).toBe(TALLEST_PIECE_WORLD_HEIGHT);
  });
});

describe('the camera frames the whole box', () => {
  it('fits the tallest piece in the pack, top to bottom', () => {
    expect(visibleHalfHeight(DISTANCE, PREVIEW_FOV)).toBeGreaterThan(TALLEST_PIECE_WORLD_HEIGHT / 2);
  });

  it('fits the cell the piece stands on, side to side', () => {
    expect(visibleHalfWidth(DISTANCE, PREVIEW_FOV, PREVIEW_ASPECT)).toBeGreaterThan(CELL_WIDTH / 2);
  });

  it('leaves the padding as real margin, not a hair', () => {
    const half = visibleHalfHeight(DISTANCE, PREVIEW_FOV);
    expect(half / (SIDE / 2)).toBeCloseTo(PREVIEW_PADDING, 10);
    expect(PREVIEW_PADDING).toBeGreaterThan(1.1);
  });

  it('pulls further back for a narrower box, where the width binds instead of the height', () => {
    expect(previewCameraDistance(SIDE, 0.5)).toBeGreaterThan(DISTANCE);
    // Half as wide a frame needs twice the distance to show the same world width.
    expect(previewCameraDistance(SIDE, 0.5)).toBeCloseTo(DISTANCE * 2, 10);
  });

  it('would NOT have fitted at the framing this replaced', () => {
    // The old camera sat at [0, 1.15, 3.6] and fitted each piece into a 1.5-unit box. At the
    // board's shared scale the City is over twice that, and this is the clipping the founder saw.
    const old = cameraDistance([0, 1.15, 3.6]);
    expect(visibleHalfHeight(old, PREVIEW_FOV)).toBeLessThan(TALLEST_PIECE_WORLD_HEIGHT / 2);
  });
});

describe('the camera is placed straight on', () => {
  it('sits dead centre horizontally', () => {
    // The founder asked for straight on rather than from the side (2026-12-12).
    expect(previewCameraPosition(DISTANCE)[0]).toBe(0);
  });

  it('is raised just enough to read the cell as a surface', () => {
    expect(PREVIEW_ELEVATION_DEG).toBeGreaterThanOrEqual(10);
    expect(PREVIEW_ELEVATION_DEG).toBeLessThanOrEqual(30);
    const [, y, z] = previewCameraPosition(DISTANCE);
    expect(y).toBeGreaterThan(0);
    expect(z).toBeGreaterThan(y);
  });

  it('keeps the whole distance, however it is tilted', () => {
    expect(cameraDistance(previewCameraPosition(DISTANCE))).toBeCloseTo(DISTANCE, 10);
    expect(cameraDistance(previewCameraPosition(DISTANCE, 0))).toBeCloseTo(DISTANCE, 10);
  });
});

/**
 * Centring on the PIECE, not on the frame. The scale is untouched — this only decides where in the
 * box a piece sits — but it is the arithmetic that can crop something, so it is asserted here.
 */
describe('the camera looks at the piece, not at the middle of the box', () => {
  it('centres a piece on itself', () => {
    expect(previewContentOffsetY(1, SIDE)).toBeCloseTo(-0.5, 10);
    expect(previewContentOffsetY(SIDE, SIDE)).toBeCloseTo(-SIDE / 2, 10);
  });

  it('frames the whole box until the model has arrived', () => {
    // Null height = nothing measured yet. Framing the whole frame cannot crop a piece whose size
    // is still unknown, where centring on a guess can.
    expect(previewContentOffsetY(null, SIDE)).toBeCloseTo(-SIDE / 2, 10);
    expect(previewContentOffsetY(0, SIDE)).toBeCloseTo(-SIDE / 2, 10);
    expect(previewContentOffsetY(Number.NaN, SIDE)).toBeCloseTo(-SIDE / 2, 10);
  });

  it('never centres on something taller than the frame', () => {
    expect(previewContentOffsetY(SIDE * 3, SIDE)).toBeCloseTo(-SIDE / 2, 10);
  });

  it('keeps EVERY piece height fully in view, piece top and cell alike', () => {
    // The founder's condition: "make sure every piece is still fully within the bounds of the
    // viewing window". Swept rather than spot-checked — the cell binds at one end of the range and
    // the piece's top at the other, and a sweep catches both without having to know which is which.
    for (let h = 0.05; h <= SIDE + 1e-9; h += 0.05) {
      expect(centredContentFits(h, SIDE, DISTANCE), `height ${h.toFixed(2)} is cropped`).toBe(true);
    }
    expect(centredContentFits(SIDE, SIDE, DISTANCE)).toBe(true);
  });

  it('lifts a short piece off the bottom of the box', () => {
    // The lopsided framing this replaced: a Convoy sat in the bottom third with the top half empty.
    const shortPiece = 0.5;
    const centred = previewContentOffsetY(shortPiece, SIDE);
    const beforeFix = -SIDE / 2;
    expect(centred).toBeGreaterThan(beforeFix);
  });
});

describe('what the framing no longer does', () => {
  it('has no hover zoom', () => {
    // Removed on the founder's instruction: "the zoom feature is not what i wanted, so please get
    // rid of it" (2026-12-12). A reintroduced zoom would also break the fit this file asserts.
    expect(Object.keys(previewFitModule)).not.toContain('PREVIEW_HOVER_ZOOM');
  });

  it('has no per-piece fit', () => {
    // Pieces are drawn at the one shared scale (`pieceScale.ts`), which is the founder's ruling.
    // A `previewFit` here means someone has gone back to sizing each piece to the box.
    expect(Object.keys(previewFitModule)).not.toContain('previewFit');
  });
});
