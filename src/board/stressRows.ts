/**
 * stressRows.ts — synthetic `board_pieces` rows for MEASURING render cost. Dev-only.
 *
 * The question this exists to answer: the live board carries 19 pieces, but a real game is
 * ~50 pieces per planet. Does the board still hold 60 fps, and where does it break? Estimating
 * that from file sizes is guesswork — GPU cost is not linear in anything you can read off disk —
 * so this fabricates a realistic piece load and lets the real renderer tell us.
 *
 * It injects rows at the ONE seam where DB rows become drawable pieces (`Board.tsx`'s
 * `boardPieces(...)` call), so everything downstream is the production path: `ArtPlanet`,
 * `<Clone>`, the team-colour shader, the spin, the click handling. A lookalike scene would
 * measure the lookalike.
 *
 * NOTHING here touches the database. The rows exist for the lifetime of the page and are
 * appended only when `?stress=<n>` is in the URL AND the build is a dev build, so there is no
 * path by which this reaches a player.
 */
import type { BoardPieceRow } from './livePieces';

/**
 * Axial coordinates spiralling out from the origin, `count` long.
 *
 * Pieces have to land INSIDE a planet's disc or the tile drops them before they draw (`tileAt`
 * returns undefined off the disc) — and a stress test that silently draws nothing is worse than
 * no stress test. A spiral guarantees the cells are contiguous and centred: at the board's cell
 * (`DEFAULT_HEX_CELL_SIZE`) and world radius 25 the disc is `hexRadiusCells()` rings — 15, 721 cells
 * — so a spiral of up to that many cells is on the planet.
 */
export function hexSpiral(count: number): Array<{ q: number; r: number }> {
  const out: Array<{ q: number; r: number }> = [];
  if (count <= 0) return out;
  out.push({ q: 0, r: 0 });
  // Flat-top axial directions.
  const dirs = [
    [1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1],
  ] as const;
  for (let ring = 1; out.length < count; ring++) {
    // Walk to the ring's start, then round it.
    let q = -ring;
    let r = ring;
    for (const [dq, dr] of dirs) {
      for (let step = 0; step < ring; step++) {
        if (out.length >= count) return out;
        out.push({ q, r });
        q += dq;
        r += dr;
      }
    }
  }
  return out;
}

/**
 * A representative spread of art-bearing piece types.
 *
 * Deliberately NOT the heaviest assets: a board where every building is an oil well is not the
 * board anyone will play, and tuning against it would overstate the problem. This is the mix a
 * mature nation plausibly has — factories at every tier, power, farming, a settlement, vehicles.
 * `Oil Refinery` is excluded here and offered separately, because at 60.9 MB it is the one asset
 * that changes the answer on its own and deserves its own measurement rather than being averaged in.
 */
export const STRESS_MIX: readonly { kind: string; type_key: string }[] = [
  { kind: 'facility', type_key: 'Tier I Factory' },
  { kind: 'facility', type_key: 'Tier II Factory' },
  { kind: 'facility', type_key: 'Tier III Factory' },
  { kind: 'facility', type_key: 'Tier IV Factory' },
  { kind: 'facility', type_key: 'Coal Power Plant' },
  { kind: 'facility', type_key: 'Gas Power Plant' },
  { kind: 'facility', type_key: 'Hydro Power Plant' },
  { kind: 'facility', type_key: 'Nuclear Power Plant' },
  { kind: 'facility', type_key: 'Military Base' },
  { kind: 'facility', type_key: 'Barn' },
  { kind: 'facility', type_key: 'Crop Field' },
  { kind: 'settlement', type_key: 'City' },
  { kind: 'settlement', type_key: 'Town' },
  { kind: 'unit', type_key: 'Truck' },
];

/** The same mix plus the one asset heavy enough to change the verdict by itself. */
export const STRESS_MIX_HEAVY: readonly { kind: string; type_key: string }[] = [
  ...STRESS_MIX,
  { kind: 'facility', type_key: 'Oil Refinery' },
  { kind: 'facility', type_key: 'Oil Well' },
  { kind: 'facility', type_key: 'Natural Gas Well' },
  { kind: 'unit', type_key: 'Space Carrier' },
];

export interface StressOptions {
  /** Planet ids to populate — take these from the live `planets` rows so slots resolve. */
  planetIds: readonly string[];
  /** Pieces per planet. */
  perPlanet: number;
  /** Nation ids to spread ownership across, so the team-colour shader runs per nation. */
  nations: readonly string[];
  /** Which type mix to cycle through. */
  mix?: readonly { kind: string; type_key: string }[];
}

/**
 * Build `perPlanet` synthetic rows for every planet id given.
 *
 * Ids start at a large negative number so they can never collide with a real row's id, which
 * keeps React keys stable and makes a stray stress piece obvious in a screenshot or a log.
 */
export function stressRows({
  planetIds,
  perPlanet,
  nations,
  mix = STRESS_MIX,
}: StressOptions): BoardPieceRow[] {
  if (perPlanet <= 0 || planetIds.length === 0 || mix.length === 0) return [];
  const cells = hexSpiral(perPlanet);
  const rows: BoardPieceRow[] = [];
  let id = -1_000_000;
  for (const planet_id of planetIds) {
    cells.forEach((cell, i) => {
      const t = mix[i % mix.length];
      rows.push({
        kind: t.kind,
        id: id--,
        nation: nations.length ? nations[i % nations.length] : null,
        type_key: t.type_key,
        planet_id,
        q: cell.q,
        r: cell.r,
        layer: 0,
        route: null,
      });
    });
  }
  return rows;
}

/** `?stress=<n>` from a hash route's query, or 0. Returns 0 outside a dev build. */
export function stressCountFromUrl(href: string, isDev: boolean): number {
  if (!isDev) return 0;
  // Hash routing puts the query after the '#', so URLSearchParams on `search` misses it.
  const q = href.includes('?') ? href.slice(href.indexOf('?') + 1) : '';
  const n = Number(new URLSearchParams(q).get('stress'));
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 400) : 0;
}

/** Whether `?heavy=1` asked for the mix that includes Oil Refinery. */
export function stressHeavyFromUrl(href: string): boolean {
  const q = href.includes('?') ? href.slice(href.indexOf('?') + 1) : '';
  return new URLSearchParams(q).get('heavy') === '1';
}
