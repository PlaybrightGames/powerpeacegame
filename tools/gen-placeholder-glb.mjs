// Procedural CC0 placeholder-.glb generator (Power & Peace base pack).
//
// Authoring these ourselves keeps them provably CC0 / public-domain, tiny, and
// re-buildable from source (no opaque binaries, no download). They obey the
// ART_SPEC.md §2 conventions so a *real* asset can replace them 1:1 with zero
// code change:
//   - authored at the ORIGIN, +Y up, transforms applied
//   - directional pieces: base centre at origin, +Z forward
//   - planet tile: datum plane (sea level) at Y=0, body extends −Y, datum radius 25 (ART_SPEC v0.3)
//   - one PBR metal-rough material per mesh, neutral colour (tint at runtime, §7)
//
// These are deliberately un-compressed (no Draco/Meshopt) and un-textured — a
// documented placeholder deviation from §6. Real pack assets get the full
// treatment; the loader path does not care either way.
//
// Run:  node tools/gen-placeholder-glb.mjs
// Emits the .glb files into public/packs/base/{pieces,planets}/.

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PACK_DIR = join(ROOT, 'public', 'packs', 'base');

// ── Geometry builders (flat-shaded, non-indexed triangles) ───────────────────
// Each face carries its own vertices with a single face normal, so a plain
// MeshStandardMaterial lights it correctly without smoothing artefacts.

/** Push one triangle (a,b,c wound CCW when seen from outside) with a flat normal. */
function tri(out, a, b, c) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len; ny /= len; nz /= len;
  for (const p of [a, b, c]) {
    out.positions.push(p[0], p[1], p[2]);
    out.normals.push(nx, ny, nz);
  }
}

function quad(out, a, b, c, d) {
  tri(out, a, b, c);
  tri(out, a, c, d);
}

/**
 * Axis-aligned box, base centre at the origin, rising +Y (ART_SPEC §2 piece rule).
 * @param hx half-width (X), @param hz half-depth (Z), @param height full height (+Y).
 */
function box(hx, height, hz) {
  const out = { positions: [], normals: [] };
  const y0 = 0, y1 = height;
  const p = [
    [-hx, y0, -hz], [hx, y0, -hz], [hx, y0, hz], [-hx, y0, hz], // bottom 0..3
    [-hx, y1, -hz], [hx, y1, -hz], [hx, y1, hz], [-hx, y1, hz], // top    4..7
  ];
  quad(out, p[4], p[5], p[6], p[7]); // top   (+Y)
  quad(out, p[3], p[2], p[1], p[0]); // bottom(−Y)
  quad(out, p[0], p[1], p[5], p[4]); // −Z
  quad(out, p[2], p[3], p[7], p[6]); // +Z (forward)
  quad(out, p[1], p[2], p[6], p[5]); // +X
  quad(out, p[3], p[0], p[4], p[7]); // −X
  return out;
}

/** Move a built mesh by (dx, dy, dz). */
function translate(geom, dx, dy, dz) {
  const positions = geom.positions.slice();
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] += dx; positions[i + 1] += dy; positions[i + 2] += dz;
  }
  return { positions, normals: geom.normals.slice() };
}

/** Several meshes as one (one material, one draw). */
function merge(...geoms) {
  return {
    positions: geoms.flatMap((g) => g.positions),
    normals: geoms.flatMap((g) => g.normals),
  };
}

/**
 * PLACEHOLDER spacecraft for the pieces that fly between planets, until the artist's art exists:
 * a fuselage, swept wings and a tail fin — a readable "thing that flies", nothing more. Authored to
 * the pieces' SHARED scale (a Tier I factory is ~30 units across, so this reads ~40 long), base at
 * y = 0, nose toward +Z (the board turns pieces to face their travel direction along +Z).
 * Replace the .glb with the real piece under the same name and no code changes.
 */
function craft(length = 40, span = 34, height = 8) {
  const fuselage = box(length * 0.1, height, length / 2);
  const nose = translate(box(length * 0.06, height * 0.7, length * 0.08), 0, height * 0.1, length / 2 + length * 0.08);
  const wings = translate(box(span / 2, height * 0.16, length * 0.16), 0, height * 0.35, -length * 0.02);
  const tail = translate(box(length * 0.02, height * 0.9, length * 0.08), 0, height, -length * 0.4);
  return merge(fuselage, nose, wings, tail);
}

/**
 * Regular n-gon prism token. Top face sits on the datum plane at Y=0 and the
 * body extends −Y by `height` (ART_SPEC §2 planet rule: datum at Y=0, base −Y).
 */
function prism(radius, height, sides) {
  const out = { positions: [], normals: [] };
  const yTop = 0, yBot = -height;
  const ring = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    ring.push([Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  const cTop = [0, yTop, 0], cBot = [0, yBot, 0];
  for (let i = 0; i < sides; i++) {
    const [x0, z0] = ring[i];
    const [x1, z1] = ring[(i + 1) % sides];
    const t0 = [x0, yTop, z0], t1 = [x1, yTop, z1];
    const b0 = [x0, yBot, z0], b1 = [x1, yBot, z1];
    tri(out, cTop, t0, t1);      // top fan (+Y up)
    tri(out, cBot, b1, b0);      // bottom fan (−Y)
    quad(out, t0, b0, b1, t1);   // side wall
  }
  return out;
}

// ── glTF 2.0 / .glb assembly ─────────────────────────────────────────────────

function align4(n) { return (n + 3) & ~3; }

/** Build a self-contained .glb Buffer from geometry + a single PBR material. */
function toGlb(geom, { name, baseColor, metallic = 0.0, roughness = 0.85 }) {
  const positions = Float32Array.from(geom.positions);
  const normals = Float32Array.from(geom.normals);
  const count = positions.length / 3;

  // min/max over POSITION (required by the glTF spec for that accessor).
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) {
      const v = positions[i * 3 + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }

  const posBytes = positions.byteLength;
  const nrmOffset = align4(posBytes);
  const binLength = nrmOffset + normals.byteLength;
  const bin = new Uint8Array(align4(binLength));
  bin.set(new Uint8Array(positions.buffer), 0);
  bin.set(new Uint8Array(normals.buffer), nrmOffset);

  const gltf = {
    asset: { version: '2.0', generator: 'pnp gen-placeholder-glb.mjs (CC0)' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name }],
    meshes: [{
      name,
      primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, material: 0, mode: 4 }],
    }],
    // Own material slot = the runtime-tintable region (ART_SPEC §7).
    materials: [{
      name: `${name}_tint`,
      pbrMetallicRoughness: {
        baseColorFactor: [...baseColor, 1],
        metallicFactor: metallic,
        roughnessFactor: roughness,
      },
    }],
    accessors: [
      { bufferView: 0, componentType: 5126, count, type: 'VEC3', min, max }, // POSITION (float)
      { bufferView: 1, componentType: 5126, count, type: 'VEC3' },           // NORMAL (float)
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes, target: 34962 },
      { buffer: 0, byteOffset: nrmOffset, byteLength: normals.byteLength, target: 34962 },
    ],
    buffers: [{ byteLength: bin.length }],
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = align4(jsonBytes.length) - jsonBytes.length;
  const jsonChunkLen = jsonBytes.length + jsonPad;

  const total = 12 + 8 + jsonChunkLen + 8 + bin.length;
  const buf = Buffer.alloc(total);
  let o = 0;
  buf.writeUInt32LE(0x46546c67, o); o += 4; // 'glTF'
  buf.writeUInt32LE(2, o); o += 4;          // version
  buf.writeUInt32LE(total, o); o += 4;      // total length
  // JSON chunk
  buf.writeUInt32LE(jsonChunkLen, o); o += 4;
  buf.writeUInt32LE(0x4e4f534a, o); o += 4; // 'JSON'
  Buffer.from(jsonBytes).copy(buf, o); o += jsonBytes.length;
  for (let i = 0; i < jsonPad; i++) buf.writeUInt8(0x20, o++); // pad with spaces
  // BIN chunk
  buf.writeUInt32LE(bin.length, o); o += 4;
  buf.writeUInt32LE(0x004e4942, o); o += 4; // 'BIN\0'
  Buffer.from(bin).copy(buf, o);
  return buf;
}

// ── The base pack's placeholder assets ───────────────────────────────────────
// keys are lowercase snake_case and match manifest.json (ART_SPEC §8).
const ASSETS = [
  // Datum radius = 25 and body thickness ≈ 5 (ART_SPEC v0.3, ×5 rescale from the old radius-5 world).
  // Pieces scaled ×5 too so they still read against the 25-radius tile (placeholder sizes only —
  // real footprints vary per piece and are not specced).
  // No Tank here any more. It was a plain box, it read as a box on the board, and the founder had
  // it removed (2026-12-02): "I assume the tank piece is also something we made since it is
  // literally just a block, so just get rid of it." `Tank` is now in the missing-art list on
  // /piece-demo, which is where a piece with no art belongs.
  { path: 'pieces/mine.glb',   geom: box(1.00, 2.50, 1.00), name: 'mine',  baseColor: [0.66, 0.62, 0.58], metallic: 0.0, roughness: 0.85 },
  { path: 'planets/terra.glb', geom: prism(25.0, 5.0, 6),   name: 'terra', baseColor: [0.34, 0.48, 0.40], metallic: 0.0, roughness: 0.9 },
  // ONE placeholder craft, shared by every unit that can leave its planet
  // (unit_types.can_leave_planet). It used to be nine byte-identical copies, one per unit name, on
  // the theory that the artist's piece would drop in under the same name — but nine copies of one
  // blockout made the lineup look like nine finished pieces: "for the flyers, please don't just
  // repeat the same art as we need to actually see we have and dont have" (founder, 2026-12-02).
  // Each unit still has its own manifest entry; they all point here until real art replaces them,
  // which is the same one-line manifest edit either way.
  { path: 'pieces/placeholder_craft.glb', geom: craft(), name: 'placeholder_craft', baseColor: [0.62, 0.68, 0.76], metallic: 0.3, roughness: 0.5 },
];

for (const a of ASSETS) {
  const outPath = join(PACK_DIR, a.path);
  mkdirSync(dirname(outPath), { recursive: true });
  const glb = toGlb(a.geom, a);
  writeFileSync(outPath, glb);
  console.log(`wrote ${a.path}  (${glb.length} bytes)`);
}
