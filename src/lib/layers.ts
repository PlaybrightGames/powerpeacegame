/**
 * layers.ts — the discrete VERTICAL axis of the stacked-hex board.
 *
 * Locked model (see `ART_SPEC.md` §3): the whole board is stacked hex — a position
 * is `(q, r, layer)` everywhere, on planets AND in the space between them. Height is
 * **quantized into integer layers**, never a continuous float, and **changing layer
 * costs travel points everywhere** (climb up costs more than descent).
 *
 * This file owns that vertical axis as pure math:
 *   - snap a raw world-Y height (e.g. from the raycast bake) to a discrete `layer`,
 *   - convert a `layer` back to a world-Y height for rendering/seating,
 *   - price a vertical move between two layers.
 *
 * The actual NUMBERS (layer size, climb/descent cost) are game-design tuning and live
 * in `./tuning.ts` — nothing is hardcoded here; every function takes its parameters.
 * Pure: no React, no three.js, no `Date.now()`.
 */

/** How a fractional height maps onto an integer layer index. */
export type RoundingMode = 'round' | 'floor' | 'ceil';

/**
 * Snap a continuous world-Y height to its discrete integer layer index.
 *
 * This is the "stacked hex" rounding step of the bake pipeline: the downward raycast
 * returns an exact float height, and this collapses it into a clean vertical interval.
 *
 * @param heightY   world-Y height (datum / sea level = 0; may be negative for valleys).
 * @param layerSize world-Y units per layer (> 0). One layer is `layerSize` tall.
 * @param mode      rounding rule; `round` (nearest) by default.
 */
export function heightToLayer(
  heightY: number,
  layerSize: number,
  mode: RoundingMode = 'round',
): number {
  if (!(layerSize > 0)) {
    throw new Error(`layers: layerSize must be > 0, got ${layerSize}`);
  }
  const raw = heightY / layerSize;
  switch (mode) {
    case 'floor':
      return Math.floor(raw);
    case 'ceil':
      return Math.ceil(raw);
    case 'round':
    default:
      return Math.round(raw);
  }
}

/**
 * World-Y height at the base of a given layer index — the inverse of
 * {@link heightToLayer} at layer boundaries. Used to seat a piece / draw a cell at
 * its layer.
 */
export function layerToHeight(layer: number, layerSize: number): number {
  return layer * layerSize;
}

/**
 * Number of distinct layers spanning `[minY, maxY]` at `layerSize` (inclusive of both
 * ends). Useful for sizing the travel space's altitude column or a planet's tier count
 * once the art's real height range is known. Returns 0 for an inverted/empty range.
 */
export function layerCount(minY: number, maxY: number, layerSize: number): number {
  if (!(layerSize > 0)) {
    throw new Error(`layers: layerSize must be > 0, got ${layerSize}`);
  }
  // Classify both ends with the same rounding heightToLayer uses, so the count agrees
  // with which layer any given height actually resolves to (a range inside one layer
  // counts as 1, not 2).
  const lo = heightToLayer(minY, layerSize);
  const hi = heightToLayer(maxY, layerSize);
  return hi < lo ? 0 : hi - lo + 1;
}

/** The two per-layer vertical-move prices. Values come from `./tuning.ts`. */
export interface VerticalCost {
  /** Travel-point cost per layer ASCENDED. */
  climbPerLayer: number;
  /** Travel-point cost per layer DESCENDED. */
  descentPerLayer: number;
}

/**
 * Travel-point cost of moving from `fromLayer` to `toLayer`.
 *
 * Asymmetric by design (climbing costs, descent is free by default): a net ascent is priced at
 * `climbPerLayer` per layer, a net descent at `descentPerLayer` per layer (0 in the game default,
 * so descents add nothing), and staying level is free. Supports any non-negative rates.
 */
export function verticalStepCost(
  fromLayer: number,
  toLayer: number,
  cost: VerticalCost,
): number {
  const delta = toLayer - fromLayer;
  return delta >= 0
    ? delta * cost.climbPerLayer
    : -delta * cost.descentPerLayer;
}
