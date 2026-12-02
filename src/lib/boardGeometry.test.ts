import { describe, it, expect } from 'vitest';
import {
  planetCenter,
  rotateXZ,
  planetLocalToWorld,
  worldToPlanetLocal,
  planetLocalToWorld3,
  DEFAULT_GEOMETRY,
  SLOT_COUNT,
} from './boardGeometry';
import { axialToWorld, type Axial, type Layout } from './hex';

const layout: Layout = { orientation: 'flat', size: 0.5 };

describe('planetCenter', () => {
  it('places the four slots at the quadrant centres (±boxSize/4)', () => {
    const off = DEFAULT_GEOMETRY.boxSize / 4; // 150/4 = 37.5
    expect(planetCenter(0)).toEqual({ x: -off, z: -off }); // top-left
    expect(planetCenter(1)).toEqual({ x: off, z: -off }); // top-right
    expect(planetCenter(2)).toEqual({ x: -off, z: off }); // bottom-left
    expect(planetCenter(3)).toEqual({ x: off, z: off }); // bottom-right
  });

  it('scales with the box size', () => {
    expect(planetCenter(3, { boxSize: 200, planetRadius: 25 })).toEqual({ x: 50, z: 50 });
  });

  it('rejects an out-of-range slot', () => {
    expect(() => planetCenter(4)).toThrow();
    expect(() => planetCenter(-1)).toThrow();
    expect(() => planetCenter(1.5)).toThrow();
  });
});

describe('rotateXZ', () => {
  it('is the identity at angle 0', () => {
    expect(rotateXZ({ x: 3, z: -2 }, 0)).toEqual({ x: 3, z: -2 });
  });

  it('rotates a quarter turn', () => {
    const r = rotateXZ({ x: 1, z: 0 }, Math.PI / 2);
    expect(r.x).toBeCloseTo(0, 10);
    expect(r.z).toBeCloseTo(1, 10);
  });

  it('rotateXZ(-angle) undoes rotateXZ(angle)', () => {
    const p = { x: 4.2, z: -1.7 };
    const back = rotateXZ(rotateXZ(p, 1.3), -1.3);
    expect(back.x).toBeCloseTo(p.x, 10);
    expect(back.z).toBeCloseTo(p.z, 10);
  });
});

describe('planetLocalToWorld', () => {
  it('maps the local origin cell to the planet centre (any angle)', () => {
    const center = planetCenter(2);
    for (const angle of [0, 1.1, Math.PI]) {
      const w = planetLocalToWorld({ q: 0, r: 0 }, 2, angle, layout);
      expect(w.x).toBeCloseTo(center.x, 10);
      expect(w.z).toBeCloseTo(center.z, 10);
    }
  });

  it('at angle 0 is just the local layout offset plus the centre', () => {
    const hex: Axial = { q: 2, r: -1 };
    const local = axialToWorld(hex, layout);
    const center = planetCenter(1);
    const w = planetLocalToWorld(hex, 1, 0, layout);
    expect(w.x).toBeCloseTo(local.x + center.x, 10);
    expect(w.z).toBeCloseTo(local.z + center.z, 10);
  });
});

describe('local ⇄ world round-trip (the launch/land invariant)', () => {
  const hexes: Axial[] = [
    { q: 0, r: 0 },
    { q: 2, r: -1 },
    { q: -3, r: 4 },
    { q: 5, r: 5 },
  ];

  it('recovers the exact planet-local cell across every slot and angle', () => {
    for (let slot = 0; slot < SLOT_COUNT; slot++) {
      for (const angle of [0, Math.PI / 2, 1.3, -2.4, Math.PI]) {
        for (const hex of hexes) {
          const world = planetLocalToWorld(hex, slot, angle, layout);
          const back = worldToPlanetLocal(world, slot, angle, layout);
          expect(back).toEqual(hex);
        }
      }
    }
  });
});

describe('planetLocalToWorld3', () => {
  it('adds Y from the layer, independent of spin', () => {
    const layerSize = 1;
    const a = planetLocalToWorld3({ q: 1, r: 1 }, 3, 0, 0, layout, layerSize);
    const b = planetLocalToWorld3({ q: 1, r: 1 }, 3, 0, 2.0, layout, layerSize);
    expect(a.y).toBe(3); // layer 3 * size 1
    expect(b.y).toBe(3); // spin doesn't change height
  });
});
