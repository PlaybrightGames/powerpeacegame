import { describe, it, expect } from 'vitest';
import { uprightRotationX } from './planetOrientation';

describe('uprightRotationX', () => {
  it('leaves a +Y-up planet alone (thin axis already vertical)', () => {
    // Our generated planets: 50 wide, ~10 tall, 50 deep.
    expect(uprightRotationX({ x: 50, y: 10, z: 50 })).toBe(0);
  });

  it('stands up a genuinely Z-up export (thin axis on Z)', () => {
    // A 1296-wide plate lying in XY, 135 thick on Z — what a "+Y Up"-off export looks like.
    expect(uprightRotationX({ x: 1296, y: 1296, z: 135 })).toBeCloseTo(-Math.PI / 2);
  });

  it('leaves a correctly exported planet alone', () => {
    // Regression: the shipped art IS +Y up — Blender puts the conversion on the node, so only the
    // raw vertex data looks Z-up. Measured from the world box, the thin axis is already Y, and
    // rotating anyway is what stood the planets on their edge.
    expect(uprightRotationX({ x: 1296, y: 135, z: 1296 })).toBe(0);
  });

  it('leaves a cube alone rather than spinning it arbitrarily', () => {
    // The loading placeholder is a cube; a fit loop must not flip on it.
    expect(uprightRotationX({ x: 1, y: 1, z: 1 })).toBe(0);
  });
});
