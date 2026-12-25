import {
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  Component,
  type ReactNode,
} from 'react';
import { useGLTF, Clone } from '@react-three/drei';
import type { ThreeElements } from '@react-three/fiber';
import { DoubleSide, Group, type Mesh, type Object3D } from 'three';
import { applyTint } from './applyTint';
import { applyTeamColor } from './teamColor';
import { indexMeshesForClicks } from './clickIndex';

/**
 * Transform/props accepted by a `<group>` — R3F v9 exposes these via
 * `ThreeElements`. `ref` is omitted so these props can be spread onto drei's
 * `<Clone>` (which types its own ref) without a ref-type clash.
 */
type GroupProps = Omit<ThreeElements['group'], 'ref'>;
import {
  resolveAsset,
  parseManifest,
  assetRefToUrl,
  type PackManifest,
} from '../lib/assetResolver';

/**
 * The generic glTF-by-`asset_ref` renderer (see `ART_SPEC.md` §6 & §8).
 *
 * Give `<AssetModel>` an `asset_ref` string (`"pieces/tank"`, `"planets/terra"`)
 * and the active pack manifest; it resolves the `.glb`, loads it with drei's
 * `useGLTF`, and drops the model into the scene at whatever transform you pass
 * through (`position` / `rotation` / `scale`). It knows nothing about specific
 * files, so swapping in real art = dropping new `.glb`s in the pack — no code
 * change here.
 *
 * Generic on purpose (ART_SPEC §0): this component only turns *appearance data*
 * into a mesh. It bakes in **no** placement, terrain, tint, or game rules — the
 * caller positions it; the engine (elsewhere) tints and animates it.
 *
 * Missing/broken asset → a magenta wire-box **fallback** renders in its place, so
 * a bad `asset_ref` is loud-but-non-fatal rather than a blank scene or a crash.
 */

// ── Pack manifest loading ────────────────────────────────────────────────────
// The manifest ships *with* the pack (public/packs/<id>/manifest.json) and is
// fetched at runtime — that's what makes packs swappable without a rebuild. A
// tiny module-level cache means every <AssetModel> in a scene shares one fetch.

const manifestCache = new Map<string, Promise<PackManifest>>();

function readManifest(packId: string, url: string) {
  return (res: Response): Promise<PackManifest> => {
    if (!res.ok) throw new Error(`pack "${packId}": manifest ${res.status} at ${url}`);
    return res.json().then(parseManifest);
  };
}

function fetchManifest(packId: string, baseUrl: string): Promise<PackManifest> {
  const url = `${baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`}packs/${packId}/manifest.json`;

  // In DEV the manifest is a file the ART WORKFLOW EDITS: adding a piece means adding an entry
  // and expecting the scene to show it. The cache below is module state, and Vite's HMR swaps
  // components WITHOUT tearing the module down — so a manifest read before the edit keeps being
  // handed out for the rest of the page's life, and every newly-declared piece silently draws its
  // placeholder instead. That cost a real debugging session: the board drew primitive markers for
  // four factories that were correctly declared on disk. Re-reading per mount in dev is one small
  // JSON request and makes "drop a `.glb` in and the scene shows it" actually true.
  if (import.meta.env.DEV) {
    return fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' }).then(readManifest(packId, url));
  }

  let pending = manifestCache.get(url);
  if (!pending) {
    pending = fetch(url).then(readManifest(packId, url));
    // Don't cache a rejected fetch, so a transient failure can be retried.
    pending.catch(() => manifestCache.delete(url));
    manifestCache.set(url, pending);
  }
  return pending;
}

/**
 * Load the active pack's manifest. Returns `null` while loading and on failure
 * (failure is logged) — callers treat "no manifest yet" the same as "asset not
 * found" and show the fallback, so the scene never hangs on the network.
 */
export function usePackManifest(
  packId: string,
  baseUrl: string = import.meta.env.BASE_URL,
): PackManifest | null {
  const [manifest, setManifest] = useState<PackManifest | null>(null);
  useEffect(() => {
    let alive = true;
    fetchManifest(packId, baseUrl)
      .then((m) => alive && setManifest(m))
      .catch((err) => console.error('[AssetModel] pack manifest failed to load:', err));
    return () => {
      alive = false;
    };
  }, [packId, baseUrl]);
  return manifest;
}

// ── Fallback placeholder ─────────────────────────────────────────────────────

/** Loud-but-harmless stand-in for a missing/broken/loading asset. */
export function FallbackPlaceholder({
  color = '#ff00d0',
  ...props
}: GroupProps & { color?: string }) {
  return (
    <group {...props}>
      <mesh>
        <boxGeometry args={[0.4, 0.4, 0.4]} />
        <meshStandardMaterial color={color} wireframe />
      </mesh>
    </group>
  );
}

// ── Error boundary (catches useGLTF load failures) ───────────────────────────
// A failed .glb fetch/parse throws during render; Suspense can't catch that, so
// we need a real error boundary to swap in the fallback instead of unmounting
// the whole Canvas.

export class AssetErrorBoundary extends Component<
  { fallback: ReactNode; onError?: (e: unknown) => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    this.props.onError?.(error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

// ── The loaded model ─────────────────────────────────────────────────────────

/**
 * Draw both sides of a model's OPAQUE faces.
 *
 * three.js culls back faces, so a triangle wound the wrong way is invisible and you look straight
 * through it into the hollow interior — which reads as a hole in the terrain. Magister's export has
 * ~19k such triangles, a quarter of one snow-grey block type, and they tear visible gaps in the
 * mountains as soon as the camera gets close. The faces ARE there; nothing but the cull is hiding
 * them. `tools/bake-planet.ts` already forces double-sided for the same reason — a single-sided
 * planet bakes to zero tiles — so this only brings the renderer in line with the bake.
 *
 * TRANSPARENT materials are left alone. Magister's water is `BLEND` at 53% alpha, and drawing its
 * underside as well would put two unsorted translucent layers over every seabed. Opaque terrain has
 * no such problem: an extra face behind a solid one is simply never seen.
 *
 * A workaround, not a fix. The art should not contain inward-wound faces, and recalculating normals
 * on export is the real repair — this stops them being holes in the meantime.
 */
function showBothSides(root: Object3D): void {
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (material && !material.transparent) material.side = DoubleSide;
    }
  });
}

function GltfModel({
  url,
  tint,
  teamColor,
  resourceColor,
  doubleSided,
  indexForClicks,
  ...props
}: GroupProps & {
  url: string;
  tint?: string;
  teamColor?: string;
  resourceColor?: string | null;
  doubleSided?: boolean;
  indexForClicks?: boolean;
}) {
  const { scene } = useGLTF(url);
  const ref = useRef<Group>(null);
  // <Clone> deep-copies the cached scene graph so many <AssetModel>s can share
  // one loaded .glb (GPU-instancing-friendly) without mutating each other. When a
  // `tint` is set we recolour this instance's materials after clone (applyTint
  // clones each material first, so the tint never bleeds into the shared cache).
  useLayoutEffect(() => {
    if (ref.current && tint) applyTint(ref.current, tint);
  }, [tint, scene]);
  // Owner colour, applied only where the art is marked for it. After the tint, so a piece that has
  // both takes the marked-region colour over the flat one.
  useLayoutEffect(() => {
    if (ref.current && teamColor) applyTeamColor(ref.current, teamColor, resourceColor);
  }, [teamColor, resourceColor, scene]);
  useLayoutEffect(() => {
    if (ref.current && doubleSided) showBothSides(ref.current);
  }, [doubleSided, scene]);
  useLayoutEffect(() => {
    if (ref.current && indexForClicks) indexMeshesForClicks(ref.current);
  }, [indexForClicks, scene]);
  return (
    <group ref={ref}>
      <Clone object={scene} {...props} />
    </group>
  );
}

export interface AssetModelProps extends GroupProps {
  /** Asset key from the DB/manifest, e.g. `"pieces/tank"`. Null → fallback. */
  assetRef: string | null | undefined;
  /** Active pack manifest (from `usePackManifest`). Null → fallback. */
  manifest: PackManifest | null;
  /** App base path; defaults to Vite's `import.meta.env.BASE_URL`. */
  baseUrl?: string;
  /** Fallback tint for a missing/broken asset. */
  fallbackColor?: string;
  /**
   * Optional flat colour applied to the whole model — a stop-gap for the nation
   * "team" colour until pieces ship a dedicated tintable material slot. Omit to
   * render the art's own materials untouched.
   */
  tint?: string;
  /**
   * The owning nation's colour, substituted wherever the art is painted with the team marker
   * (`teamColor.ts`). Unlike `tint` this leaves the rest of the art alone, and it is a no-op on art
   * that ships no marked region. Omit for an unowned piece.
   */
  teamColor?: string;
  /**
   * The colour of the resource this TYPE digs, substituted wherever the art is painted with the
   * resource marker `#FF0D00` (`teamColor.ts`). Only mines carry it; applied together with
   * `teamColor`, so it needs one.
   */
  resourceColor?: string | null;
  /**
   * Draw opaque faces from both sides. For art whose winding is not reliable — see
   * {@link showBothSides}. Off by default: culling is worth keeping where the art earns it.
   */
  doubleSided?: boolean;
  /**
   * Build a triangle index so click-tests against this model are fast — see
   * {@link indexMeshesForClicks}. For heavy clickable art (the planets); pieces are light enough
   * without it.
   */
  indexForClicks?: boolean;
}

/**
 * Render the `.glb` named by `assetRef`, or a fallback when it's missing/broken.
 * Extra props (`position`, `rotation`, `scale`, …) pass straight to the model.
 */
export function AssetModel({
  assetRef,
  manifest,
  baseUrl = import.meta.env.BASE_URL,
  fallbackColor,
  tint,
  teamColor,
  resourceColor,
  doubleSided,
  indexForClicks,
  ...props
}: AssetModelProps) {
  const resolved = manifest ? resolveAsset(manifest, assetRef, baseUrl) : null;
  const fallback = <FallbackPlaceholder color={fallbackColor} {...props} />;

  // Unknown ref or manifest not ready → fallback immediately, no load attempt.
  if (!resolved) return fallback;

  return (
    <AssetErrorBoundary
      fallback={fallback}
      onError={(err) =>
        console.error(`[AssetModel] failed to load "${resolved.assetRef}" (${resolved.url}):`, err)
      }
    >
      <Suspense fallback={fallback}>
        <GltfModel
          url={resolved.url}
          tint={tint}
          teamColor={teamColor}
          resourceColor={resourceColor}
          doubleSided={doubleSided}
          indexForClicks={indexForClicks}
          {...props}
        />
      </Suspense>
    </AssetErrorBoundary>
  );
}

/**
 * Warm the glTF cache for a set of `asset_ref`s (e.g. everything a manifest
 * declares) so first render doesn't pop. Safe to call with an empty/none list.
 */
export function preloadAssets(
  manifest: PackManifest,
  assetRefs: Iterable<string>,
  baseUrl: string = import.meta.env.BASE_URL,
) {
  for (const ref of assetRefs) {
    const r = resolveAsset(manifest, ref, baseUrl);
    if (r) useGLTF.preload(r.url);
  }
}

/** Re-export so callers can build URLs without reaching into the resolver. */
export { assetRefToUrl };
