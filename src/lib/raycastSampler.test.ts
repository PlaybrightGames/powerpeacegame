import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { makeRaycastSampler } from './raycastSampler';
import { classifyColor } from './terrainDictionary';

/** Build a quad mesh from four corners (two triangles) with a per-vertex colour. */
function quad(corners: [number, number, number][], color: [number, number, number]): THREE.Mesh {
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(corners.flat());
  const colors = new Float32Array(corners.flatMap(() => color));
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.computeVertexNormals();
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  return new THREE.Mesh(geometry, material);
}

describe('makeRaycastSampler', () => {
  it('reads the ground height and vertex colour under a point', () => {
    // flat green plane at y = 2, spanning [-5, 5] in x and z
    const mesh = quad(
      [
        [-5, 2, -5],
        [5, 2, -5],
        [5, 2, 5],
        [-5, 2, 5],
      ],
      [0, 1, 0], // green → plain
    );
    const sample = makeRaycastSampler(mesh);

    const hit = sample(0, 0)!;
    expect(hit).not.toBeNull();
    expect(hit.height).toBeCloseTo(2, 5);
    expect(classifyColor(hit.color)).toBe('plain');
  });

  it('returns null when the ray misses the mesh', () => {
    const mesh = quad(
      [
        [-1, 0, -1],
        [1, 0, -1],
        [1, 0, 1],
        [-1, 0, 1],
      ],
      [0, 1, 0],
    );
    const sample = makeRaycastSampler(mesh);
    expect(sample(100, 100)).toBeNull();
  });

  it('interpolates height across a sloped surface', () => {
    // plane tilted along x: y = 0 at x = -5, y = 10 at x = 5 → y = 5 at x = 0
    const mesh = quad(
      [
        [-5, 0, -5],
        [5, 10, -5],
        [5, 10, 5],
        [-5, 0, 5],
      ],
      [0, 1, 0],
    );
    const sample = makeRaycastSampler(mesh);
    expect(sample(0, 0)!.height).toBeCloseTo(5, 5);
    expect(sample(-5, 0)!.height).toBeCloseTo(0, 5);
    expect(sample(5, 0)!.height).toBeCloseTo(10, 5);
  });
});

describe('makeRaycastSampler — layered surfaces', () => {
  /** A seabed at y=1 with a water surface at y=3 over it, both spanning [-5, 5]. */
  function pond(): THREE.Group {
    const bed = quad(
      [
        [-5, 1, -5],
        [5, 1, -5],
        [5, 1, 5],
        [-5, 1, 5],
      ],
      [0, 1, 0],
    );
    bed.name = 'Green_Terracotta';
    const water = quad(
      [
        [-5, 3, -5],
        [5, 3, -5],
        [5, 3, 5],
        [-5, 3, 5],
      ],
      [0, 0, 1],
    );
    water.name = 'Stationary_Water';
    const group = new THREE.Group();
    group.add(bed, water);
    return group;
  }

  it('reports the topmost surface by default', () => {
    const sample = makeRaycastSampler(pond());
    const hit = sample(0, 0)!;
    expect(hit.height).toBeCloseTo(3, 5);
    expect(hit.block).toBe('Stationary_Water');
  });

  it('reads the bed beneath a skipped surface, but still types it by the surface', () => {
    // Regression: an ocean cell that records the water surface as its ground height lands exactly
    // on the renderer's water plane, and the two coplanar surfaces z-fight across the whole ocean.
    const sample = makeRaycastSampler(pond(), {
      skipForHeight: (name) => name === 'Stationary_Water',
    });
    const hit = sample(0, 0)!;
    expect(hit.height).toBeCloseTo(1, 5); // the bed, not the water
    expect(hit.block).toBe('Stationary_Water'); // still ocean for typing
  });

  it('falls back to the surface when everything under the ray is skipped', () => {
    const sample = makeRaycastSampler(pond(), { skipForHeight: () => true });
    expect(sample(0, 0)!.height).toBeCloseTo(3, 5);
  });

  it('finds the object name on a multi-mesh planet', () => {
    const sample = makeRaycastSampler(pond());
    expect(sample(4, 4)!.block).toBe('Stationary_Water');
  });
});
