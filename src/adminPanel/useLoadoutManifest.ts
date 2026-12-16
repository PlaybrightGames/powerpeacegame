import { useEffect, useState } from 'react';
import { parseManifest, type PackManifest } from '../lib/assetResolver';

/**
 * The base art pack's manifest, read only once `enabled` (the host opened Add pieces) — its
 * `loadouts` are the pre-attached combinations the host can hand out.
 *
 * Deliberately not the board's `usePackManifest` (`src/board/AssetModel.tsx`): that module imports
 * three.js and drei, and the host page is not a 3D page. The URL convention is the same
 * (`<base>/packs/<id>/manifest.json`, see ART_SPEC §8). It is a static file served with the app,
 * not a database read, so it costs no Supabase egress; `no-cache` revalidates it, so new art the
 * pack declares shows up without a stale copy hiding it.
 */
export interface ManifestLoad {
  manifest: PackManifest | null;
  /** Set when the manifest could not be read; the panel says so where the combinations would be. */
  error: string | null;
}

const PACK_ID = 'base';

export function useLoadoutManifest(enabled: boolean, baseUrl: string = import.meta.env.BASE_URL): ManifestLoad {
  const [state, setState] = useState<ManifestLoad>({ manifest: null, error: null });
  const loaded = state.manifest !== null;

  useEffect(() => {
    if (!enabled || loaded) return;
    let alive = true;
    const url = `${baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`}packs/${PACK_ID}/manifest.json`;
    fetch(url, { cache: 'no-cache' })
      .then((res) => {
        if (!res.ok) throw new Error(`manifest ${res.status}`);
        return res.json() as Promise<unknown>;
      })
      .then((data) => {
        if (alive) setState({ manifest: parseManifest(data), error: null });
      })
      .catch(() => {
        if (alive) setState({ manifest: null, error: 'The pre-attached combinations could not be loaded.' });
      });
    return () => {
      alive = false;
    };
  }, [enabled, loaded, baseUrl]);

  return state;
}
