/**
 * planetPresets.ts — the ONE place a planet's generation params live, so the board render, the
 * `.glb` export, and the bake all produce the SAME world (see == play == bake).
 *
 * TWO SEPARATE, INDEPENDENT things (they were wrongly coupled before):
 *   1. The PLANET is a fixed physical body — datum **radius 25** world units (ART_SPEC §2,
 *      boardGeometry.planetRadius). Its size never changes.
 *   2. The HEX GRID laid over it is a free, adjustable knob — `hexCellSize` (world units per hex).
 *      Change it to make the movement grid finer or coarser; the planet stays radius 25. The cell
 *      COUNT is DERIVED from the fixed radius ÷ the chosen cell size, never the other way round.
 *
 * Terrain is defined in WORLD units (1 elevation unit = 1 world-Y, ART_SPEC §2), so the feature
 * scale and mountain height are independent of the hex resolution too. Values are placeholders
 * pending the founder's terrain dictionary; centralising them keeps every consumer in lock-step.
 */
import type { PlanetParams } from './generatePlanet';
import type { BiomeProfile } from './biome';
import type { Layout } from './hex';

/** Planet datum radius in world units — LOCKED (ART_SPEC §2 / boardGeometry.planetRadius). */
export const PLANET_WORLD_RADIUS = 25;

/** World-Y units per vertical gameplay layer at bake time. */
export const PLANET_LAYER_SIZE = 1;

/**
 * Default hex cell size (world units) — the adjustable grid knob. Smaller = finer grid.
 *
 * 1.125 since 2026-12-24 (founder: "we need to decrease the cell size by 25%"), from 1.5: a planet
 * is 15 rings (721 cells) instead of 11 (397). The server holds the same number in
 * `public.board_cell_size()` (migration 20261225051818) — change both together, never one.
 */
export const DEFAULT_HEX_CELL_SIZE = 1.125;

/**
 * The cell the piece art's ONE scale was set against (`pieceScale.ts`), and the cell every
 * world-unit spacing tuned to a piece's size (crowds, groups, bursts) was measured at. Pieces shrink
 * with the cells (founder, 2026-12-24), so those all scale by {@link CELL_SCALE}.
 */
export const ART_REFERENCE_CELL_SIZE = 1.5;

/** How much smaller the board's cell is than {@link ART_REFERENCE_CELL_SIZE}: 0.75. */
export const CELL_SCALE = DEFAULT_HEX_CELL_SIZE / ART_REFERENCE_CELL_SIZE;

/** The hex layout for a given cell size (flat-top). Orientation is fixed; size is the knob. */
export function planetLayout(cellSize: number = DEFAULT_HEX_CELL_SIZE): Layout {
  return { orientation: 'flat', size: cellSize };
}

/**
 * Hex-disc radius IN CELLS needed to cover the fixed planet radius at a given cell size. Derived
 * from the planet (not the reverse), so changing the cell size re-tiles the SAME r=25 planet.
 * Flat-top centres step ~1.5·size along the axis, so cells ≈ worldRadius / (1.5·size).
 */
export function hexRadiusCells(
  cellSize: number = DEFAULT_HEX_CELL_SIZE,
  worldRadius: number = PLANET_WORLD_RADIUS,
): number {
  return Math.max(2, Math.round(worldRadius / (1.5 * cellSize)));
}

/**
 * Full generation params for one planet at the fixed r=25 size, gridded at `cellSize`.
 * `terran` worlds are ~80% land with interior water; `lunar` (the moon) is barren and waterless.
 */
export function planetParams(
  seed: number,
  profile: BiomeProfile = 'terran',
  cellSize: number = DEFAULT_HEX_CELL_SIZE,
): PlanetParams {
  return {
    radius: hexRadiusCells(cellSize),
    seed,
    // Mountains up to ~10 world-Y on a radius-25 disc (1:1 elevation, ART_SPEC §2).
    maxElevation: 10,
    // Sea level as a fraction of maxElevation; ~80% land with contrast (measured). Moon = no sea.
    seaLevel: profile === 'lunar' ? 0 : 0.34,
    layout: planetLayout(cellSize),
    // Feature wavelength in WORLD units (a few continents across a 50-diameter planet), fixed
    // regardless of the hex resolution so the grid knob never changes the terrain shape.
    noiseScale: 0.06,
    fbm: { octaves: 5, lacunarity: 2.0, gain: 0.5 },
    // Broad climate regions (world-scale), so biomes form coherent zones, not per-cell speckle.
    moistureScale: 0.05,
    temperatureScale: 0.04,
    // No island falloff → land runs to the rim (continents, not an island in a sea).
    islandFalloff: 0,
    // Open up real relief (deep valleys, tall peaks) instead of a flat pancake.
    reliefContrast: 1.7,
    profile,
  };
}
