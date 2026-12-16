/**
 * boardPlanets.ts — the ONE definition of how the board turns a slot into a planet, shared by the
 * board (`Board.tsx`), the heights step of art processing (`tools/bake-heights.ts`) and the CI guard
 * that keeps the database's heights in step with the art (`src/board/shippedHeights.test.ts`).
 *
 * Founder, 2026-12-16: "we have to auto save these. as soon as new planet art is given, this should
 * be a step in processing it. dont rely on host." The heights the server judges line of sight by
 * are therefore computed OFFLINE from exactly what the board would compute — which only stays true
 * if there is one copy of "what the board computes". This is it.
 *
 * Pure: no React, no three.js, no I/O.
 */
import { generatePlanet, type GeneratedPlanet } from './generatePlanet';
import { fieldPlanet, loadPlanetField, type FieldPlanetOptions } from './planetField';
import { DEFAULT_HEX_CELL_SIZE, PLANET_WORLD_RADIUS, planetParams } from './planetPresets';
import type { PlanetMap } from './mapData';

/** The board's four slots (2×2). */
export const BOARD_SLOTS: readonly number[] = [0, 1, 2, 3];

/** The moon's slot: its procedural stand-in is barren ('lunar'). */
export const MOON_SLOT = 3;

/** How every baked field is built for the board: the locked r=25 datum, the board's hex grid. */
export const BOARD_FIELD_OPTIONS: Readonly<FieldPlanetOptions> = {
  worldRadius: PLANET_WORLD_RADIUS,
  cellSize: DEFAULT_HEX_CELL_SIZE,
};

/** A slot's procedural planet, exactly as the board generates it. */
export function proceduralBoardPlanet(slot: number): GeneratedPlanet {
  return generatePlanet(planetParams(slot + 1, slot === MOON_SLOT ? 'lunar' : 'terran', DEFAULT_HEX_CELL_SIZE));
}

/** A baked `<key>.field.json` (already parsed), exactly as the board builds it. */
export function bakedBoardPlanet(raw: unknown): GeneratedPlanet {
  return fieldPlanet(loadPlanetField(raw), BOARD_FIELD_OPTIONS);
}

/** The map the board's rules read for a slot, before painted labels. */
export function boardComputedMap(planet: GeneratedPlanet, slot: number): PlanetMap {
  return planet.toMapData(`p${slot}`);
}
