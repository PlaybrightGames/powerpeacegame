/**
 * cellPaintStyle.ts — the colours the cell-painting tool draws with, shared by the panel's
 * swatches and the overlay on the planets so the two always agree.
 *
 * Terrain colours follow `BiomePlanet`'s terran palette, so a painted cell reads as the same kind
 * of ground the art shows. Owner colours are the nations' own: the host's choice, else the default.
 */
import type { TerrainType } from '../lib/terrain';
import { DELETED_CELL, PLANET_TERRAINS, type CellTerrain } from '../lib/cellLabels';
import { nationColors } from '../styleConstants';

export const TERRAIN_SWATCH: Record<TerrainType, string> = {
  ocean: '#1f4d6b',
  plain: '#669e52',
  forest: '#2b6633',
  desert: '#d1b870',
  hill: '#857f52',
  mountain: '#808087',
  snow: '#f2f5fa',
  swamp: '#576b47',
  space: '#080d14',
};

/**
 * A deleted cell on the painting overlay: a strong red, so the host can see what they removed and
 * paint it back. Players never see it — the cell is simply not on their board.
 */
export const DELETED_SWATCH = '#c0262d';

/** The overlay colour for any terrain label, deleted included. */
export function cellSwatch(terrain: CellTerrain): string {
  return terrain === DELETED_CELL ? DELETED_SWATCH : TERRAIN_SWATCH[terrain];
}

export const TERRAIN_LABEL: Record<TerrainType, string> = {
  ocean: 'Water',
  plain: 'Plain',
  forest: 'Forest',
  desert: 'Desert',
  hill: 'Hill',
  mountain: 'Mountain',
  snow: 'Snow',
  swamp: 'Swamp',
  space: 'Space',
};

/** The terrains the tool offers, in the order the database lists them. */
export const PAINTABLE_TERRAINS: readonly TerrainType[] = PLANET_TERRAINS;

/** Unclaimed land on the owners layer: drawn faint, so claimed land stands out. */
export const UNCLAIMED_SWATCH = '#3b4552';

/** Every nation the owner brush offers, in id order. */
export const NATION_IDS: readonly string[] = Object.keys(nationColors).sort();

/** An owner's colour on the owners layer: the host's choice for that nation, else its default. */
export function ownerSwatch(owner: string | null, chosen?: Readonly<Record<string, string>>): string {
  if (!owner) return UNCLAIMED_SWATCH;
  return chosen?.[owner] ?? nationColors[owner] ?? UNCLAIMED_SWATCH;
}

/** "Saved", "Never saved", or the count of unsaved changes, in words. */
export function saveSummary(changes: number, everSaved: boolean): string {
  if (!everSaved) return changes > 0 ? `Not saved yet · ${changes} edited` : 'Not saved yet';
  if (changes === 0) return 'Saved';
  return `${changes} unsaved ${changes === 1 ? 'change' : 'changes'}`;
}
