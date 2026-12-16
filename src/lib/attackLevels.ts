/**
 * attackLevels.ts — the two levels of a cell: the ground and the air (R3-6, R3-7).
 *
 * Founder, 2026-12-16: "for now there should be a fixed sky height that all flyers share once they
 * are in the air, which should cost 1 in terms of attack range in ground to air shots, but 0 for air
 * to ground shots. This means we really only have 2 layers, ground and air. The only time a flyer
 * is in between is upon its initial ascent or upon its landing descent." A flyer in the air is not
 * in the same cell as the ground below it. Missiles: "If its target was the ground, then only hit
 * the ground level. If its target was something flying, it only hits the air level. Never both at
 * the same time." and "Missiles and ICBM's should not get charged for crossing the height layer."
 *
 * The server's twins are `board_unit_level` and the range check in `attack_cell`
 * (20261216106000_attack_levels.sql); `boardGeometry.parity.test.ts` holds {@link unitLevel} to
 * `board_unit_level`. Pure: no React, no I/O.
 */

/** A level of a cell. */
export type AttackLevel = 'ground' | 'air';

/** A step of a route, as far as the level rule reads it: its planet (null = open space) and the "a" mid-air mark. */
export interface LevelStep {
  p?: string | null;
  a?: boolean;
}

/** What decides a unit's level. */
export interface LevelFacts {
  /** Its type's domain ('air' for every flyer). */
  domain: string | null | undefined;
  /** Drawn over a cell of open space (or over no cell, between planets). */
  inOpenSpace: boolean;
  /** On a journey right now — climbing, cruising or coming down. */
  moving: boolean;
  /** Its route when it is HELD (paused: no departure, no arrival), else null. */
  heldRoute: readonly LevelStep[] | null | undefined;
}

/**
 * The level a unit is at (`board_unit_level`):
 *   - in open space: the air (open space is all air);
 *   - a unit that is not a flyer: the ground, even on the move;
 *   - a flyer on a journey: the air — its ascent and descent included (DEFAULT: those are the only
 *     times it is "in between", and it is moving);
 *   - a flyer held mid-air (a paused flight whose first step carries "a", or is in open space): the air;
 *   - a flyer that has landed: the ground.
 * Facilities and settlements always stand on the ground.
 */
export function unitLevel(f: LevelFacts): AttackLevel {
  if (f.inOpenSpace) return 'air';
  if (f.domain !== 'air') return 'ground';
  if (f.moving) return 'air';
  const held = f.heldRoute;
  if (held && held.length >= 2 && held[0] && (held[0].a === true || held[0].p === null)) return 'air';
  return 'ground';
}

/**
 * How many more cells of reach a GUN attack (`attack_cell`) needs for its level: 1 from the ground
 * into the air, else 0 (air to ground and air to air cost nothing more). Missiles never pay it (R3-7).
 */
export function gunLevelCost(attacker: AttackLevel, target: AttackLevel): 0 | 1 {
  return target === 'air' && attacker !== 'air' ? 1 : 0;
}

/** Said with a range when the extra cell applies — the server's words. */
export const AIR_COST_NOTE = '; aiming at the air costs 1 more';

/** The level an attack or strike at a cell really aims at: open space has only the air. */
export function effectiveLevel(planetId: string | null, level: AttackLevel | null | undefined): AttackLevel {
  return planetId === null ? 'air' : level ?? 'ground';
}

/**
 * A cell at a level, in words — never its coordinates (founder): "a cell on Acra", "the air above a
 * cell on Acra", "a cell of open space".
 */
export function levelCellPhrase(planetName: string | null, level: AttackLevel): string {
  if (planetName === null) return 'a cell of open space';
  return level === 'air' ? `the air above a cell on ${planetName}` : `a cell on ${planetName}`;
}
