/**
 * cost.ts — the per-move travel-point cost of a single hex step.
 *
 * Ties the pieces together under the decided model (`ART_SPEC.md` §3, `./tuning.ts`):
 *   cost = distance (one hex) + terrain surcharge (only where needed) + elevation (climb/descent)
 *
 * with two domain rules:
 *   - **air** pieces fly over the ground: they pay distance + their OWN altitude-layer change,
 *     and NEVER a ground-terrain surcharge (they're above it).
 *   - **surface / sea** pieces pay the terrain surcharge (if any) of the hex they enter, and
 *     the elevation change between their layers.
 *
 * Terrain type mostly governs PASSABILITY, not a graded toll: an impassable move costs
 * `Infinity`. Per-piece SPEED (the interval budget) is what bounds how far a unit travels;
 * that lives in `./tuning.ts` and is applied by the pathfinder (future), not here.
 *
 * Pure: takes plain numbers + the tuning object; no three.js, no React, no clock.
 */
import { verticalStepCost } from './layers';
import { isFlying, isWater, type Domain, type TerrainType } from './terrain';
import type { MovementTuning } from './tuning';

/** True when a piece in `domain` may enter a hex of `type`, per the passability table. */
export function canEnter(
  domain: Domain,
  type: TerrainType,
  tuning: MovementTuning,
): boolean {
  return tuning.passability[domain].includes(type);
}

/**
 * True when a piece in `domain` may COME TO REST on a hex of `type` — end a journey there, or be
 * left there when something blocks the way.
 *
 * Not the same question as {@link canEnter}, and the difference is only about flying. A truck and
 * a barge can stop anywhere they can go: water is impassable to one and land to the other, so
 * passability settles it. A flyer can cross ANYTHING — it has to, since the planets are mostly
 * ocean — but a plane parked on the sea is as wrong as a truck driving into it (founder,
 * 2026-11-29: flyers must not land on water "just like the trucks", while "boats/barges are ONLY
 * allowed on water").
 *
 * So: you may rest where your domain may go, except that nothing which flies may rest on water.
 */
export function canRest(
  domain: Domain,
  type: TerrainType,
  tuning: MovementTuning,
): boolean {
  return canEnter(domain, type, tuning) && !(isFlying(domain) && isWater(type));
}

/**
 * Travel-point cost for one hex step into a destination hex of terrain `toType`, moving from
 * `fromLayer` to `toLayer`, for a piece in `domain`.
 *
 * Returns `Infinity` for an impassable move — either the destination type is off-limits for the
 * domain, or the step is too steep (the layer change exceeds `maxStepLayers`; units climb/descend
 * one layer at a time, so a bigger drop is a cliff to route around). The pathfinder treats
 * `Infinity` as "no edge". Otherwise:
 *   - `hexStepCost` for the horizontal move,
 *   - plus the terrain surcharge of `toType` — skipped for `air`, and 0 for any type without
 *     an entry (terrain is not a universal toll),
 *   - plus the vertical cost of the layer change (climb dearer than descent).
 */
export function stepCost(
  fromLayer: number,
  toLayer: number,
  toType: TerrainType,
  domain: Domain,
  tuning: MovementTuning,
): number {
  if (!canEnter(domain, toType, tuning)) return Infinity;
  if (Math.abs(toLayer - fromLayer) > tuning.maxStepLayers) return Infinity; // too steep — a cliff
  const horizontal = tuning.hexStepCost;
  // Flyers (air AND space, identically) skip the ground-terrain surcharge — they're above it.
  const surcharge = isFlying(domain) ? 0 : tuning.terrainSurcharge[toType] ?? 0;
  const vertical = verticalStepCost(fromLayer, toLayer, tuning.vertical);
  return horizontal + surcharge + vertical;
}

/**
 * Movement stats for one unit type. These are **DB-owned** (`unit_types`), not lib constants:
 *   - `speed` already exists as a column (`unit_types.speed`),
 *   - `domain` (surface/sea/air) is **not yet a column** — it needs adding, unless the existing
 *     `unit_types.class` is repurposed for it (confirm + lock values before any DB insert).
 * The lib consumes a unit type's stats; it never hardcodes per-unit speeds or domains. Load these
 * from the `unit_types` rows for the real unit types (Worker, ICBM, Cruise Missile, …).
 */
export interface UnitTypeStats {
  /** Movement budget (travel points) per interval — `unit_types.speed`. */
  speed: number;
  /** Movement realm — decides passability and whether ground surcharge/elevation apply. */
  domain: Domain;
}

/** A unit type's movement budget (travel points) per interval — its "speed". */
export function movementBudget(stats: UnitTypeStats): number {
  return stats.speed;
}
