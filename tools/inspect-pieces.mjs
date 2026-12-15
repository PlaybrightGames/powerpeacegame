// Measure the shipped piece art: size, weight, materials, and whether it carries the team-colour
// marker. Prints what `public/packs/base/manifest.json` should say, so the manifest's `team_color`,
// `added` and `source` claims stay checkable instead of remembered.
//
//   node tools/inspect-pieces.mjs                      # every piece in the base pack
//   node tools/inspect-pieces.mjs path/to/new.glb ...  # files not in the pack yet
//
// The marker is sRGB #CCCCCC (`src/board/teamColor.ts`). It can live in two places and this checks
// both: a material's `baseColorFactor`, which glTF stores in LINEAR space (so #CCCCCC is 0.6038,
// NOT 0.8 — Blender's default grey is 0.8 linear and reads as "204" in a 0-255 box, which is a
// different colour), or the pixels of a baked sRGB texture, which is where the City carries it.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { inflateSync } from 'node:zlib';

const PACK_PIECES = 'public/packs/base/pieces';

/** sRGB 0xCC in linear space — what a glTF baseColorFactor would hold for the marker. */
const MARKER_LINEAR = 0.603827;
const LINEAR_TOLERANCE = 0.02;
/** The marker's byte value in an sRGB texture, and how far off still counts (filtering, quantising). */
const MARKER_BYTE = 0xcc;
const BYTE_TOLERANCE = 4;

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function glb(path) {
  const buf = readFileSync(path);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`${path}: not a .glb`);
  const jsonLength = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLength).toString('utf8'));
  const binStart = 12 + 8 + jsonLength;
  const bin =
    binStart + 8 <= buf.length
      ? buf.subarray(binStart + 8, binStart + 8 + buf.readUInt32LE(binStart))
      : Buffer.alloc(0);
  return { json, bin };
}

const localMatrix = (node) => {
  if (Array.isArray(node.matrix)) return node.matrix;
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
};

const multiply = (a, b) => {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c += 1)
    for (let r = 0; r < 4; r += 1)
      for (let k = 0; k < 4; k += 1) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
};
const transform = (m, p) => [0, 1, 2].map((i) => m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i]);

/** Authored bounding box and triangle count, every node transform applied. */
function measure({ json: g }) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  let triangles = 0;
  const walk = (index, parent) => {
    const node = g.nodes[index];
    const world = multiply(parent, localMatrix(node));
    if (typeof node.mesh === 'number') {
      for (const prim of g.meshes[node.mesh].primitives) {
        const count = prim.indices !== undefined
          ? g.accessors[prim.indices].count
          : g.accessors[prim.attributes.POSITION].count;
        triangles += count / 3;
        const acc = g.accessors[prim.attributes.POSITION];
        if (!acc?.min) continue;
        for (const x of [acc.min[0], acc.max[0]])
          for (const y of [acc.min[1], acc.max[1]])
            for (const z of [acc.min[2], acc.max[2]]) {
              const p = transform(world, [x, y, z]);
              for (let k = 0; k < 3; k += 1) {
                lo[k] = Math.min(lo[k], p[k]);
                hi[k] = Math.max(hi[k], p[k]);
              }
            }
      }
    }
    for (const child of node.children ?? []) walk(child, world);
  };
  for (const root of g.scenes[g.scene ?? 0].nodes) walk(root, IDENTITY);
  const size = Number.isFinite(hi[0]) ? hi.map((h, k) => h - lo[k]) : [0, 0, 0];
  return { size, triangles: Math.round(triangles) };
}

/** Decode an 8-bit RGB/RGBA PNG to raw bytes. Enough for the baked albedo maps the pack ships. */
function decodePng(buf) {
  let off = 8;
  let width = 0, height = 0, depth = 0, colorType = 0;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      depth = data[8]; colorType = data[9];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (depth !== 8 || (colorType !== 2 && colorType !== 6)) return null;
  const channels = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const img = Buffer.alloc(height * stride);
  let pos = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[pos]; pos += 1;
    const line = raw.subarray(pos, pos + stride); pos += stride;
    const cur = img.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? img.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels && y > 0 ? prev[x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 255;
    }
  }
  return { width, height, channels, img };
}

/** Does this file carry the team-colour marker, and roughly how much of it? */
export function markerCoverage({ json: g, bin }) {
  let fromMaterial = false;
  for (const material of g.materials ?? []) {
    const factor = material.pbrMetallicRoughness?.baseColorFactor;
    if (factor && factor.slice(0, 3).every((v) => Math.abs(v - MARKER_LINEAR) < LINEAR_TOLERANCE)) {
      fromMaterial = true;
    }
  }
  let texels = 0;
  let total = 0;
  for (const image of g.images ?? []) {
    if (image.bufferView === undefined) continue;
    const view = g.bufferViews[image.bufferView];
    const start = view.byteOffset ?? 0;
    const decoded = decodePng(bin.subarray(start, start + view.byteLength));
    if (!decoded) continue;
    const { width, height, channels, img } = decoded;
    total += width * height;
    for (let i = 0; i < img.length; i += channels) {
      if (
        Math.abs(img[i] - MARKER_BYTE) <= BYTE_TOLERANCE &&
        Math.abs(img[i + 1] - MARKER_BYTE) <= BYTE_TOLERANCE &&
        Math.abs(img[i + 2] - MARKER_BYTE) <= BYTE_TOLERANCE
      ) texels += 1;
    }
  }
  return {
    hasMarker: fromMaterial || texels > 0,
    fromMaterial,
    texels,
    texelShare: total > 0 ? texels / total : 0,
  };
}

/** The mines' resource marker (`src/board/teamColor.ts` RESOURCE_MARKER_HEX), as sRGB bytes. */
const RESOURCE_MARKER_BYTES = [0xff, 0x0d, 0x00];

/**
 * The share of a file's texels painted the resource marker #FF0D00 (±4 per byte). Mines carry it;
 * the board swaps it for the colour of the resource each mine type digs.
 */
export function redMarkerShare(path) {
  const { json: g, bin } = glb(path);
  let texels = 0;
  let total = 0;
  for (const image of g.images ?? []) {
    if (image.bufferView === undefined) continue;
    const view = g.bufferViews[image.bufferView];
    const start = view.byteOffset ?? 0;
    const decoded = decodePng(bin.subarray(start, start + view.byteLength));
    if (!decoded) continue;
    const { width, height, channels, img } = decoded;
    total += width * height;
    for (let i = 0; i < img.length; i += channels) {
      if (RESOURCE_MARKER_BYTES.every((b, k) => Math.abs(img[i + k] - b) <= BYTE_TOLERANCE)) texels += 1;
    }
  }
  return total > 0 ? texels / total : 0;
}

/** Everything worth knowing about one file. */
export function inspect(path) {
  const parsed = glb(path);
  const { size, triangles } = measure(parsed);
  const marker = markerCoverage(parsed);
  const g = parsed.json;
  return {
    file: basename(path),
    kb: Math.round(statSync(path).size / 1024),
    size,
    triangles,
    materials: (g.materials ?? []).length,
    images: (g.images ?? []).length,
    ...marker,
  };
}

if (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]))) {
  const files = process.argv.length > 2
    ? process.argv.slice(2)
    : readdirSync(PACK_PIECES).filter((f) => f.endsWith('.glb')).sort().map((f) => join(PACK_PIECES, f));
  console.log(
    'file'.padEnd(26) + 'KB'.padStart(7) + 'tris'.padStart(9) + '  authored W×H×D'.padEnd(26) +
    'mat'.padStart(4) + 'tex'.padStart(4) + '  team_color',
  );
  for (const f of files) {
    const r = inspect(f);
    const dims = r.size.map((v) => v.toFixed(1)).join(' × ');
    const team = r.hasMarker
      ? `true   (${r.fromMaterial ? 'material' : `${(r.texelShare * 100).toFixed(2)}% of texels`})`
      : 'false';
    console.log(
      r.file.padEnd(26) + String(r.kb).padStart(7) + String(r.triangles).padStart(9) +
      `  ${dims}`.padEnd(26) + String(r.materials).padStart(4) + String(r.images).padStart(4) +
      `  ${team}`,
    );
  }
}
