import { describe, it, expect } from 'vitest';
import { fitAnchorY, fitScale, resolveScale } from './fitModel';

describe('fitScale', () => {
  it('scales a measured width to the footprint the board asked for', () => {
    expect(fitScale(80, 1)).toBeCloseTo(0.0125);
    expect(fitScale(2112, 50)).toBeCloseTo(50 / 2112);
  });

  it('refuses a width that cannot be fitted', () => {
    expect(fitScale(0, 1)).toBeNull();
    expect(fitScale(-3, 1)).toBeNull();
    expect(fitScale(Number.NaN, 1)).toBeNull();
    expect(fitScale(10, 0)).toBeNull();
  });
});

describe('resolveScale', () => {
  it('uses a fixed scale as given, whatever the mesh measures', () => {
    // Pieces: the artist's authored size is the truth, so the measured width must not matter.
    expect(resolveScale(29.6, { scale: 50 / 2112 })).toBe(50 / 2112);
    expect(resolveScale(128, { scale: 50 / 2112 })).toBe(50 / 2112);
  });

  it('fits to a footprint when no fixed scale is given', () => {
    expect(resolveScale(2112, { footprint: 50 })).toBeCloseTo(50 / 2112);
  });

  it('refuses a fixed scale that cannot be applied', () => {
    expect(resolveScale(10, { scale: 0 })).toBeNull();
    expect(resolveScale(10, { scale: -1 })).toBeNull();
    expect(resolveScale(10, { scale: Number.NaN })).toBeNull();
  });
});

/**
 * Run the fit to convergence the way the render loop does, and report where the model's base
 * actually ends up in world space. `modelMinY` is the model's own un-scaled lowest point.
 */
function settle({
  parentWorldY,
  modelMinY,
  footprint = 0,
  modelWidth,
  fixedScale,
  lift = 0,
  frames = 40,
}: {
  parentWorldY: number;
  modelMinY: number;
  footprint?: number;
  modelWidth: number;
  /** Skip the fit and hold this scale, the way pieces are drawn. */
  fixedScale?: number;
  lift?: number;
  frames?: number;
}): number {
  let scale = 1;
  let y = 0;
  for (let i = 0; i < frames; i++) {
    const anchorWorldY = parentWorldY + y + scale * modelMinY;
    const nextScale = fixedScale ?? fitScale(modelWidth * scale, footprint * scale)!; // measured box scales too
    const nextY = fitAnchorY({
      anchorWorldY,
      parentWorldY,
      currentY: y,
      appliedScale: scale,
      nextScale,
      lift,
    })!;
    scale = nextScale;
    y = nextY;
  }
  return parentWorldY + y + scale * modelMinY; // world Y of the model's base
}

describe('fitAnchorY', () => {
  it('lands the model on its parent, not on the world origin', () => {
    // A piece standing on terrain 1.8 units up — the moon case that was rendering underground.
    expect(settle({ parentWorldY: 1.8, modelMinY: 0, footprint: 1.5, modelWidth: 30 })).toBeCloseTo(1.8, 5);
  });

  it('still works when the parent IS the origin (the planet case that always looked right)', () => {
    expect(settle({ parentWorldY: 0, modelMinY: 0, footprint: 50, modelWidth: 2112 })).toBeCloseTo(0, 5);
  });

  it('handles art whose own geometry starts below its origin', () => {
    expect(settle({ parentWorldY: 0.42, modelMinY: -4, footprint: 2, modelWidth: 128 })).toBeCloseTo(0.42, 5);
  });

  it('seats a piece drawn at a fixed scale on its parent too', () => {
    // Pieces skip the fit and hold the shared art scale; the anchoring must not depend on fitting.
    expect(settle({ parentWorldY: 1.8, modelMinY: -4, modelWidth: 128, fixedScale: 50 / 2112 })).toBeCloseTo(1.8, 5);
  });

  it('applies `lift` on top of the fit, in world units', () => {
    expect(settle({ parentWorldY: 1.8, modelMinY: 0, footprint: 1.5, modelWidth: 30, lift: -0.39 })).toBeCloseTo(1.8 - 0.39, 5);
  });

  it('refuses a degenerate scale rather than emitting NaN into the scene graph', () => {
    const base = { anchorWorldY: 1, parentWorldY: 0, currentY: 0, nextScale: 1 };
    expect(fitAnchorY({ ...base, appliedScale: 0 })).toBeNull();
    expect(fitAnchorY({ ...base, appliedScale: Number.NaN })).toBeNull();
    expect(fitAnchorY({ ...base, appliedScale: 1, nextScale: 0 })).toBeNull();
  });
});
