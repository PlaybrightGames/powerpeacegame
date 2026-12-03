/**
 * optimize-piece-glb.ts — CLI: shrink a piece `.glb` without changing what it looks like.
 *
 *     npx vite-node tools/optimize-piece-glb.ts -- <in.glb> <out.glb> [--weld] [--dry]
 *
 * **Why this is not `optimize-planet-glb.ts`.** That tool is for planets and two of its steps would
 * destroy a piece:
 *
 *   • `stripCutFace` deletes every triangle lying on the model's THINNEST axis. On a wide flat
 *     planet that plane is the hidden underside; on an upright building it is a WALL.
 *   • `mergeCoplanarFaces` greedy-meshes voxel art. A piece is not voxels.
 *
 * So this is a separate tool rather than a flag, and it only does things that cannot change a
 * rendered pixel.
 *
 * **What it does.** `dedup()` — and that is the whole job by default. glTF already separates mesh
 * data from the nodes that place it, so one mesh can be drawn many times with different transforms;
 * an exporter that was handed independent copies writes the geometry out once per copy instead.
 * That is not a modelling mistake, it is a Blender `Shift+D` (duplicate) where `Alt+D` (linked
 * duplicate) was meant, and the fix is pure bookkeeping: identical accessors are merged, meshes
 * built from the same accessors are merged, and the nodes are repointed at the survivor. Every node
 * keeps its own position, rotation and scale, so the scene draws exactly the same triangles in
 * exactly the same places — the file simply stops storing the same vertices eight times.
 *
 * Measured on `oil_refinery.glb` (2026-12-03): 70 primitives, 17 distinct shapes, 663,148 triangles
 * drawn of which 174,104 unique — about 30 MB of a 50 MB file was duplicate geometry.
 *
 * **`--weld` is opt-in** because it is lossless in a different, weaker sense: it merges vertices
 * that are identical in every attribute, which changes vertex ORDER and count while leaving the
 * surface alone. Safe, but it rewrites more of the file than `dedup` does, so it is a deliberate
 * choice rather than a default.
 *
 * Deliberately NOT here: `simplify()` (retopologises — that is real detail loss and belongs to the
 * artist, who can make the judgement), `quantize()` and meshopt compression (they need the matching
 * decoder wired into `AssetModel`'s loader, which is a separate change to make on purpose).
 *
 * The tool refuses to write a file whose drawn triangle count or bounding box moved, so "nothing
 * was lost" is enforced rather than asserted.
 */
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, weld } from '@gltf-transform/functions';

const mb = (bytes: number): string => `${(bytes / 1e6).toFixed(2)} MB`;

/** Triangles DRAWN (per node, so instanced geometry counts once per use) and bytes of mesh data. */
function drawn(doc: Document): { tris: number; prims: number; nodes: number } {
  let tris = 0;
  let prims = 0;
  let nodes = 0;
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    nodes++;
    for (const prim of mesh.listPrimitives()) {
      prims++;
      const indices = prim.getIndices();
      const position = prim.getAttribute('POSITION');
      tris += (indices?.getCount() ?? position?.getCount() ?? 0) / 3;
    }
  }
  return { tris: Math.round(tris), prims, nodes };
}

/** Geometry actually STORED — what the duplication was inflating. */
function stored(doc: Document): { tris: number; verts: number; meshes: number } {
  let tris = 0;
  let verts = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const indices = prim.getIndices();
      const position = prim.getAttribute('POSITION');
      verts += position?.getCount() ?? 0;
      tris += (indices?.getCount() ?? position?.getCount() ?? 0) / 3;
    }
  }
  return { tris: Math.round(tris), verts, meshes: doc.getRoot().listMeshes().length };
}

/**
 * The model's extent in its own units.
 *
 * This is the safety check: the board sizes every piece from its authored footprint
 * (`PIECE_WORLD_SCALE`), so a bounding box that moves by even a little would redraw the piece at a
 * different size. Measured per NODE, with the node's own transform applied, because merging meshes
 * moves geometry between nodes and only the placed result is the thing that must not change.
 */
function extent(doc: Document): number[] {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const position = prim.getAttribute('POSITION');
      if (!position) continue;
      const v = [0, 0, 0];
      for (let i = 0; i < position.getCount(); i++) {
        position.getElement(i, v);
        // Column-major 4x4, as glTF stores it.
        const x = m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12];
        const y = m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13];
        const z = m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14];
        const p = [x, y, z];
        for (let a = 0; a < 3; a++) {
          min[a] = Math.min(min[a], p[a]);
          max[a] = Math.max(max[a], p[a]);
        }
      }
    }
  }
  return [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
}

const near = (a: number[], b: number[], eps = 1e-4): boolean =>
  a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= eps * Math.max(1, Math.abs(v)));

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const [inPath, outPath] = args.filter((a) => !a.startsWith('--'));
  if (!inPath || !outPath) {
    console.error(
      'usage: npx vite-node tools/optimize-piece-glb.ts -- <in.glb> <out.glb> [--weld] [--dry]',
    );
    process.exit(1);
  }
  const doWeld = args.includes('--weld');
  const dry = args.includes('--dry');

  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const before = statSync(inPath).size;
  const doc = await io.readBinary(new Uint8Array(readFileSync(inPath)));

  const d0 = drawn(doc);
  const s0 = stored(doc);
  const e0 = extent(doc);
  console.log(`piece: ${inPath} — ${mb(before)}`);
  console.log(
    `  drawn : ${d0.tris.toLocaleString()} tris · ${d0.prims} primitives across ${d0.nodes} nodes`,
  );
  console.log(
    `  stored: ${s0.tris.toLocaleString()} tris · ${s0.verts.toLocaleString()} verts · ${s0.meshes} meshes`,
  );

  await doc.transform(dedup());
  if (doWeld) await doc.transform(weld());

  const d1 = drawn(doc);
  const s1 = stored(doc);
  const e1 = extent(doc);

  // Enforced, not asserted: if the picture changed, this is not the tool that should have run.
  if (d1.tris !== d0.tris) {
    console.error(`REFUSED: drawn triangles changed ${d0.tris} -> ${d1.tris}`);
    process.exit(2);
  }
  if (d1.nodes !== d0.nodes) {
    console.error(`REFUSED: nodes drawing geometry changed ${d0.nodes} -> ${d1.nodes}`);
    process.exit(2);
  }
  if (!near(e0, e1)) {
    console.error(`REFUSED: bounding box changed ${e0.map((n) => n.toFixed(4))} -> ${e1.map((n) => n.toFixed(4))}`);
    process.exit(2);
  }

  const out = Buffer.from(await io.writeBinary(doc));
  console.log(
    `  stored now: ${s1.tris.toLocaleString()} tris · ${s1.verts.toLocaleString()} verts · ${s1.meshes} meshes`,
  );
  console.log(
    `  drawn still: ${d1.tris.toLocaleString()} tris across ${d1.nodes} nodes · extent ${e1
      .map((n) => n.toFixed(2))
      .join(' x ')} (unchanged)`,
  );
  console.log(
    `  ${mb(before)} -> ${mb(out.length)}  (${(before / out.length).toFixed(2)}x smaller, −${(
      (1 - out.length / before) *
      100
    ).toFixed(1)}%)`,
  );

  if (dry) {
    console.log('  --dry: nothing written');
    return;
  }
  writeFileSync(outPath, out);
  console.log(`  wrote ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
