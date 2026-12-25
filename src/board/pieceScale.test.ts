import { describe, it, expect } from 'vitest';
import {
  cellFill,
  cellSpan,
  pieceScaleForCellSize,
  PIECE_WORLD_SCALE,
  REFERENCE_PLANET_AUTHORED_DIAMETER,
} from './pieceScale';
import { CELL_SCALE, DEFAULT_HEX_CELL_SIZE, PLANET_WORLD_RADIUS } from '../lib/planetPresets';

describe('PIECE_WORLD_SCALE', () => {
  it('is the reference planet\'s scale, shrunk with the cells (founder, 2026-12-24)', () => {
    expect(CELL_SCALE).toBeCloseTo(0.75, 12);
    expect(REFERENCE_PLANET_AUTHORED_DIAMETER * PIECE_WORLD_SCALE).toBeCloseTo(PLANET_WORLD_RADIUS * 2 * CELL_SCALE, 10);
  });

  it('keeps every piece filling the same share of its cell as at the old 1.5 cell', () => {
    // Fill = drawn size / cell span. Both went ×0.75, so the fraction is the one the art was judged at.
    const oldFill = (64 * ((PLANET_WORLD_RADIUS * 2) / REFERENCE_PLANET_AUTHORED_DIAMETER)) / (2 * 1.5);
    expect(cellFill({ x: 64, z: 1 }).x).toBeCloseTo(oldFill, 12);
  });

  it('draws a Tier IV factory (128 authored units across) about one hex cell corner to corner', () => {
    // The calibration check: if this number moves, every piece on the board changes size with it.
    // 128 is the OLD blockout; the 2026-12-02 art is half that, which is why /piece-demo now
    // reports the fill percentage rather than leaving it to the eye.
    expect(128 * PIECE_WORLD_SCALE).toBeCloseTo(DEFAULT_HEX_CELL_SIZE * 2, 1);
  });
});

describe('cellSpan', () => {
  it('is wider corner-to-corner than flat-to-flat, because the board tiles FLAT-TOP hexes', () => {
    const span = cellSpan();
    expect(span.x).toBeCloseTo(2.25, 6); // 2 x 1.125
    expect(span.z).toBeCloseTo(1.948557, 5); // sqrt(3) x 1.125
    expect(span.x).toBeGreaterThan(span.z);
  });

  it('scales with the cell size it is given', () => {
    expect(cellSpan(3).x).toBeCloseTo(6, 6);
  });
});

describe('cellFill', () => {
  it('reports the fraction of the cell a piece covers, per axis', () => {
    // The 2026-12-02 Tier IV factory: 64 authored across, 45.25 deep.
    const fill = cellFill({ x: 64, z: 45.25 });
    expect(fill.x).toBeCloseTo(0.5049, 3);
    expect(fill.z).toBeCloseTo(0.4123, 3);
    expect(fill.worst).toBeCloseTo(fill.x, 10);
  });

  it('takes the SHORTER axis of the hex seriously — the same size fills more of Z than of X', () => {
    const fill = cellFill({ x: 100, z: 100 });
    expect(fill.z).toBeGreaterThan(fill.x);
  });

  it('goes over 1 for a piece that overhangs its cell', () => {
    // The old Tier IV blockout was exactly one cell across; the City is wider than one is deep.
    expect(cellFill({ x: 128, z: 101.4 }).worst).toBeGreaterThan(1);
    expect(cellFill({ x: 78.11, z: 77.76 }).z).toBeGreaterThan(0.7);
  });

  it('is zero for a piece with no size yet, rather than NaN', () => {
    expect(cellFill({ x: 0, z: 0 }).worst).toBe(0);
  });
});

describe('pieceScaleForCellSize', () => {
  it('is the board constant itself at the default cell size', () => {
    expect(pieceScaleForCellSize(DEFAULT_HEX_CELL_SIZE)).toBeCloseTo(PIECE_WORLD_SCALE, 12);
  });

  it('keeps a piece the same fraction of its cell on a smaller-celled planet', () => {
    // The invariant the demo planets need. HeroPlanet tiles size-0.4 cells against the board's
    // 1.5, so the raw constant drew a piece ~3.75x its cell — which is why a real tank.glb
    // swallowed /world-demo the moment the art existed (it had been drawing a 1-unit fallback).
    const tank = { x: 18.21, z: 38.42 };
    const onBoard = cellFill(tank, DEFAULT_HEX_CELL_SIZE);
    const ratio = pieceScaleForCellSize(0.4) / PIECE_WORLD_SCALE;
    const onDemo = cellFill({ x: tank.x * ratio, z: tank.z * ratio }, 0.4);
    expect(onDemo.x).toBeCloseTo(onBoard.x, 12);
    expect(onDemo.z).toBeCloseTo(onBoard.z, 12);
  });

  it('is far smaller than the 1.1 HeroPlanet used to hardcode', () => {
    // A guard against anyone reintroducing a hand-tuned per-piece number: at the demo's cell size
    // the honest scale is ~0.006, three orders of magnitude off the old literal.
    expect(pieceScaleForCellSize(0.4)).toBeLessThan(0.01);
  });
});
