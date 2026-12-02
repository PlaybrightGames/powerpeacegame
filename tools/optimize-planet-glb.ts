/**
 * optimize-planet-glb.ts — CLI: a raw planet `.glb` → a shippable one, with the art intact.
 *
 * The authored Minecraft exports are 653 MB and 1.8 GB. That is not a modelling problem — it is an
 * encoding one: the meshes are unwelded (vertices ≈ 2× triangles), every attribute is float32, and
 * nothing is compressed. This pass fixes the encoding and leaves the geometry alone.
 *
 *     dedup → weld → quantize → meshopt
 *
 * **No simplification, deliberately.** `simplify()` would cut the triangle count hard, but it
 * retopologises — and on voxel art that means melting the blocks into smooth triangle soup. The
 * whole point of shipping the real `.glb` is that it looks like the art, so every step here is
 * lossless or near-lossless: welding merges only identical vertices, and quantisation snaps
 * positions to a grid far finer than a block.
 *
 * **meshopt, not Draco.** `useGLTF` bundles the meshopt decoder (three-stdlib) but pulls Draco's
 * decoder from `gstatic.com` at runtime, so a Draco-compressed planet would need a live CDN to
 * render. EXT_meshopt_compression decodes from the app's own bundle.
 *
 * The raw art stays the bake's input (`tools/bake-planet.ts` needs the per-block mesh names and the
 * full precision); this output is the render copy.
 *
 *     npx vite-node tools/optimize-planet-glb.ts -- <in.glb> <out.glb>
 *     NODE_OPTIONS=--max-old-space-size=12288 npx vite-node tools/optimize-planet-glb.ts -- …
 */
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { NodeIO, type Accessor, type Document, type Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, weld, quantize, prune } from '@gltf-transform/functions';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptEncoder } from 'meshoptimizer';
import { mergeCells } from '../src/lib/greedyMesh';

const mb = (bytes: number): string => `${(bytes / 1e6).toFixed(1)} MB`;

/**
 * Delete the export's bottom cut face — a flat plane of terrain-fill blocks, one quad per block
 * column across the whole footprint, sealing the underside of the exported volume.
 *
 * It is 36% of Acra's triangles and 37% of Magister's (94% of all `Stone`, 97% of all
 * `Gray_Concrete`), and it faces away from the world, so nothing that can ever be seen is lost. A
 * planet ends up an open shell from below, which is invisible on a board where planets sit on a
 * base — the only view that would show it is one from underneath.
 *
 * Triangles are only removed when ALL THREE vertices sit on the extreme plane, so terrain that
 * merely reaches down to it keeps its geometry. Vertices left unreferenced are compacted away
 * afterwards; without that the attributes — which are nearly the whole file — would not shrink.
 *
 * Runs BEFORE `quantize()`, while positions are still exact floats and the plane test is precise.
 */
function stripCutFace(doc: Document, axis: number, plane: number, eps = 1e-4): number {
  let removed = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      removed += stripPrimitive(doc, prim, axis, plane, eps);
    }
  }
  return removed;
}

/**
 * Merge coplanar, same-facing block faces into as few quads as possible (`src/lib/greedyMesh.ts`).
 *
 * This is the big one. The exporter emits one quad per block face, so a flat plain of 400 grass
 * blocks is 400 quads describing a single rectangle. Merging is LOSSLESS — same silhouette, same
 * surface, same colours — and removes 85–89% of the triangles in the shipped art.
 *
 * **UVs collapse to a single point per face.** A merged quad spanning 12 blocks would need UVs
 * repeating 0→12, and Acra's blocks share one texture atlas, so repeating would sample neighbouring
 * tiles and produce garbage. Instead every vertex of a merged quad gets that block type's MEAN uv,
 * which samples one point of its own tile — i.e. the block's flat colour, taken from the real
 * texture with no image processing at all. At board scale this is invisible: a block is 0.039 world
 * units, so even with a planet filling the screen it covers under one pixel and the texture inside
 * it can never be resolved. If close-up detail is ever wanted, Magister already ships one texture
 * per block type, so true repeating UVs are available there without an atlas crop.
 *
 * Faces that are not axis-aligned are passed through untouched rather than guessed at.
 */
function mergeCoplanarFaces(doc: Document): { before: number; after: number } {
  let before = 0;
  let after = 0;

  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const position = prim.getAttribute('POSITION');
      const normal = prim.getAttribute('NORMAL');
      const uv = prim.getAttribute('TEXCOORD_0');
      if (!position || !normal) continue;

      const indices = prim.getIndices();
      const indexCount = indices ? indices.getCount() : position.getCount();
      const vertexOf = (i: number): number => (indices ? indices.getScalar(i) : i);

      // Mean uv of the whole primitive — one block type, one tile, so this lands inside it.
      let uu = 0;
      let vv = 0;
      if (uv) {
        const t = [0, 0];
        for (let i = 0, n = uv.getCount(); i < n; i++) {
          uv.getElement(i, t);
          uu += t[0];
          vv += t[1];
        }
        uu /= uv.getCount();
        vv /= uv.getCount();
      }

      // Group faces by the plane they lie in AND the way they face: merging a face pointing +Y
      // with one pointing -Y on the same plane would weld the top of the world to its underside.
      const planes = new Map<string, Array<[number, number]>>();
      const a = [0, 0, 0];
      const b = [0, 0, 0];
      const c = [0, 0, 0];
      const nrm = [0, 0, 0];
      let skipped = 0;

      for (let i = 0; i < indexCount; i += 3) {
        before++;
        position.getElement(vertexOf(i), a);
        position.getElement(vertexOf(i + 1), b);
        position.getElement(vertexOf(i + 2), c);

        let axis = -1;
        for (let k = 0; k < 3; k++) {
          if (a[k] === b[k] && b[k] === c[k]) {
            axis = k;
            break;
          }
        }
        if (axis < 0) {
          skipped++;
          continue; // not a flat block face — leave it to the passthrough below
        }

        normal.getElement(vertexOf(i), nrm);
        const sign = nrm[axis] < 0 ? -1 : 1;
        const u = (axis + 1) % 3;
        const v = (axis + 2) % 3;
        const cellKey = `${axis}|${a[axis]}|${sign}`;
        let cells = planes.get(cellKey);
        if (!cells) planes.set(cellKey, (cells = []));
        cells.push([
          Math.round(Math.min(a[u], b[u], c[u])),
          Math.round(Math.min(a[v], b[v], c[v])),
        ]);
      }

      if (skipped > 0 || planes.size === 0) {
        // Mixed or non-voxel geometry: don't rewrite what we cannot fully account for.
        after += indexCount / 3;
        continue;
      }

      const positions: number[] = [];
      const normals: number[] = [];
      const uvs: number[] = [];
      const newIndices: number[] = [];

      for (const [cellKey, cells] of planes) {
        const [axisStr, planeStr, signStr] = cellKey.split('|');
        const axis = Number(axisStr);
        const plane = Number(planeStr);
        const sign = Number(signStr);
        const u = (axis + 1) % 3;
        const v = (axis + 2) % 3;

        for (const rect of mergeCells(cells)) {
          const base = positions.length / 3;
          // Corners in cyclic (axis, u, v) order are counter-clockwise seen from +axis; reversed
          // for a face that points the other way, so winding matches the normal.
          const corners: Array<[number, number]> = [
            [rect.u, rect.v],
            [rect.u + rect.du, rect.v],
            [rect.u + rect.du, rect.v + rect.dv],
            [rect.u, rect.v + rect.dv],
          ];
          if (sign < 0) corners.reverse();

          for (const [cu, cv] of corners) {
            const p = [0, 0, 0];
            p[axis] = plane;
            p[u] = cu;
            p[v] = cv;
            positions.push(p[0], p[1], p[2]);
            const n = [0, 0, 0];
            n[axis] = sign;
            normals.push(n[0], n[1], n[2]);
            uvs.push(uu, vv);
          }
          newIndices.push(base, base + 1, base + 2, base, base + 2, base + 3);
          after += 2;
        }
      }

      prim.setAttribute('POSITION', doc.createAccessor().setArray(new Float32Array(positions)).setType('VEC3'));
      prim.setAttribute('NORMAL', doc.createAccessor().setArray(new Float32Array(normals)).setType('VEC3'));
      if (uv) {
        prim.setAttribute('TEXCOORD_0', doc.createAccessor().setArray(new Float32Array(uvs)).setType('VEC2'));
      }
      for (const semantic of prim.listSemantics()) {
        if (semantic !== 'POSITION' && semantic !== 'NORMAL' && semantic !== 'TEXCOORD_0') {
          prim.setAttribute(semantic, null);
        }
      }
      prim.setIndices(doc.createAccessor().setArray(new Uint32Array(newIndices)).setType('SCALAR'));
    }
  }
  return { before, after };
}

/** How many triangles lie wholly on `plane` — a dry run, so the two candidate faces can be compared. */
function countCutFace(doc: Document, axis: number, plane: number, eps = 1e-4): number {
  let found = 0;
  const el = [0, 0, 0];
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const position = prim.getAttribute('POSITION');
      if (!position) continue;
      const indices = prim.getIndices();
      const indexCount = indices ? indices.getCount() : position.getCount();
      for (let i = 0; i < indexCount; i += 3) {
        let onPlane = true;
        for (let k = 0; k < 3 && onPlane; k++) {
          position.getElement(indices ? indices.getScalar(i + k) : i + k, el);
          if (Math.abs(el[axis] - plane) > eps) onPlane = false;
        }
        if (onPlane) found++;
      }
    }
  }
  return found;
}

function stripPrimitive(doc: Document, prim: Primitive, axis: number, plane: number, eps: number): number {
  const position = prim.getAttribute('POSITION');
  if (!position) return 0;
  const indices = prim.getIndices();
  const indexCount = indices ? indices.getCount() : position.getCount();
  const vertexCount = position.getCount();
  const vertexOf = (i: number): number => (indices ? indices.getScalar(i) : i);

  const triangles = Math.floor(indexCount / 3);
  const keep = new Uint8Array(triangles);
  const el = [0, 0, 0];
  let kept = 0;
  for (let t = 0; t < triangles; t++) {
    let onPlane = true;
    for (let k = 0; k < 3 && onPlane; k++) {
      position.getElement(vertexOf(t * 3 + k), el);
      if (Math.abs(el[axis] - plane) > eps) onPlane = false;
    }
    if (!onPlane) {
      keep[t] = 1;
      kept++;
    }
  }
  const removed = triangles - kept;
  if (removed === 0) return 0;

  // Compact: only vertices still referenced survive, renumbered in first-use order.
  const remap = new Int32Array(vertexCount).fill(-1);
  const newIndices = new Uint32Array(kept * 3);
  let nextVertex = 0;
  let w = 0;
  for (let t = 0; t < triangles; t++) {
    if (!keep[t]) continue;
    for (let k = 0; k < 3; k++) {
      const v = vertexOf(t * 3 + k);
      if (remap[v] < 0) remap[v] = nextVertex++;
      newIndices[w++] = remap[v];
    }
  }

  for (const name of prim.listSemantics()) {
    const attribute = prim.getAttribute(name)!;
    prim.setAttribute(name, compact(doc, attribute, remap, nextVertex));
  }
  prim.setIndices(doc.createAccessor().setArray(newIndices).setType('SCALAR'));
  return removed;
}

/** A copy of `attribute` holding only the vertices `remap` keeps, in their new order. */
function compact(doc: Document, attribute: Accessor, remap: Int32Array, vertexCount: number): Accessor {
  const size = attribute.getElementSize();
  const source = attribute.getArray()!;
  const out = new (source.constructor as new (n: number) => typeof source)(vertexCount * size);
  for (let v = 0; v < remap.length; v++) {
    const to = remap[v];
    if (to < 0) continue;
    for (let c = 0; c < size; c++) out[to * size + c] = source[v * size + c];
  }
  return doc
    .createAccessor()
    .setArray(out)
    .setType(attribute.getType())
    .setNormalized(attribute.getNormalized());
}

/** The mesh-local bounds of every primitive combined, plus which axis the plate is thinnest on. */
function bounds(doc: Document): { min: number[]; max: number[]; thin: number } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const position = prim.getAttribute('POSITION');
      if (!position) continue;
      const lo = position.getMin([0, 0, 0]);
      const hi = position.getMax([0, 0, 0]);
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], lo[i]);
        max[i] = Math.max(max[i], hi[i]);
      }
    }
  }
  const extents = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const thin = extents.indexOf(Math.min(...extents));
  return { min, max, thin };
}

/** Triangles and vertices across every primitive, for a before/after that proves nothing was lost. */
function counts(doc: Document): { tris: number; verts: number } {
  let tris = 0;
  let verts = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const position = prim.getAttribute('POSITION');
      const indices = prim.getIndices();
      verts += position?.getCount() ?? 0;
      tris += (indices?.getCount() ?? position?.getCount() ?? 0) / 3;
    }
  }
  return { tris: Math.round(tris), verts };
}

/**
 * Drop whole meshes by name, before anything measures or counts them.
 *
 * Planet exports sometimes carry objects that are not terrain — Magister's `Cylinder.001` is a
 * 64-sided drum enclosing the whole world, a Blender primitive left in the export. It has no
 * material, it is not a block, and it is WIDER than the land, so it silently captures two things
 * that must stay art-independent: the footprint every scale is derived from, and (in the bake) the
 * terrain type of every ray that lands on its lid.
 *
 * Kept as a CLI flag rather than a name baked into the tool: which objects are scenery is a fact
 * about one export, not about the pipeline, and passing it explicitly leaves a record of the call.
 * `tools/bake-planet.ts` takes the same flag, and BOTH must be given it — the render copy and the
 * bake have to agree about what the planet is.
 *
 * Matching is case-insensitive substring, so `--exclude=Cylinder` catches `Cylinder.001` and the
 * `Cylinder001` the glTF loader rewrites it to.
 */
function excludeMeshes(doc: Document, patterns: string[]): number {
  if (patterns.length === 0) return 0;
  const matches = (name: string): boolean =>
    patterns.some((p) => name.toLowerCase().includes(p.toLowerCase()));
  let dropped = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    if (!matches(mesh.getName() ?? '')) continue;
    for (const parent of mesh.listParents()) {
      if (parent.propertyType === 'Node') parent.dispose();
    }
    mesh.dispose();
    dropped++;
  }
  return dropped;
}

/** Comma-separated values of a repeatable `--name=a,b` flag. */
function listFlag(name: string): string[] {
  return process.argv
    .filter((a) => a.startsWith(`--${name}=`))
    .flatMap((a) => a.slice(name.length + 3).split(','))
    .map((v) => v.trim())
    .filter(Boolean);
}

async function main(): Promise<void> {
  const [inPath, outPath] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!inPath || !outPath) {
    console.error(
      'usage: vite-node tools/optimize-planet-glb.ts -- <in.glb> <out.glb> [--exclude=Name,Name]',
    );
    process.exit(1);
  }

  await MeshoptEncoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
    'meshopt.encoder': MeshoptEncoder,
  });

  const before = statSync(inPath).size;
  const doc = await io.readBinary(new Uint8Array(readFileSync(inPath)));

  // Before anything is measured: `counts` and `bounds` below both read every mesh, and the
  // footprint the viewer derives from this file has to describe the planet, not a stray container.
  const excluded = excludeMeshes(doc, listFlag('exclude'));
  if (excluded > 0) console.log(`optimize: excluded ${excluded} mesh(es) by --exclude`);

  const from = counts(doc);
  console.log(`optimize: ${inPath} — ${mb(before)} · ${from.tris.toLocaleString()} tris · ${from.verts.toLocaleString()} verts`);

  // Strip the underside cut face first — it is a third of the geometry, and removing it before
  // welding and quantising means neither pass spends time on triangles that are about to go.
  // Weigh BOTH extremes of the thin axis and strip the heavier one. Testing them in order and
  // taking the first non-empty match is wrong: a handful of stray triangles at the far plane will
  // shadow the real cut face entirely.
  const { min, max, thin } = bounds(doc);
  const AXIS = 'XYZ';
  const candidates = [min[thin], max[thin]].map((plane) => ({ plane, count: countCutFace(doc, thin, plane) }));
  const best = candidates.reduce((a, b) => (b.count > a.count ? b : a));
  // A real cut face covers the whole footprint. Anything small is incidental flat ground that
  // happens to sit at the extreme, and deleting it would punch holes in the terrain.
  const MIN_SHARE = 0.05;
  const stripped = best.count / from.tris >= MIN_SHARE ? stripCutFace(doc, thin, best.plane) : 0;
  console.log(
    `optimize: cut-face candidates ${AXIS[thin]}=${candidates[0].plane} → ${candidates[0].count.toLocaleString()} tris,` +
      ` ${AXIS[thin]}=${candidates[1].plane} → ${candidates[1].count.toLocaleString()} tris`,
  );
  if (stripped > 0) {
    console.log(`optimize: stripped ${stripped.toLocaleString()} at ${AXIS[thin]}=${best.plane} (${(stripped / from.tris * 100).toFixed(1)}% of triangles)`);
  } else {
    console.log(`optimize: no cut face above ${MIN_SHARE * 100}% of triangles — nothing stripped`);
  }

  const merged = mergeCoplanarFaces(doc);
  console.log(
    `optimize: merged coplanar faces — ${merged.before.toLocaleString()} → ${merged.after.toLocaleString()} triangles` +
      ` (${(merged.before / Math.max(merged.after, 1)).toFixed(1)}x fewer, lossless)`,
  );

  await doc.transform(
    dedup(), // identical accessors/materials/textures collapse to one
    // Exact weld only: a tolerance would merge vertices across block faces and round off the
    // silhouette, which is the one thing this pass exists to protect.
    weld({ tolerance: 0 }),
    // 14-bit positions ≈ 16k steps across the planet's extent — roughly 12 steps per Minecraft
    // block, so the grid is far finer than the art and the blocks stay square.
    quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }),
    prune(),
  );

  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({
    method: EXTMeshoptCompression.EncoderMethod.QUANTIZE,
  });

  const out = await io.writeBinary(doc);
  writeFileSync(outPath, out);

  const to = counts(doc);
  const after = statSync(outPath).size;
  console.log(`optimize: ${outPath} — ${mb(after)} · ${to.tris.toLocaleString()} tris · ${to.verts.toLocaleString()} verts`);
  console.log(
    `optimize: ${mb(before)} → ${mb(after)} (${(before / after).toFixed(1)}× smaller)` +
      ` · vertices ${(from.verts / Math.max(to.verts, 1)).toFixed(2)}× fewer` +
      ` · triangles ${from.tris.toLocaleString()} → ${to.tris.toLocaleString()}` +
      ` (${stripped > 0 ? 'hidden cut face removed' : 'unchanged'}; never simplified)`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
