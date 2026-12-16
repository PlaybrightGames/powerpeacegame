/**
 * bake-planet.ts — CLI: a planet `.glb` → `mapData.json` (the raycast bake).
 *
 * The reusable, tested pipeline lives in `src/lib` (`raycastSampler.ts` + `bake.ts` +
 * `blockDictionary.ts` + `terrainDictionary.ts`). This script is the I/O glue around it:
 *
 *     .glb  ──loadPlanet──►  THREE.Group (upright, board-scaled, datum at Y=0)
 *                                        │
 *                              makeRaycastSampler → bakePlanetMap
 *                                        │
 *                                 mapData.json  ◄── the terrain contract the engine reads
 *                                        │
 *                     heights step (tools/heightsStep.ts) → supabase/migrations/<ts>_planet_heights_<key>.sql
 *
 * The heights step runs at the end of every bake (founder, 2026-12-16: "as soon as new planet art
 * is given, this should be a step in processing it" … "Yes, chain them"), so new art always comes
 * with the cell heights line of sight reads on the server. `npx supabase db push` ships them.
 *
 * Three things it normalises before sampling, because hand-authored art rarely arrives to
 * `ART_SPEC.md` §2 and a bake that silently disagrees with the render is worse than one that fails:
 *
 *   1. **Orientation** — art exported Z-up lies on its side. Stood upright by measuring the loaded
 *      model's world box (`planetOrientation.ts`), the same way `/asset-demo` does, so bake and
 *      render agree. A no-op for correctly exported art, which the current planets are.
 *   2. **Scale** — the mesh is authored in whatever units it likes (the Minecraft worlds are 1296
 *      and 2112 across); it is scaled so its footprint equals the planet's declared
 *      `datum_diameter` from the pack manifest. Size is pack data, never mesh data.
 *   3. **Datum** — §2 puts sea level at Y=0. Taken from the top of the `Stationary_Water` mesh when
 *      the art has one, otherwise the lowest point of the mesh. Heights are relative to that.
 *
 * Terrain type comes from the block name the ray lands on (these worlds are one mesh per block
 * type), falling back to the COLOR_0 vertex-colour layer for art painted that way. Blocks the
 * dictionary doesn't cover are reported at the end rather than silently absorbed.
 *
 * Run (needs a TS runner — vitest ships vite-node). Big art needs a big heap:
 *     npx vite-node tools/bake-planet.ts -- <planet.glb> <planetId> <out.json> [--diameter=N] [--resolution=N] [--exclude=Name]
 *     NODE_OPTIONS=--max-old-space-size=12288 npx vite-node tools/bake-planet.ts -- …
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three-stdlib';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { makeRaycastSampler } from '../src/lib/raycastSampler';
import { bakePlanetField } from '../src/lib/bake';
import { fieldPlanet } from '../src/lib/planetField';
import { uprightRotationX } from '../src/lib/planetOrientation';
import { normalizeBlockName } from '../src/lib/blockDictionary';
import { planetLayout, PLANET_LAYER_SIZE, PLANET_WORLD_RADIUS } from '../src/lib/planetPresets';
import { isInMapsDir, MAPS_DIR, runHeightsStep } from './heightsStep';

// Accelerate raycasts with a BVH. three.js tests every triangle in a mesh whose bounding box the
// ray crosses, and these planets are 9–24M triangles spread over meshes that each span the whole
// world — so every ray was testing nearly the whole planet. Installing the BVH is a prototype
// patch, which is why it lives in this tool and not in `src/lib`: the app never pays for it.
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

/** Mesh whose top surface defines sea level, when the art has one. */
const SEA_LEVEL_MESH = 'Stationary_Water';

/**
 * Raster resolution by default. `BiomePlanet` drapes ~21k vertices (112 rings × 190 sectors), so
 * 192² ≈ 37k samples keeps the field finer than the mesh that reads it without the ray count
 * running away — every extra step costs `resolution²` raycasts.
 */
const DEFAULT_FIELD_RESOLUTION = 192;

/** The planet's declared footprint diameter, from the pack manifest. `null` when not declared. */
function manifestDiameter(planetId: string): number | null {
  try {
    const path = join(process.cwd(), 'public', 'packs', 'base', 'manifest.json');
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as {
      planets?: Array<{ key?: string; datum_diameter?: number }>;
    };
    const entry = (manifest.planets ?? []).find((p) => p.key === planetId);
    const d = Number(entry?.datum_diameter);
    return Number.isFinite(d) && d > 0 ? d : null;
  } catch {
    return null;
  }
}

/**
 * Load a planet `.glb` and stand it up: upright, scaled to `diameter`, datum at Y=0.
 *
 * Every mesh is kept — the Minecraft exports carry one per block type, and the block name is the
 * terrain label — and the transform is applied to a wrapping group rather than baked into the
 * geometry, so nothing is cloned. That matters: these files reach 47M vertices.
 */
async function loadPlanet(
  glbPath: string,
  diameter: number,
  exclude: string[] = [],
): Promise<{ root: THREE.Object3D; top: number; base: number; meshes: number }> {
  const buf = readFileSync(glbPath);
  const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

  // Skip texture decoding entirely. The bake reads geometry, object names and COLOR_0 — never a
  // pixel — and Node has no `createImageBitmap`, so letting the loader touch the embedded PNGs
  // just throws. Art with no textures (our generated planets) is unaffected either way.
  const loader = new GLTFLoader();
  loader.register(() => ({
    name: 'PNP_skip_textures',
    loadTexture: () => Promise.resolve(new THREE.Texture()),
  }));
  const gltf = await loader.parseAsync(arrayBuffer as ArrayBuffer, '');

  // Drop non-terrain objects FIRST — before the footprint is measured and before any ray is cast.
  // Magister's `Cylinder.001` is a 64-sided drum enclosing the whole world (a Blender primitive
  // left in the export): it is wider than the land, so it captured the footprint and shrank the
  // real terrain to 69% of the declared diameter, and its lid caught 40% of the rays and typed 138
  // of 271 tiles as `snow`. Which objects are scenery is a fact about one export, so it comes in
  // on the CLI (`--exclude=Cylinder`) rather than being hardcoded here — and the same flag must be
  // passed to `tools/optimize-planet-glb.ts`, or the shipped art and this bake disagree about
  // where the planet's edge is. Matching is case-insensitive substring, which also covers the
  // `Cylinder001` the loader rewrites `Cylinder.001` to.
  if (exclude.length > 0) {
    const drop: THREE.Object3D[] = [];
    gltf.scene.traverse((o) => {
      if (o.name && exclude.some((p) => o.name.toLowerCase().includes(p.toLowerCase()))) drop.push(o);
    });
    for (const o of drop) o.removeFromParent();
    console.log(`bake-planet: excluded ${drop.length} object(s) — ${drop.map((o) => o.name).join(', ')}`);
  }

  let meshes = 0;
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshes++;
    mesh.geometry.computeBoundsTree();
    // Force double-sided: the bake reads geometry only, and a downward ray must hit the ground
    // whichever way the triangles happen to wind. Single-sided art silently bakes to zero tiles.
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (m) (m as THREE.Material).side = THREE.DoubleSide;
    }
  });
  if (meshes === 0) throw new Error(`bake-planet: no mesh found in ${glbPath}`);

  const root = new THREE.Group();
  root.add(gltf.scene);
  root.updateMatrixWorld(true);

  // 1. Upright — measure the model, then rotate the thin axis to vertical.
  const raw = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
  root.rotation.x = uprightRotationX(raw);
  root.updateMatrixWorld(true);

  // 2. Board scale — footprint becomes the declared diameter.
  const upright = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
  const footprint = Math.max(upright.x, upright.z);
  if (!Number.isFinite(footprint) || footprint <= 0) {
    throw new Error(`bake-planet: ${glbPath} has no measurable footprint`);
  }
  root.scale.setScalar(diameter / footprint);
  root.updateMatrixWorld(true);

  // 3. Datum at Y=0 — sea level if the art declares one, else the mesh's lowest point.
  // Match the NORMALISED name: the loader rewrites duplicates, so Magister's water arrives as
  // `Stationary_Water_1` and an exact match silently falls back to the lowest point instead.
  let sea: THREE.Object3D | null = null;
  root.traverse((o) => {
    if (!sea && o.name && normalizeBlockName(o.name) === SEA_LEVEL_MESH) sea = o;
  });
  const box = new THREE.Box3().setFromObject(root);
  const datum = sea ? new THREE.Box3().setFromObject(sea).max.y : box.min.y;
  root.position.y = -datum;
  root.updateMatrixWorld(true);

  console.log(
    `bake-planet: ${meshes} meshes (BVH built) · footprint ${footprint.toFixed(1)}u → ⌀${diameter}` +
      ` · datum from ${sea ? SEA_LEVEL_MESH : 'lowest point'}`,
  );
  // `base` is the model's lowest GEOMETRY relative to the datum — which is not the lowest point a
  // ray can reach. The renderer seats the art by that geometry, so the bake has to report it or
  // the two disagree about where the ground is. See `PlanetFieldData.baseOffset`.
  return { root, top: box.max.y - datum, base: box.min.y - datum, meshes };
}

function numericFlag(name: string, fallback: number): number {
  const raw = process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

async function main(): Promise<void> {
  const [glbPath, planetId, outPath] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!glbPath || !planetId || !outPath) {
    console.error(
      'usage: vite-node tools/bake-planet.ts -- <planet.glb> <planetId> <out.json>' +
        ' [--diameter=N] [--resolution=N] [--exclude=Name,Name]',
    );
    process.exit(1);
  }

  const diameter = numericFlag('diameter', manifestDiameter(planetId) ?? PLANET_WORLD_RADIUS * 2);
  const resolution = Math.round(numericFlag('resolution', DEFAULT_FIELD_RESOLUTION));
  const layout = planetLayout();
  const worldRadius = diameter / 2;

  const exclude = process.argv
    .filter((a) => a.startsWith('--exclude='))
    .flatMap((a) => a.slice('--exclude='.length).split(','))
    .map((v) => v.trim())
    .filter(Boolean);

  const { root, top, base } = await loadPlanet(glbPath, diameter, exclude);
  // NOTE: no `firstHitOnly` here. Reading the seabed needs every hit along the ray, not just the
  // topmost one, so the BVH accelerates the traversal but still collects and sorts the full list.
  const sampler = makeRaycastSampler(root, {
    castHeight: top + 10,
    skipForHeight: (name) => normalizeBlockName(name) === SEA_LEVEL_MESH,
  });

  const unknown = new Map<string, number>();
  console.log(`bake-planet: ${resolution}² raster (${(resolution * resolution).toLocaleString()} rays)…`);
  const field = bakePlanetField(
    {
      planetId,
      resolution,
      worldRadius,
      onUnknownBlock: (name) => unknown.set(name, (unknown.get(name) ?? 0) + 1),
    },
    sampler,
  );

  // The hex map is DERIVED from the field rather than raycast separately, so the picture the board
  // draws and the cells the rules read can never disagree — the same guarantee `generatePlanet`
  // gives by feeding both from one generator.
  const planet = fieldPlanet(field, { worldRadius, cellSize: layout.size });
  const map = planet.toMapData(planetId, PLANET_LAYER_SIZE);

  // How far the field's zero (the lowest RAY HIT, which `bakePlanetField` shifts heights to) sits
  // above the model's lowest geometry, normalised by the radius exactly like `heights`. The board
  // lowers the art by this much so pieces stand ON the ground rather than inside it.
  const fieldZero = -field.seaLevel * worldRadius;
  const baseOffset = Math.round(((fieldZero - base) / worldRadius) * 1e4) / 1e4;

  const fieldPath = outPath.replace(/\.json$/, '') + '.field.json';
  writeFileSync(fieldPath, JSON.stringify({ ...field, baseOffset }));
  writeFileSync(outPath, JSON.stringify({ planetId: map.planetId, tiles: map.tiles }, null, 2));
  console.log(`bake-planet: wrote ${resolution}² field → ${fieldPath}`);
  console.log(`bake-planet: wrote ${map.tiles.length} tiles → ${outPath}`);

  const hist: Record<string, number> = {};
  for (const t of map.tiles) hist[t.type] = (hist[t.type] ?? 0) + 1;
  const layers = map.tiles.map((t) => t.layer);
  console.log('  types:', hist);
  console.log(`  relief: 0 … ${Math.max(...field.heights).toFixed(3)} of radius · sea ${field.seaLevel.toFixed(3)}`);
  console.log(`  art base offset: ${baseOffset} of radius (${(baseOffset * worldRadius).toFixed(3)} units at ⌀${diameter})`);
  if (layers.length > 0) {
    console.log(`  layers: ${Math.min(...layers)} … ${Math.max(...layers)}`);
  }
  if (unknown.size > 0) {
    console.warn(
      `  ⚠ ${unknown.size} block(s) not in the dictionary (typed by colour instead):`,
      Object.fromEntries(unknown),
    );
  }

  // The heights step (chained, not a second command). It reads the board's maps folder, so a field
  // written anywhere else cannot get heights until it is moved there.
  if (!isInMapsDir(fieldPath)) {
    console.warn(
      `heights: ⚠ ${fieldPath} is not in ${MAPS_DIR}, so the board will not use it and no heights were made ` +
        'for it. Move it there (and add its key to BAKED_SLOTS), then run npx vite-node tools/bake-heights.ts.',
    );
  }
  runHeightsStep();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
