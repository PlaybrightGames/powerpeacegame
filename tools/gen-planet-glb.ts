/**
 * gen-planet-glb.ts — emit real planet `.glb` files from `generatePlanet` game truth.
 *
 * Each `.glb` is a draped terrain surface whose COLOR_0 vertex-colour layer is the terrain-DICTIONARY
 * colour of each point's biome — i.e. the invisible "type layer" an artist would paint (ART_SPEC §3).
 * Feeding it to `tools/bake-planet.ts` recovers `mapData` with the same types, so these files are the
 * real, swappable art input to the pipeline (not a mock): drop a hand-authored `.glb` in their place
 * and nothing downstream changes.
 *
 * Uses the SHARED `planetPresets`, so a generated `.glb` matches what `BiomePlanet` renders on the
 * board. Run:  npx vite-node tools/gen-planet-glb.ts
 * Emits into public/packs/base/planets/<id>.glb.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { generatePlanet } from '../src/lib/generatePlanet';
import { planetParams, planetLayout, PLANET_WORLD_RADIUS } from '../src/lib/planetPresets';
import { buildSmoothTerrainGeometry } from '../src/board/proceduralPlanet';
import { DEFAULT_TERRAIN_DICTIONARY } from '../src/lib/terrainDictionary';
import type { BiomeProfile } from '../src/lib/biome';
import type { TerrainType } from '../src/lib/terrain';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'public', 'packs', 'base', 'planets');

const DICT: Record<TerrainType, [number, number, number]> = Object.fromEntries(
  DEFAULT_TERRAIN_DICTIONARY.map((e) => [e.type, [e.color.r, e.color.g, e.color.b]]),
) as Record<TerrainType, [number, number, number]>;

const align4 = (n: number): number => (n + 3) & ~3;

/** Serialise an indexed BufferGeometry (position + normal + COLOR_0 + indices) to a self-contained .glb. */
function geometryToGlb(geo: THREE.BufferGeometry, name: string): Buffer {
  const pos = geo.getAttribute('position').array as Float32Array;
  const nrm = geo.getAttribute('normal').array as Float32Array;
  const colA = geo.getAttribute('color').array as ArrayLike<number>;
  const col = colA instanceof Float32Array ? colA : Float32Array.from(colA);
  const idx = Uint32Array.from(geo.getIndex()!.array);
  const count = pos.length / 3;

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) {
      const v = pos[i * 3 + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }

  // BIN layout: POSITION | NORMAL | COLOR_0 | INDICES, each 4-byte aligned.
  const posOff = 0;
  const nrmOff = align4(posOff + pos.byteLength);
  const colOff = align4(nrmOff + nrm.byteLength);
  const idxOff = align4(colOff + col.byteLength);
  const binLen = align4(idxOff + idx.byteLength);
  const bin = new Uint8Array(binLen);
  bin.set(new Uint8Array(pos.buffer, pos.byteOffset, pos.byteLength), posOff);
  bin.set(new Uint8Array(nrm.buffer, nrm.byteOffset, nrm.byteLength), nrmOff);
  bin.set(new Uint8Array(col.buffer, col.byteOffset, col.byteLength), colOff);
  bin.set(new Uint8Array(idx.buffer, idx.byteOffset, idx.byteLength), idxOff);

  const gltf = {
    asset: { version: '2.0', generator: 'pnp gen-planet-glb.ts' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name }],
    meshes: [{
      name,
      primitives: [{
        attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 },
        indices: 3,
        material: 0,
        mode: 4,
      }],
    }],
    materials: [{
      name: `${name}_mat`,
      pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 },
    }],
    accessors: [
      { bufferView: 0, componentType: 5126, count, type: 'VEC3', min, max }, // POSITION
      { bufferView: 1, componentType: 5126, count, type: 'VEC3' },           // NORMAL
      { bufferView: 2, componentType: 5126, count, type: 'VEC3' },           // COLOR_0 (biome type)
      { bufferView: 3, componentType: 5125, count: idx.length, type: 'SCALAR' }, // indices (u32)
    ],
    bufferViews: [
      { buffer: 0, byteOffset: posOff, byteLength: pos.byteLength, target: 34962 },
      { buffer: 0, byteOffset: nrmOff, byteLength: nrm.byteLength, target: 34962 },
      { buffer: 0, byteOffset: colOff, byteLength: col.byteLength, target: 34962 },
      { buffer: 0, byteOffset: idxOff, byteLength: idx.byteLength, target: 34963 },
    ],
    buffers: [{ byteLength: bin.length }],
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = align4(jsonBytes.length) - jsonBytes.length;
  const jsonChunkLen = jsonBytes.length + jsonPad;
  const total = 12 + 8 + jsonChunkLen + 8 + bin.length;
  const out = Buffer.alloc(total);
  let o = 0;
  out.writeUInt32LE(0x46546c67, o); o += 4; // 'glTF'
  out.writeUInt32LE(2, o); o += 4;
  out.writeUInt32LE(total, o); o += 4;
  out.writeUInt32LE(jsonChunkLen, o); o += 4;
  out.writeUInt32LE(0x4e4f534a, o); o += 4; // 'JSON'
  Buffer.from(jsonBytes).copy(out, o); o += jsonBytes.length;
  for (let i = 0; i < jsonPad; i++) out.writeUInt8(0x20, o++);
  out.writeUInt32LE(bin.length, o); o += 4;
  out.writeUInt32LE(0x004e4942, o); o += 4; // 'BIN\0'
  Buffer.from(bin).copy(out, o);
  return out;
}

const PLANETS: { id: string; seed: number; profile: BiomeProfile }[] = [
  { id: 'p0', seed: 1, profile: 'terran' },
  { id: 'p1', seed: 2, profile: 'terran' },
  { id: 'p2', seed: 3, profile: 'terran' },
  { id: 'p3', seed: 4, profile: 'lunar' }, // the moon (board_positions.sql p3 = is_frontier)
];

mkdirSync(OUT_DIR, { recursive: true });
for (const spec of PLANETS) {
  const planet = generatePlanet(planetParams(spec.seed, spec.profile));
  // COLOR_0 = the biome's dictionary colour (the bakeable "type layer"). Built at the true datum
  // radius so the baked grid (planetLayout/hexRadiusCells) lines up with the surface.
  const geo = buildSmoothTerrainGeometry(planet.field, planetLayout(), {
    rings: 140,
    sectors: 240,
    uvScale: 0.4,
    tileRadius: PLANET_WORLD_RADIUS,
    colorFn: (x, z, _y, _s, out) => {
      const [r, g, b] = DICT[planet.sampleType(x, z)];
      return out.setRGB(r, g, b);
    },
  });
  const glb = geometryToGlb(geo, spec.id);
  const outPath = join(OUT_DIR, `${spec.id}.glb`);
  writeFileSync(outPath, glb);

  const land = planet.cells.filter((c) => c.type !== 'ocean').length;
  const pct = ((land / planet.cells.length) * 100).toFixed(0);
  console.log(
    `wrote planets/${spec.id}.glb  (${(glb.length / 1024).toFixed(0)} KB, ${spec.profile}, ${pct}% land)`,
  );
  geo.dispose();
}
