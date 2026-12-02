/**
 * End-to-end bake: a real three.js downward-raycast sampler feeding the pure bake core, over a
 * built terrain mesh. Proves raycast → snap-layer → classify-type → mapData works together.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { makeRaycastSampler } from './raycastSampler';
import { bakePlanetMap } from './bake';
import type { Layout } from './hex';

/** Build a subdivided terrain plane with per-vertex height and colour from `(x, z)`. */
function terrainMesh(
  steps: number,
  half: number,
  heightFn: (x: number, z: number) => number,
  colorFn: (x: number, z: number) => [number, number, number],
): THREE.Mesh {
  const N = steps + 1;
  const verts: number[] = [];
  const cols: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const x = -half + 2 * half * (i / steps);
      const z = -half + 2 * half * (j / steps);
      verts.push(x, heightFn(x, z), z);
      cols.push(...colorFn(x, z));
    }
  }
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < steps; j++) {
      const a = i * N + j;
      const b = a + 1;
      const c = a + N;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  geom.setIndex(idx);
  geom.computeVertexNormals();
  return new THREE.Mesh(
    geom,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  );
}

const layout: Layout = { orientation: 'flat', size: 1 };

describe('raycast bake (end-to-end)', () => {
  it('bakes height→layer and colour→type from a real mesh, dropping off-mesh cells', () => {
    // Ground ramps in height along x (y = 2 + 0.2x), and is ocean-blue for x<0, plain-green for x≥0.
    // Mesh only spans ±3.5, so hexes farther out (x = ±4.5) miss the ray and are dropped.
    const mesh = terrainMesh(
      24,
      3.5,
      (x) => 2 + 0.2 * x,
      (x) => (x < 0 ? [0, 0, 1] : [0, 1, 0]),
    );
    const sampler = makeRaycastSampler(mesh);
    const map = bakePlanetMap({ planetId: 'terra', radius: 3, layout, layerSize: 1 }, sampler);

    // (2,0) → world x=3: plain, height 2.6 → layer 3
    const right = map.tileAt(2, 0)!;
    expect(right.type).toBe('plain');
    expect(right.layer).toBe(3);
    expect(right.height).toBeCloseTo(2.6, 4);

    // (-2,0) → world x=-3: ocean, height 1.4 → layer 1
    const left = map.tileAt(-2, 0)!;
    expect(left.type).toBe('ocean');
    expect(left.layer).toBe(1);

    // (3,0) → world x=4.5, beyond the mesh → dropped
    expect(map.tileAt(3, 0)).toBeUndefined();
    // ...but the disc still produced plenty of tiles
    expect(map.tiles.length).toBeGreaterThan(10);
  });
});
