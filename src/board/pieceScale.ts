/**
 * pieceScale.ts — the ONE scale every piece is drawn at on the board.
 *
 * The artist authors every piece to a shared scale, so the sizes in the files already say how big
 * things are relative to each other: a Tier IV factory is 128 units across because it is meant to be
 * that much bigger than a Tier I's 30. The board applies this single constant and nothing else — no
 * per-piece target size, no fitting a piece into its cell. Sizing pieces individually throws the
 * artist's proportions away (a per-tier width table once drew T4 at 1.3× a T1 instead of 4.3×, and
 * T3 shorter than T1), so do not reintroduce one: a piece that looks the wrong size at this scale is
 * an art issue to report, not something to correct here.
 *
 * The constant is the scale Magister is drawn at. Every planet slot on /board is ⌀50 world units
 * (`PLANET_WORLD_RADIUS` × 2) and Magister's terrain is 2112 authored units across; pieces stand on
 * that terrain, so drawing them at the same scale keeps them the size the artist drew them against
 * it.
 *
 * **The 2026-12-02 art is about half the size the old blockouts were** — the Tier IV factory went
 * from 128 authored units across (3.03 world units, exactly one hex cell corner to corner) to 64
 * (1.52, half a cell). The new batch is internally consistent, which is what matters here, so the
 * constant is deliberately UNCHANGED while the founder looks at it on /piece-demo: "keep the
 * original artist scale for now, let me see, and then we will adjust" (2026-12-02). Adjusting means
 * changing this one number, never a per-piece size.
 *
 * Known gap, not this number's fault: planets are still each fitted to ⌀50 regardless of their
 * authored size, so Zy (1200 across) is drawn at 50/1200 and pieces standing on it read at ~57% of
 * their intended size against its terrain. That resolves when planets move onto the shared scale too.
 *
 * Pure: no three.js, no React.
 */
import { CELL_SCALE, DEFAULT_HEX_CELL_SIZE, PLANET_WORLD_RADIUS } from '../lib/planetPresets';

/** Authored units across the reference planet's terrain (Magister, 2026-09-09 export). */
export const REFERENCE_PLANET_AUTHORED_DIAMETER = 2112;

/**
 * World units per authored unit, applied identically to every piece.
 *
 * Magister's scale, times {@link CELL_SCALE}: pieces shrink WITH the cells (founder, 2026-12-24 —
 * the cell went from 1.5 to 1.125 and every piece went 25% smaller, so a piece fills the same share
 * of its cell as before). Still ONE number for every piece.
 */
export const PIECE_WORLD_SCALE = ((PLANET_WORLD_RADIUS * 2) / REFERENCE_PLANET_AUTHORED_DIAMETER) * CELL_SCALE;

/**
 * The tallest piece the board draws, in AUTHORED units: the Capital (2026-12-26 art), whose
 * flagpole tops out at 143.04 — over the Bomber carrying an ICBM (136.43, its missile nearly upright
 * on its back) and the City (128.55).
 *
 * Measured from the shipped pack (`public/packs/base/pieces/*.glb`, every node transform applied),
 * not guessed — `pieceClearance.integration.test.ts` re-measures the pack and fails if new art
 * outgrows it, which is exactly how the City, the Bomber + ICBM and then the Capital were caught. A bomber is
 * a flyer, but it also stands on the ground between flights, and other craft must clear it there.
 * For scale: the City is 128.55, the Tier IV Factory 50.5, a Tier I 33.5, a truck 27.2.
 */
export const TALLEST_PIECE_AUTHORED_HEIGHT = 143.04;

/** That piece's drawn height, at the one scale every piece is drawn at. */
export const TALLEST_PIECE_WORLD_HEIGHT = TALLEST_PIECE_AUTHORED_HEIGHT * PIECE_WORLD_SCALE;

/**
 * The scale to draw a piece at on a planet whose hex cells are not the board's default size.
 *
 * The board tiles cells at `DEFAULT_HEX_CELL_SIZE` and draws every piece at `PIECE_WORLD_SCALE`.
 * The demo planets (`HeroPlanet`) tile much smaller cells — 0.4 against the board's 1.125 — so a
 * piece drawn at the raw constant there would be nearly four times its cell.
 *
 * This is NOT a per-piece size, which the founder's ruling forbids: it rescales the ONE constant
 * with the terrain under it, identically for every piece. The invariant it preserves is the one
 * gameplay cares about — `cellFill` returns the same fractions at any cell size, so a Tank that
 * covers 14% x 35% of a board cell covers 14% x 35% of a demo cell too.
 *
 * Pass the `Layout.size` the terrain was built with; the board itself needs no call, since
 * `PIECE_WORLD_SCALE` already is this at the default size.
 */
export function pieceScaleForCellSize(cellSize: number): number {
  return PIECE_WORLD_SCALE * (cellSize / DEFAULT_HEX_CELL_SIZE);
}

/**
 * How high a flyer cruises above the ground on its OWN planet, in world units.
 *
 * Set from the art, not by eye: "as long as it is higher than each mountain and building its fine"
 * (founder, 2026-11-29). Mountains look after themselves — the lift is measured from the ground
 * directly below, so a flight rises with the terrain it crosses. BUILDINGS do not: they stand on
 * that ground and have height of their own, and the tallest of them — the City — is 2.28 units of
 * it (3.04 before pieces shrank with the cells, 2026-12-24). An earlier 2.40 cruise flew a whisker UNDER the Tier IV Factory's roof.
 *
 * Three times the tallest piece (the Capital, 2026-12-26): founder, 2026-12-26 — flyers should fly
 * high enough that there is "a clear space vs ground", and chose an empty gap TWO buildings tall
 * between the top of the tallest piece and a flyer (it was 1.6×, a gap of 0.6 of a building). It
 * tracks the art: the number is derived, so new, taller art raises the cruise instead of flying
 * through it.
 *
 * Between planets is a different number (`FLIGHT_ALTITUDE`): nothing to clear out there, and the
 * board is six times wider, so the arc has to be bigger to read at all.
 */
export const AIR_CRUISE_ALTITUDE = TALLEST_PIECE_WORLD_HEIGHT * 3;

/**
 * The world-unit span of ONE board cell, in each axis.
 *
 * The board tiles FLAT-TOP hexes (`planetPresets.planetLayout`), which are not square: corner to
 * corner across X is `2·size`, flat to flat across Z is `√3·size` — 2.25 by 1.95 at the default cell
 * size. A piece judged against a single number is judged against the wrong one in one of the two
 * axes, which is how a piece that looks fine on a plan view ends up overhanging its neighbours.
 */
export function cellSpan(cellSize: number = DEFAULT_HEX_CELL_SIZE): { x: number; z: number } {
  return { x: 2 * cellSize, z: Math.sqrt(3) * cellSize };
}

/**
 * How much of its cell a piece fills, per axis, as a fraction — 1 means edge to edge, over 1 means
 * it overhangs into the neighbouring cells.
 *
 * Takes AUTHORED dimensions (what `FittedModel`'s `onMeasure` reports) and applies the one shared
 * scale itself, so a caller cannot accidentally compare authored units against world ones.
 */
export function cellFill(
  authored: { x: number; z: number },
  cellSize: number = DEFAULT_HEX_CELL_SIZE,
): { x: number; z: number; worst: number } {
  const span = cellSpan(cellSize);
  const x = (authored.x * PIECE_WORLD_SCALE) / span.x;
  const z = (authored.z * PIECE_WORLD_SCALE) / span.z;
  return { x, z, worst: Math.max(x, z) };
}

/**
 * How high a craft cruises BETWEEN the planets, in world units.
 *
 * Its own number, not `AIR_CRUISE_ALTITUDE`: there is nothing to clear out in open space, and the
 * board is six times wider than a planet, so the climb has to be bigger to read as a flight at all.
 * It must stay ABOVE the on-planet cruise, or a craft leaving for another planet would dip on the
 * way: a quarter over it (it was a fixed 6 while the cruise was about 4; the cruise rose to about
 * 7.6 on 2026-12-26, so this follows it, about 9.5).
 */
export const FLIGHT_ALTITUDE = AIR_CRUISE_ALTITUDE * 1.25;
