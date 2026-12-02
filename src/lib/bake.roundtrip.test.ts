/**
 * bake.roundtrip.test.ts — proves the generator is REAL, not decorative.
 *
 * We build a mesh straight from `generatePlanet` game truth, painting each cell's vertex colour with
 * the terrain-dictionary colour for its biome (exactly what an artist's `.glb` would carry), then run
 * it through the ACTUAL bake (`makeRaycastSampler` + `bakePlanetMap`). The baked `mapData` types must
 * equal the generator's `toMapData` types — i.e. what you render round-trips back to the same terrain
 * the engine plays on. This is the guarantee that a hand-authored planet painted to the dictionary is
 * a drop-in replacement with no downstream change.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { generatePlanet, type PlanetParams } from './generatePlanet';
import { makeRaycastSampler } from './raycastSampler';
import { bakePlanetMap } from './bake';
import { axialToWorld, type Layout } from './hex';
import { DEFAULT_TERRAIN_DICTIONARY } from './terrainDictionary';
import type { TerrainType } from './terrain';

const layout: Layout = { orientation: 'flat', size: 0.5 };
const params: PlanetParams = {
  radius: 6,
  seed: 20260810,
  maxElevation: 2.6,
  seaLevel: 0.32,
  layout,
  noiseScale: 0.45,
  fbm: { octaves: 5 },
  islandFalloff: 0.5,
};

const DICT_COLOR: Record<TerrainType, [number, number, number]> = Object.fromEntries(
  DEFAULT_TERRAIN_DICTIONARY.map((e) => [e.type, [e.color.r, e.color.g, e.color.b]]),
) as Record<TerrainType, [number, number, number]>;

/**
 * Build one flat colour patch per cell at its ground elevation, tinted by the cell's biome via the
 * dictionary — the mesh an artist would deliver, expressed from game truth. Half-extent 0.25 < the
 * min hex-centre spacing, so a vertical ray at a cell centre only ever hits that cell's patch.
 */
function buildBiomeMesh(planet: ReturnType<typeof generatePlanet>): THREE.Mesh {
  const h = 0.25;
  const positions: number[] = [];
  const colors: number[] = [];
  for (const cell of planet.cells) {
    const p = axialToWorld({ q: cell.q, r: cell.r }, layout);
    const y = cell.elevation;
    const [cr, cg, cb] = DICT_COLOR[cell.type];
    const corners: [number, number, number][] = [
      [p.x - h, y, p.z - h],
      [p.x + h, y, p.z - h],
      [p.x + h, y, p.z + h],
      [p.x - h, y, p.z + h],
    ];
    // two triangles (0,1,2) (0,2,3)
    for (const [a, b, c] of [[0, 1, 2], [0, 2, 3]] as const) {
      for (const idx of [a, b, c]) {
        positions.push(...corners[idx]);
        colors.push(cr, cg, cb);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
}

describe('generatePlanet → mesh → bake round-trip', () => {
  it('baked mapData types match the generator, cell for cell', () => {
    const planet = generatePlanet(params);
    const truth = planet.toMapData('p0');

    const mesh = buildBiomeMesh(planet);
    const sampler = makeRaycastSampler(mesh);
    const baked = bakePlanetMap({ planetId: 'p0', radius: params.radius, layout, layerSize: 1 }, sampler);

    // Every cell the truth map has, the bake found — and typed identically.
    let compared = 0;
    for (const t of truth.tiles) {
      const b = baked.tileAt(t.q, t.r);
      expect(b, `cell (${t.q},${t.r}) missing from bake`).toBeDefined();
      expect(b!.type, `type mismatch at (${t.q},${t.r})`).toBe(t.type);
      expect(b!.layer).toBe(t.layer);
      compared++;
    }
    expect(compared).toBe(truth.tiles.length);
    expect(compared).toBeGreaterThan(50); // a meaningful planet, not a stub
  });
});
