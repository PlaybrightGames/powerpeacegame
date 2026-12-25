/**
 * BridgeSection — draws ONE bridge section on its cell, cut from the one bridge model the artist made.
 *
 * The geometry is `composeSection`'s (`lib/bridgeGeometry.ts`): a ramp cap where the section meets
 * land, level deck straight to the edge where the next section carries on, and a snapped-off end where
 * one was destroyed or is not built yet. Only a handful of shapes exist (three kinds of end, two ends,
 * plus how far a ramp reaches down), so each is built once and shared.
 *
 * It is drawn along its AXIS, not its stored facing: facings 30° and 210° are the same line, and a
 * section's ends are named along the axis (`lib/bridges.ts`), so turning it by its facing would put a
 * ramp at the wrong end half the time.
 */
import { Suspense, useMemo } from 'react';
import { useGLTF } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  type Material,
  type Mesh,
  type MeshStandardMaterial,
  type Object3D,
} from 'three';
import { BRIDGE_ART_CUTS, composeSection, type SectionShape, type TriangleSoup } from '../lib/bridgeGeometry';
import { assetRefForKey, resolveAsset, type PackManifest } from '../lib/assetResolver';
import { facingRotationY } from '../lib/rotation';
import { BRIDGE_TYPE } from '../lib/bridges';
import { AssetErrorBoundary } from './AssetModel';
import type { DeckPlacement } from './bridgeBoard';

/** The art's triangles with its node transforms baked in, and its material. */
interface BridgeArt {
  soup: TriangleSoup;
  material: Material;
}

const artByScene = new WeakMap<Object3D, BridgeArt>();

/** Read the model's first mesh into a triangle soup (world transform baked in). */
function readArt(scene: Object3D): BridgeArt | null {
  const cached = artByScene.get(scene);
  if (cached) return cached;
  scene.updateMatrixWorld(true);
  let found: Mesh | null = null;
  scene.traverse((o) => {
    if (!found && (o as Mesh).isMesh) found = o as Mesh;
  });
  if (!found) return null;
  const mesh = found as Mesh;
  const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
  geo.applyMatrix4(mesh.matrixWorld);
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  const soup: TriangleSoup = { position: [], normal: nor ? [] : null, uv: uv ? [] : null };
  for (let i = 0; i < pos.count; i++) {
    soup.position.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    if (nor) soup.normal!.push(nor.getX(i), nor.getY(i), nor.getZ(i));
    if (uv) soup.uv!.push(uv.getX(i), uv.getY(i));
  }
  geo.dispose();
  const source = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  // Both sides: a cut leaves the deck open where it was cut, and a broken end is looked into.
  const material = source.clone();
  material.side = DoubleSide;
  const art = { soup, material };
  artByScene.set(scene, art);
  return art;
}

/** Built shapes, shared by every section drawn the same way. Small: a few dozen at most. */
const geometryCache = new WeakMap<TriangleSoup, Map<string, BufferGeometry>>();

function shapeKey(shape: SectionShape): string {
  const d = (n: number | undefined) => (n ?? 0).toFixed(1);
  return `${shape.length.toFixed(2)}|${shape.ends.minus}|${shape.ends.plus}|${d(shape.drop?.minus)}|${d(shape.drop?.plus)}`;
}

function sectionGeometry(art: BridgeArt, shape: SectionShape): BufferGeometry {
  let byKey = geometryCache.get(art.soup);
  if (!byKey) {
    byKey = new Map();
    geometryCache.set(art.soup, byKey);
  }
  const key = shapeKey(shape);
  const hit = byKey.get(key);
  if (hit) return hit;
  const soup = composeSection(art.soup, shape);
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(soup.position, 3));
  if (soup.uv) g.setAttribute('uv', new Float32BufferAttribute(soup.uv, 2));
  // Cuts and stretches make the original normals approximate; recompute from the triangles.
  g.computeVertexNormals();
  byKey.set(key, g);
  return g;
}

const tintedByMaterial = new WeakMap<Material, Map<string, Material>>();

/** The art's material in one flat colour — the red of a just-hit piece. */
function tinted(material: Material, color: string): Material {
  let byColor = tintedByMaterial.get(material);
  if (!byColor) {
    byColor = new Map();
    tintedByMaterial.set(material, byColor);
  }
  const hit = byColor.get(color);
  if (hit) return hit;
  const m = material.clone() as MeshStandardMaterial;
  m.map = null;
  if (m.color) m.color = new Color(color);
  m.needsUpdate = true;
  byColor.set(color, m);
  return m;
}

function SectionMesh({
  url,
  deck,
  axisFacing,
  tint,
}: {
  url: string;
  deck: DeckPlacement;
  axisFacing: number;
  tint?: string;
}) {
  const { scene } = useGLTF(url);
  const art = useMemo(() => readArt(scene), [scene]);
  const geometry = useMemo(() => (art ? sectionGeometry(art, deck.shape) : null), [art, deck.shape]);
  if (!art || !geometry) return null;
  const material = tint ? tinted(art.material, tint) : art.material;
  return (
    <group rotation={[0, facingRotationY(axisFacing), 0]}>
      <mesh
        geometry={geometry}
        material={material}
        scale={deck.scale}
        // the ramp feet stand at the deck's base height (the parent group sits at it)
        position={[0, -BRIDGE_ART_CUTS.foot * deck.scale, 0]}
      />
    </group>
  );
}

export interface BridgeSectionProps {
  manifest: PackManifest | null;
  /** Planet-local position of the section's cell centre, at the deck's base height. */
  position: [number, number, number];
  deck: DeckPlacement;
  /** The section's stored facing (one of the six hex directions). */
  facing: number;
  /** Draw it flat in this colour — a just-destroyed section's red flash. */
  tint?: string;
  onPick?: (clicks: number) => void;
  name?: string;
  userData?: Record<string, unknown>;
}

/** One bridge section, or nothing while its art is missing or loading. */
export function BridgeSection({ manifest, position, deck, facing, tint, onPick, name, userData }: BridgeSectionProps) {
  const ref = manifest ? assetRefForKey(manifest, 'facility_types', BRIDGE_TYPE) : null;
  const resolved = manifest && ref ? resolveAsset(manifest, ref, import.meta.env.BASE_URL) : null;
  if (!resolved) return null;
  return (
    <group
      position={position}
      name={name}
      userData={userData}
      onClick={
        onPick &&
        ((e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation(); // the tile must not also answer with the cell under the deck
          onPick(e.nativeEvent.detail || 1);
        })
      }
    >
      <AssetErrorBoundary
        fallback={null}
        onError={(err) => console.error(`[BridgeSection] failed to load ${resolved.url}:`, err)}
      >
        <Suspense fallback={null}>
          <SectionMesh url={resolved.url} deck={deck} axisFacing={facing % 180} tint={tint} />
        </Suspense>
      </AssetErrorBoundary>
    </group>
  );
}
