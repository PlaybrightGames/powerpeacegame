/**
 * tuning.ts — the ONE place game-design numbers live.
 *
 * Every cost, speed, and quantization constant the movement/terrain model needs is gathered
 * here so game-design can tune the game WITHOUT touching logic, and so nothing is hardcoded
 * across the lib. The pure functions in `./layers.ts` and `./cost.ts` take these as params.
 *
 * COST MODEL (decided with the founder): travel cost is enforced by (1) each piece's SPEED
 * budget per interval and (2) ELEVATION (climb/descent). Terrain type is NOT a universal
 * per-hex toll — its horizontal `surcharge` is applied **only where needed** (difficult flat
 * terrain), and is 0 everywhere else. A mountain costs via elevation, not a surcharge (no
 * double-charging). Flyers ignore ground terrain/elevation and pay distance + their own
 * altitude changes (see `./cost.ts`).
 *
 * ⚠️ STATUS: only the vertical cost is LOCKED (climb +1 / descent +0.5, `ART_SPEC.md` §3).
 * Everything else is a sensible PLACEHOLDER pending sign-off, marked `TUNE:`. The tables are
 * keyed by the placeholder `TerrainType` / string piece types; final keys come from the type
 * dictionary and the piece-type list, both pending.
 */
import type { RoundingMode, VerticalCost } from './layers';
import type { Domain, TerrainType } from './terrain';

/** All game-design-tunable movement/terrain numbers, in one object. */
export interface MovementTuning {
  /** LOCKED (§3): per-layer vertical move price. */
  vertical: VerticalCost;
  /** TUNE: world-Y units per vertical layer — sets how many layers a height range yields. */
  layerSize: number;
  /** TUNE: how a raw raycast height snaps to a layer. */
  layerRounding: RoundingMode;
  /** TUNE: hex cell "radius" in world units (~0.5 tentative, kept flexible). */
  hexCellSize: number;
  /** TUNE: base cost to move one hex horizontally (pure distance). The "1 step" unit. */
  hexStepCost: number;
  /**
   * TUNE: the most layers a single hex step may climb or descend. Units progress one layer at a
   * time, so an adjacency steeper than this is a **cliff — impassable** (you route around it). 1
   * by default.
   */
  maxStepLayers: number;
  /**
   * TUNE: EXTRA horizontal cost for difficult terrain, applied ONLY where listed. Any type
   * not present adds 0 — terrain is not a universal toll. Do NOT add elevation-driven types
   * (mountain/hill) here; their cost comes from layers, not a surcharge.
   */
  terrainSurcharge: Partial<Record<TerrainType, number>>;
  /** TUNE: which terrain types each domain may enter. Air may enter anything. */
  passability: Record<Domain, readonly TerrainType[]>;
  // NOTE: per-unit SPEED and DOMAIN are NOT here — they are DB-owned, per `unit_types`
  // (`speed` column already exists; `domain` needs adding — see `UnitTypeStats` in `./cost.ts`).
  // The lib reads them per unit type; it never hardcodes them.
}

/**
 * Default tuning. Vertical cost is the locked model; the rest are sensible placeholders,
 * chosen to demonstrate the cost philosophy (surcharge only on flat difficult terrain,
 * elevation carries mountains, air is fastest and toll-free over ground).
 */
export const DEFAULT_TUNING: MovementTuning = {
  vertical: { climbPerLayer: 1, descentPerLayer: 0 }, // climbing costs, descent is free (founder) → all costs integer
  layerSize: 1, // TUNE
  layerRounding: 'round', // TUNE
  hexCellSize: 0.5, // TUNE (tentative)
  hexStepCost: 1, // TUNE — one hex = one unit of the speed budget
  maxStepLayers: 1, // TUNE — one layer at a time; steeper adjacencies are cliffs
  terrainSurcharge: {
    // TUNE — only flat-but-slow terrain. mountain/hill intentionally absent (elevation pays).
    forest: 1,
    swamp: 2,
  },
  passability: {
    // TUNE — surface stays on land, sea stays on water, air (every flyer) goes anywhere.
    surface: ['plain', 'forest', 'desert', 'hill', 'mountain', 'snow', 'swamp'],
    sea: ['ocean'],
    air: ['ocean', 'plain', 'forest', 'desert', 'hill', 'mountain', 'snow', 'swamp', 'space'],
  },
  // per-unit speed/domain intentionally omitted — see the NOTE on MovementTuning.
};
