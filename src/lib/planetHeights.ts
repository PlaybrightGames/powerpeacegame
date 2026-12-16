/**
 * planetHeights.ts — every cell's ground layer, taken from the planet ART, for the server.
 *
 * WHY. Line of sight (R3-5, founder 2026-12-16: "If a building or mountain is in the way, a ground
 * gun attack can't go through it") is decided on the server, and the server knows nothing about the
 * shape of a planet: heights live in the art. The founder also said "The planet art will be
 * changing soon, so we need an easy and transferable way to get cell heights correct from any
 * file", and then "we have to auto save these. as soon as new planet art is given, this should be a
 * step in processing it. dont rely on host."
 *
 * So heights are a STEP OF ART PROCESSING: `tools/bake-heights.ts` builds every shipped map exactly
 * as the board does (`boardPlanets.ts`), takes each cell's layer and water flag from here, and writes
 * a migration (`store_planet_heights`) keyed by planet slot AND map key — the same keying as the
 * hand-painted cell labels (`cellLabels.ts`). A fingerprint of the heights lets CI
 * (`src/board/shippedHeights.test.ts`) fail when the art changes without the step.
 *
 * WIRE FORMAT. One string, `q,r,layer,w;…` (w = 1 for water, else 0), about 10 bytes a cell, inside
 * the migration. Players never download heights: the board computes them from the art it loads.
 *
 * Pure: no React, no three.js, no database.
 */
import type { PlanetMap } from './mapData';
import { isWater } from './terrain';
import type { LosGround } from './lineOfSight';

/** One cell's height as stored: its ground layer and whether the computed terrain is water. */
export interface HeightCell {
  q: number;
  r: number;
  layer: number;
  water: boolean;
}

/** The height cells of a COMPUTED map (before painted labels — the server applies those itself). */
export function heightCells(map: PlanetMap): HeightCell[] {
  return map.tiles
    .filter((t) => Number.isInteger(t.q) && Number.isInteger(t.r) && Number.isFinite(t.layer))
    .map((t) => ({ q: t.q, r: t.r, layer: Math.round(t.layer), water: isWater(t.type) }))
    .sort((a, b) => a.q - b.q || a.r - b.r);
}

/** `q,r,layer,w;…`, sorted by position — the string a heights migration hands `store_planet_heights`. */
export function encodeHeights(cells: readonly HeightCell[]): string {
  return [...cells]
    .sort((a, b) => a.q - b.q || a.r - b.r)
    .map((c) => `${c.q},${c.r},${c.layer},${c.water ? 1 : 0}`)
    .join(';');
}

/** Parse {@link encodeHeights}' string back. Throws on anything malformed (it is our own output). */
export function decodeHeights(text: string): HeightCell[] {
  if (!text) return [];
  return text.split(';').map((token) => {
    const parts = token.split(',');
    const [q, r, layer, w] = parts.map(Number);
    if (parts.length !== 4 || ![q, r, layer].every(Number.isInteger) || (w !== 0 && w !== 1)) {
      throw new Error(`bad height cell "${token}"`);
    }
    return { q, r, layer, water: w === 1 };
  });
}

/**
 * A short, order-independent fingerprint of a map's heights: FNV-1a over the encoded cells (the
 * same scheme as `terrainFingerprint`). Change one cell's layer or water flag and it changes.
 */
export function heightsFingerprint(cells: readonly HeightCell[]): string {
  const parts = [...cells].sort((a, b) => a.q - b.q || a.r - b.r).map((c) => `${c.q},${c.r},${c.layer},${c.water ? 1 : 0}`);
  let hash = 0x811c9dc5;
  for (const part of parts) {
    for (let i = 0; i < part.length; i++) {
      hash ^= part.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    hash ^= 0x3b;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${parts.length}:${hash.toString(16).padStart(8, '0')}`;
}

/** A line-of-sight ground lookup straight from a map the board plays on (labels applied). */
export function groundFromMap(map: PlanetMap): (q: number, r: number) => LosGround | undefined {
  return (q, r) => {
    const t = map.tileAt(q, r);
    return t ? { layer: Number.isFinite(t.layer) ? Math.round(t.layer) : null, water: isWater(t.type) } : undefined;
  };
}

// ── What the server holds ────────────────────────────────────────────────────

/** One row of `get_planet_height_sets()`. */
export interface HeightSetRow {
  planet_id: string;
  map_key: string;
  heights_fingerprint: string;
  cell_count: number;
  updated_at?: string | null;
  /** True when this is the map the server's rules read for the planet (`active_cell_map_key`). */
  is_active: boolean;
}

/** A planet on the board, as the heights status and the line-of-sight preview see it. */
export interface HeightSlot {
  slot: number;
  planetId: string | null;
  name: string;
  /**
   * The map key of the art the slot will SETTLE on — null while an art slot is still showing its
   * procedural stand-in, whose heights are never the planet's.
   */
  mapKey: string | null;
  /** The computed map (before labels). */
  computed: PlanetMap;
}

/** The fingerprint of the heights the board computes for a slot, or null when it cannot say. */
export function slotFingerprint(slot: HeightSlot): string | null {
  if (!slot.planetId || !slot.mapKey) return null;
  const cells = heightCells(slot.computed);
  return cells.length === 0 ? null : heightsFingerprint(cells);
}

/** The stored row for a planet on a map, if any. */
export function storedHeights(rows: readonly HeightSetRow[], planetId: string, mapKey: string): HeightSetRow | null {
  return rows.find((r) => r.planet_id === planetId && r.map_key === mapKey) ?? null;
}

/**
 * Whether the server would judge high ground on this planet from the SAME heights the board has:
 * its active map is the one on screen and its fingerprint is the board's. When not (art still
 * loading, heights not pushed, another map active), the board's preview treats height as unknown —
 * exactly as the server does without heights — and only buildings block.
 */
export function serverHasHeights(rows: readonly HeightSetRow[], slot: HeightSlot): boolean {
  const fp = slotFingerprint(slot);
  if (!fp || !slot.planetId || !slot.mapKey) return false;
  const held = storedHeights(rows, slot.planetId, slot.mapKey);
  return !!held && held.is_active && held.heights_fingerprint === fp;
}

// ── The host's status line (read-only) ───────────────────────────────────────

export type HeightTone = 'success' | 'notice' | 'error';

export interface HeightStatus {
  slot: number;
  tone: HeightTone;
  message: string;
}

/** The art step's command, named when heights are missing. */
export const BAKE_HEIGHTS_HINT = 'run npx vite-node tools/bake-heights.ts and push its migration';

/**
 * One line per planet for the host's Paint cells panel: "Heights: saved for this art (Acra,
 * acra_test)." or "Heights: missing for this art (…) — run … and push its migration." Read-only:
 * heights are written by migrations, never from the board. Map keys are art file names, not cell
 * coordinates, and only the host sees them.
 */
export function heightStatusLine(slot: HeightSlot, rows: readonly HeightSetRow[]): HeightStatus {
  if (!slot.planetId) return { slot: slot.slot, tone: 'notice', message: `Heights: ${slot.name} has no database row.` };
  if (!slot.mapKey) return { slot: slot.slot, tone: 'notice', message: `Heights: waiting for ${slot.name}'s art to load.` };
  const what = `${slot.name}, ${slot.mapKey}`;
  const fp = slotFingerprint(slot);
  const held = storedHeights(rows, slot.planetId, slot.mapKey);
  if (fp && held && held.heights_fingerprint === fp) {
    return held.is_active
      ? { slot: slot.slot, tone: 'success', message: `Heights: saved for this art (${what}).` }
      : { slot: slot.slot, tone: 'notice', message: `Heights: saved for this art (${what}), but the server reads another map for this planet.` };
  }
  return { slot: slot.slot, tone: 'error', message: `Heights: missing for this art (${what}) — ${BAKE_HEIGHTS_HINT}.` };
}
