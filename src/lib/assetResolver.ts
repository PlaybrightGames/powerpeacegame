/**
 * Pure resolver for the generic glTF asset-loading path (see `ART_SPEC.md`
 * §6 & §8).
 *
 * The database (and, for now, the stub manifest) references every 3D asset by an
 * **`asset_ref`** string — `"planets/<key>"` or `"pieces/<key>"` — and nothing
 * more. This module turns that key, plus the active pack's manifest, into a
 * concrete `.glb` URL the renderer can hand to drei's `useGLTF`. The renderer
 * therefore knows nothing about specific files: change the pack (or drop new
 * `.glb`s in `packs/<pack_id>/…`) and the same code loads the new art.
 *
 * No React, no `three`, no I/O here — just string/manifest logic — so the whole
 * mapping is trivially unit-testable (matches the `src/lib/*.ts` convention).
 *
 * Deliberately generic (ART_SPEC §0): this maps a *name* to a *file*. It bakes
 * in **no** placement, terrain, tint, or game rules — those live in data and in
 * the engine, never in the asset path.
 */

// ── Pack-manifest shape (ART_SPEC §8) ────────────────────────────────────────
// Kept loose on purpose: the manifest is a content contract that will grow
// (stats, extra categories). We only depend on `asset_ref`/`key`, so unknown
// fields pass through untouched.

/** One entry that points at an asset via its `asset_ref` key. */
export interface AssetEntry {
  key: string;
  asset_ref: string;
  display_name?: string;
  /** ISO date the art landed — also the cache-busting version (see {@link assetRefToUrl}). */
  added?: string;
  /** `artist` for authored art, `in_house` for a placeholder we generated ourselves. */
  source?: 'artist' | 'in_house';
  /** True when the art carries the `#CCCCCC` team-colour marker (`src/board/teamColor.ts`). */
  team_color?: boolean;
  /** How much of the piece the marker covers, in words — or why it has none. */
  team_color_note?: string;
  /**
   * The colour that replaces the art's `#FF0D00` resource marker (`src/board/teamColor.ts`) for
   * THIS type — how one Mine model shows which resource each mine type digs. Absent on every piece
   * that carries no resource marker.
   */
  resource_color?: string;
  [extra: string]: unknown;
}

export interface PackManifest {
  pack_id: string;
  display_name?: string;
  theme?: { skybox?: string; accent?: string; [extra: string]: unknown };
  planets?: AssetEntry[];
  unit_types?: AssetEntry[];
  facility_types?: AssetEntry[];
  settlement_types?: AssetEntry[];
  /**
   * Art for a *combination* of two types — a host carrying riders, e.g. a Battleship with two
   * Cruise Missiles. Unlike every other category these `key`s are NOT database primary keys:
   * "a Battleship carrying two Cruise Missiles" is a *state* two `units` rows are in
   * (`units.hosting` / `units.host_unit`), not a type the DB has or should have. They live in
   * their own array precisely so `assetRefForKey` can never resolve one as a type and the
   * key-mirrors-the-DB contract stays true for the categories where it matters.
   */
  loadouts?: AssetEntry[];
  [extra: string]: unknown;
}

/** The manifest arrays that carry loadable `.glb` `asset_ref`s. */
const ASSET_ENTRY_FIELDS = [
  'planets',
  'unit_types',
  'facility_types',
  'settlement_types',
  'loadouts',
] as const;

/** A manifest category that maps a database type key to an asset. */
export type AssetCategory = (typeof ASSET_ENTRY_FIELDS)[number];

/** A resolved, ready-to-load asset. */
export interface ResolvedAsset {
  /** The original `asset_ref`, echoed back for logging/keys. */
  assetRef: string;
  /** Absolute URL (honouring Vite `base`) of the `.glb` to load. */
  url: string;
  /** True when the manifest actually declares this ref (vs. a lucky-guess path). */
  known: boolean;
}

/**
 * `asset_ref` grammar (ART_SPEC §8): one or more lowercase snake_case segments
 * separated by `/`, e.g. `pieces/tank`, `planets/terra`. This both documents the
 * convention and blocks path-traversal / absolute-URL smuggling through the key.
 */
const ASSET_REF_RE = /^[a-z0-9]+(?:_[a-z0-9]+)*(?:\/[a-z0-9]+(?:_[a-z0-9]+)*)+$/;

/** Is this a syntactically valid `asset_ref`? (Not "does the file exist".) */
export function isValidAssetRef(assetRef: unknown): assetRef is string {
  return typeof assetRef === 'string' && ASSET_REF_RE.test(assetRef);
}

/** Every `asset_ref` the manifest declares, across all asset categories. */
export function manifestAssetRefs(manifest: PackManifest): Set<string> {
  const refs = new Set<string>();
  for (const field of ASSET_ENTRY_FIELDS) {
    for (const entry of manifest[field] ?? []) {
      if (entry && typeof entry.asset_ref === 'string') refs.add(entry.asset_ref);
    }
  }
  return refs;
}

/**
 * Look up the `asset_ref` a pack assigns to a **database type key** — e.g.
 * `unit_types.unit_type = "Truck"` → `"pieces/truck"`. This is the single point
 * where a game entity's DB key becomes a piece of art: exact-match on the
 * manifest `key`, which mirrors the DB primary key (Title-Case, per the live
 * `unit_types` / `settlement_types` tables). Returns `null` when the active pack
 * declares no art for that key, so the caller renders its fallback placeholder.
 *
 * @param manifest active pack manifest.
 * @param category which category the key belongs to (`unit_types`, …).
 * @param key      the DB primary key, e.g. `"Truck"`, `"Barge"`, `"Town"`.
 */
export function assetRefForKey(
  manifest: PackManifest,
  category: AssetCategory,
  key: string,
): string | null {
  for (const entry of manifest[category] ?? []) {
    if (entry && entry.key === key && typeof entry.asset_ref === 'string') {
      return entry.asset_ref;
    }
  }
  return null;
}

/**
 * The resource colour a type's art should take, or null when it has none.
 *
 * Looked up per TYPE KEY, not per file: every Mine shares `pieces/mine`, and it is the type
 * (`Gold Mine`, `Coal Mine`) that decides the colour.
 */
export function resourceColorForKey(
  manifest: PackManifest,
  category: AssetCategory,
  key: string,
): string | null {
  for (const entry of manifest[category] ?? []) {
    if (entry && entry.key === key) {
      return typeof entry.resource_color === 'string' && HEX_COLOR.test(entry.resource_color)
        ? entry.resource_color
        : null;
    }
  }
  return null;
}

/** `#RRGGBB` — the only form the manifest's colours are written in. */
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** The manifest entry that declares `assetRef`, across every category, or null. */
export function assetEntryByRef(manifest: PackManifest, assetRef: string): AssetEntry | null {
  for (const field of ASSET_ENTRY_FIELDS) {
    for (const entry of manifest[field] ?? []) {
      if (entry && entry.asset_ref === assetRef) return entry;
    }
  }
  return null;
}

/** Join a Vite `base` (e.g. `/powerpeace/`) and a path without doubling `/`. */
function joinUrl(baseUrl: string, path: string): string {
  const b = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return b + path.replace(/^\/+/, '');
}

/**
 * Build the `.glb` URL for an `asset_ref` inside a pack — the single place the
 * `packs/<pack_id>/<asset_ref>.glb` layout (ART_SPEC §8) is encoded.
 *
 * **`version` is cache-busting, and it matters.** Replacing a piece keeps its filename, so a browser
 * that already has the old `.glb` serves it from cache for as long as it likes — the founder was
 * still being shown the OLD Tier IV factory hours after the new one shipped (2026-12-02). Appending
 * the manifest's `added` date makes a new file a new URL, so updating art means bumping one field
 * rather than telling everyone to hard-refresh.
 *
 * @param assetRef e.g. `"pieces/truck"`.
 * @param packId   active pack id, e.g. `"base"`.
 * @param baseUrl  app base path, normally `import.meta.env.BASE_URL`.
 * @param version  the entry's `added` date, or any string that changes when the file does.
 */
export function assetRefToUrl(
  assetRef: string,
  packId: string,
  baseUrl = '/',
  version?: string,
): string {
  const url = joinUrl(baseUrl, `packs/${packId}/${assetRef}.glb`);
  return version ? `${url}?v=${encodeURIComponent(version)}` : url;
}

/**
 * Resolve an `asset_ref` against a pack manifest to a loadable URL.
 *
 * Returns `null` when the ref is missing/malformed — the caller renders its
 * fallback placeholder instead of attempting a load. A well-formed ref that the
 * manifest does not declare still resolves (so an artist can preview a file
 * before wiring the manifest) but is flagged `known: false`.
 *
 * @param manifest active pack manifest.
 * @param assetRef the DB-supplied key, possibly `null`/unknown.
 * @param baseUrl  app base path (default `import.meta.env.BASE_URL` upstream).
 */
export function resolveAsset(
  manifest: PackManifest,
  assetRef: unknown,
  baseUrl = '/',
): ResolvedAsset | null {
  if (!isValidAssetRef(assetRef)) return null;
  const entry = assetEntryByRef(manifest, assetRef);
  const version = typeof entry?.added === 'string' ? entry.added : undefined;
  return {
    assetRef,
    url: assetRefToUrl(assetRef, manifest.pack_id, baseUrl, version),
    known: entry !== null,
  };
}

/**
 * Narrow an unknown value (e.g. a fetched JSON blob) to a usable manifest.
 * Throws with a clear message rather than letting a bad pack fail deep in the
 * renderer. Kept minimal — only the fields the resolver relies on are required.
 */
export function parseManifest(data: unknown): PackManifest {
  if (!data || typeof data !== 'object') {
    throw new Error('pack manifest: expected a JSON object');
  }
  const m = data as Record<string, unknown>;
  if (typeof m.pack_id !== 'string' || m.pack_id.length === 0) {
    throw new Error('pack manifest: missing string "pack_id"');
  }
  return m as unknown as PackManifest;
}
