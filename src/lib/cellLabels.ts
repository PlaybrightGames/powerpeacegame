/**
 * cellLabels.ts — hand-painted truth for every cell of a planet: its terrain and its owner.
 *
 * WHY THIS EXISTS. Terrain used to be GUESSED from the art: the bake samples the planet's paint at
 * each cell and takes the most common colour. That cannot see water narrower than a cell, so a
 * thin river fell between two land cells and trucks drove across it. Labels replace the guess
 * with a decision the host makes by hand, once per piece of planet art. They also carry the
 * cell's OWNER nation (borders), which nothing could guess.
 *
 * HOW A RIVER IS LABELLED (founder ruling, 2026-12-13): a river that runs through a cell makes
 * that whole cell WATER. No per-edge walls. On a hex grid this is watertight — every pair of
 * neighbouring cells shares a full edge, so a connected chain of water cells cannot be slipped
 * through diagonally the way a square grid can.
 *
 * BUILT FOR NEW ART. A label set names the exact map it was painted on (`mapKey`, e.g.
 * `acra_test`) and records a fingerprint of the computed terrain it started from. So:
 *   - new art under a NEW key simply has no labels yet, and the board falls back to the computed
 *     terrain until the host paints it — no code change;
 *   - new art dropped in under the SAME key changes the fingerprint, and the painting tool says
 *     so, instead of silently applying labels painted for a different picture.
 *
 * Labels override a tile's TYPE only. Height and layer still come from the art, because climbing
 * cost is about the shape of the ground, which the art gets right.
 *
 * Pure: no React, no three.js, no database.
 */
import { TERRAIN_TYPES, type TerrainType } from './terrain';
import type { MapTile, PlanetMap } from './mapData';

/**
 * The terrain a planet cell may be labelled with: every type except `space`, which is the void
 * between planets and never a cell on one. Must match the CHECK constraint on
 * `planet_cells.terrain` — `supabase/tests/planet_cells_test.sql` asserts the database side.
 */
export const PLANET_TERRAINS: readonly TerrainType[] = TERRAIN_TYPES.filter((t) => t !== 'space');

/**
 * The label for a cell the host DELETED (founder, 2026-12-25 — cells hanging off a planet's edge).
 * Painted with the terrain brush and saved like any terrain, so undo, fill and export all work and
 * painting a terrain back restores the cell. A deleted cell is past the planet's edge: the rules map
 * ({@link withLabels}) leaves it out, so nothing moves, builds or stands there. The database agrees
 * (`board_cell_exists`, migration 20261226035244).
 */
export const DELETED_CELL = 'deleted';

/** What a cell's terrain label may hold: a planet terrain, or {@link DELETED_CELL}. */
export type CellTerrain = TerrainType | typeof DELETED_CELL;

const PLANET_TERRAIN_SET: ReadonlySet<string> = new Set(PLANET_TERRAINS);
const LABEL_TERRAIN_SET: ReadonlySet<string> = new Set<string>([...PLANET_TERRAINS, DELETED_CELL]);

/** One labelled cell. `owner` is a nation id, or `null` for unclaimed land. */
export interface CellLabel {
  q: number;
  r: number;
  terrain: CellTerrain;
  owner: string | null;
}

/** Every label for one planet, as painted on one specific map. */
export interface LabelSet {
  /** The `planets.planet_id` this belongs to (`p0`…`p3`). */
  planetId: string;
  /** The exact map it was painted on — a baked art key (`acra_test`) or `procedural-<planet>`. */
  mapKey: string;
  /** {@link terrainFingerprint} of the computed map it was seeded from. */
  sourceFingerprint: string;
  /** Keyed by {@link labelKey}. */
  cells: ReadonlyMap<string, CellLabel>;
}

/** The key cells are stored under — `"q,r"`. */
export const labelKey = (q: number, r: number): string => `${q},${r}`;

/**
 * A short, order-independent fingerprint of a map's COMPUTED terrain: FNV-1a over its cells
 * sorted by position. Two maps with the same cells and types always agree; change one cell's
 * type and it changes. Used only to notice that the art moved under a label set — it is not a
 * security hash.
 */
export function terrainFingerprint(map: PlanetMap): string {
  const parts = map.tiles
    .map((t) => `${t.q},${t.r},${t.type}`)
    .sort();
  let hash = 0x811c9dc5;
  for (const part of parts) {
    for (let i = 0; i < part.length; i++) {
      hash ^= part.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    hash ^= 0x3b; // ';' between cells, so "1,2" + "3" never collides with "1" + "2,3"
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${parts.length}:${hash.toString(16).padStart(8, '0')}`;
}

/**
 * A fresh label set that says exactly what the computed map already says, with nobody owning
 * anything. This is where painting starts: the host corrects the guess rather than labelling a
 * few hundred cells from nothing. A computed `space` cell (which a planet should never have) is
 * left unlabelled rather than coerced into something it is not.
 */
export function seedLabels(map: PlanetMap, planetId: string, mapKey: string): LabelSet {
  const cells = new Map<string, CellLabel>();
  for (const t of map.tiles) {
    if (!PLANET_TERRAIN_SET.has(t.type)) continue;
    cells.set(labelKey(t.q, t.r), { q: t.q, r: t.r, terrain: t.type, owner: null });
  }
  return { planetId, mapKey, sourceFingerprint: terrainFingerprint(map), cells };
}

/**
 * The map the game RULES should read: `map` with every labelled cell's type replaced by its
 * label, and every DELETED cell gone (so it reads as past the planet's edge). No labels → `map`
 * itself, untouched.
 *
 * A labelled cell also drops its computed `waterEdges`. Those were the bake's attempt to find
 * thin water between cells; once a person has decided which cells are water, that guess is the
 * thing being corrected, and keeping it would let it overrule the label. A cell the labels do
 * not cover (a grid that changed since painting) keeps everything it had.
 */
export function withLabels(map: PlanetMap, labels: LabelSet | null | undefined): PlanetMap {
  if (!labels || labels.cells.size === 0) return map;
  const index = new Map<string, MapTile>();
  const tiles: MapTile[] = [];
  for (const t of map.tiles) {
    const label = labels.cells.get(labelKey(t.q, t.r));
    if (label?.terrain === DELETED_CELL) continue;
    const tile: MapTile = label
      ? { q: t.q, r: t.r, height: t.height, layer: t.layer, type: label.terrain }
      : t;
    index.set(labelKey(t.q, t.r), tile);
    tiles.push(tile);
  }
  return { planetId: map.planetId, tiles, tileAt: (q, r) => index.get(labelKey(q, r)) };
}

/** How well a label set still fits the map it is about to be applied to. */
export interface LabelFit {
  /** False when the computed terrain has changed since the labels were seeded — new art. */
  sameArt: boolean;
  /** Map cells with no label (they fall back to the computed terrain). */
  unlabelled: number;
  /** Labels for cells the map no longer has (ignored). */
  orphaned: number;
}

/** Compare a label set against the map it is being applied to. */
export function labelFit(map: PlanetMap, labels: LabelSet): LabelFit {
  let unlabelled = 0;
  for (const t of map.tiles) if (!labels.cells.has(labelKey(t.q, t.r))) unlabelled++;
  let orphaned = 0;
  for (const c of labels.cells.values()) if (!map.tileAt(c.q, c.r)) orphaned++;
  return { sameArt: labels.sourceFingerprint === terrainFingerprint(map), unlabelled, orphaned };
}

/** How many cells differ between two label sets for the same map (unsaved-change count). */
export function changedCells(a: LabelSet, b: LabelSet): number {
  let n = 0;
  for (const [key, cell] of b.cells) {
    const before = a.cells.get(key);
    if (!before || before.terrain !== cell.terrain || before.owner !== cell.owner) n++;
  }
  for (const key of a.cells.keys()) if (!b.cells.has(key)) n++;
  return n;
}

// ── The database wire format ─────────────────────────────────────────────────
// `get_planet_cells()` returns each set's cells as ONE string, `q,r,terrain,owner;…`, with an
// empty owner for unclaimed. Labels are read on every board load by every player, and the free
// tier's egress is the binding limit, so this is ~13 bytes a cell instead of a JSON object each.

/** Problems found while reading labels — carried, never thrown, so one bad cell can't blank a planet. */
export interface DecodeResult {
  cells: CellLabel[];
  errors: string[];
}

/** Parse the `q,r,terrain,owner;…` string `get_planet_cells()` sends. */
export function decodeCells(text: string): DecodeResult {
  const cells: CellLabel[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  if (!text) return { cells, errors };
  for (const token of text.split(';')) {
    if (!token) continue;
    const [qs, rs, terrain, owner = ''] = token.split(',');
    const q = Number(qs);
    const r = Number(rs);
    if (!Number.isInteger(q) || !Number.isInteger(r)) {
      errors.push(`bad position "${token}"`);
      continue;
    }
    if (!LABEL_TERRAIN_SET.has(terrain)) {
      errors.push(`unknown terrain "${terrain}" at ${q},${r}`);
      continue;
    }
    const key = labelKey(q, r);
    if (seen.has(key)) {
      errors.push(`duplicate cell ${key}`);
      continue;
    }
    seen.add(key);
    cells.push({ q, r, terrain: terrain as CellTerrain, owner: owner || null });
  }
  return { cells, errors };
}

/** The inverse of {@link decodeCells}, sorted by position like the SQL that produces it. */
export function encodeCells(cells: Iterable<CellLabel>): string {
  return [...cells]
    .sort((a, b) => a.q - b.q || a.r - b.r)
    .map((c) => `${c.q},${c.r},${c.terrain},${c.owner ?? ''}`)
    .join(';');
}

/** One row of `get_planet_cells()`. */
export interface CellSetRow {
  planet_id: string;
  map_key: string;
  source_fingerprint: string;
  cells: string | null;
}

/** Turn RPC rows into label sets, collecting (not throwing on) any malformed cells. */
export function labelSetsFromRows(rows: readonly CellSetRow[]): { sets: LabelSet[]; errors: string[] } {
  const sets: LabelSet[] = [];
  const errors: string[] = [];
  for (const row of rows) {
    const decoded = decodeCells(row.cells ?? '');
    for (const e of decoded.errors) errors.push(`${row.planet_id}/${row.map_key}: ${e}`);
    sets.push({
      planetId: row.planet_id,
      mapKey: row.map_key,
      sourceFingerprint: row.source_fingerprint,
      cells: new Map(decoded.cells.map((c) => [labelKey(c.q, c.r), c])),
    });
  }
  return { sets, errors };
}

/** The `p_cells` argument `save_planet_cells()` takes: `[[q, r, terrain, owner|null], …]`. */
export function toSaveCells(set: LabelSet): [number, number, CellTerrain, string | null][] {
  return [...set.cells.values()]
    .sort((a, b) => a.q - b.q || a.r - b.r)
    .map((c) => [c.q, c.r, c.terrain, c.owner]);
}

// ── The export file ──────────────────────────────────────────────────────────
// Hand labelling is hours of work. The database is the live copy, and the weekly snapshot covers
// it, but the painting tool also downloads this file so a finished planet can be kept with the
// art it was painted for.

export const LABEL_FILE_FORMAT = 'pnp-cell-labels';
export const LABEL_FILE_VERSION = 1;

interface LabelFileSet {
  planetId: string;
  mapKey: string;
  sourceFingerprint: string;
  cells: [number, number, string, string | null][];
}

/** Serialise label sets to the export file's JSON. */
export function exportLabelFile(sets: readonly LabelSet[]): string {
  const body = {
    format: LABEL_FILE_FORMAT,
    version: LABEL_FILE_VERSION,
    sets: sets.map(
      (s): LabelFileSet => ({
        planetId: s.planetId,
        mapKey: s.mapKey,
        sourceFingerprint: s.sourceFingerprint,
        cells: toSaveCells(s),
      }),
    ),
  };
  return `${JSON.stringify(body, null, 1)}\n`;
}

/** Read an export file back. Refuses anything that is not exactly what {@link exportLabelFile} writes. */
export function parseLabelFile(
  text: string,
): { ok: true; sets: LabelSet[] } | { ok: false; error: string } {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { ok: false, error: 'That file is not JSON.' };
  }
  const b = body as { format?: unknown; version?: unknown; sets?: unknown };
  if (!b || b.format !== LABEL_FILE_FORMAT) {
    return { ok: false, error: 'That is not a cell-label file.' };
  }
  if (b.version !== LABEL_FILE_VERSION) {
    return { ok: false, error: `Unsupported label file version ${String(b.version)}.` };
  }
  if (!Array.isArray(b.sets)) return { ok: false, error: 'The file has no planets in it.' };

  const sets: LabelSet[] = [];
  for (const raw of b.sets as LabelFileSet[]) {
    if (!raw || typeof raw.planetId !== 'string' || typeof raw.mapKey !== 'string') {
      return { ok: false, error: 'A planet in the file is missing its name or map.' };
    }
    if (!Array.isArray(raw.cells)) {
      return { ok: false, error: `${raw.planetId} has no cells.` };
    }
    // Re-use the wire decoder so the file and the database are checked by the SAME rules.
    const decoded = decodeCells(
      raw.cells
        .map((c) => (Array.isArray(c) ? `${c[0]},${c[1]},${c[2]},${c[3] ?? ''}` : ''))
        .join(';'),
    );
    if (decoded.errors.length > 0) {
      return { ok: false, error: `${raw.planetId}: ${decoded.errors[0]}` };
    }
    sets.push({
      planetId: raw.planetId,
      mapKey: raw.mapKey,
      sourceFingerprint: typeof raw.sourceFingerprint === 'string' ? raw.sourceFingerprint : '',
      cells: new Map(decoded.cells.map((c) => [labelKey(c.q, c.r), c])),
    });
  }
  return { ok: true, sets };
}

/**
 * Only the cells some nation owns — the nations' borders, for the players' "Borders" setting
 * (founder, 2026-12-17). Unclaimed cells are left out, so open land shows the planet itself.
 * Returns the same set when every cell is owned, so a caller's memo keeps its identity.
 */
export function ownedCellsOnly(labels: LabelSet): LabelSet {
  // A deleted cell is not on the board, so it shows no border even if it was owned before.
  const owned = [...labels.cells].filter(
    ([, cell]) => cell.owner != null && cell.owner !== '' && cell.terrain !== DELETED_CELL,
  );
  if (owned.length === labels.cells.size) return labels;
  return { ...labels, cells: new Map(owned) };
}
