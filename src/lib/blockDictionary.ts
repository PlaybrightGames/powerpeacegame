/**
 * blockDictionary.ts — Minecraft block name → terrain TYPE.
 *
 * The planet art is a Minecraft world exported one mesh per block type (`Stone`,
 * `Blue_Concrete`, `Stationary_Water`, …), so every surface already carries an
 * exact, discrete label. This maps that label to a {@link TerrainType}.
 *
 * It replaces the painted vertex-colour layer for this art, and is strictly
 * better where it applies: the name is an exact string, so classification is a
 * lookup rather than a nearest-colour match, with no quantisation error and no
 * requirement that the palette stay well separated. It is also the *only* signal
 * available — every material in these exports is white with a shared texture
 * atlas, so there is no per-block colour to sample without decoding UVs.
 *
 * The colour path in `./terrainDictionary.ts` stays for art that is painted
 * instead (our generated planets carry COLOR_0); the bake tries a block name
 * first and falls back to colour.
 *
 * ⚠️ DRAFT — pending founder review. The mapping below is a first pass, grouped
 * by the palette family each block belongs to and anchored to the type meanings
 * in `./terrain.ts`. These worlds are *painted*, not natural (Acra has 210
 * triangles of `Grass_Block` and 1.3M of `Brown_Wool`), so the concrete / wool /
 * terracotta colours ARE the terrain intent — which means these calls are the
 * founder's to make, not something derivable from the mesh.
 *
 * Pure: no three.js, no React.
 */
import type { TerrainType } from './terrain';

/** Block name → terrain type. Names are the exporter's, e.g. `Green_Terracotta`. */
export type BlockDictionary = Readonly<Record<string, TerrainType>>;

/**
 * Strip Blender's duplicate-name suffix: `Light_Terracotta.001` → `Light_Terracotta`.
 *
 * Blender appends `.001`, `.002`, … when a name collides on import, so the same
 * block can arrive under several names in one file — both Acra and Magister do
 * this. Without stripping, the duplicates read as unmapped blocks.
 *
 TWO suffixes have to come off, because the name is rewritten twice on its way in:
 *
 *   1. Blender's own counter, `Light_Terracotta.001`. `GLTFLoader` runs node names
 *      through `PropertyBinding.sanitizeNodeName`, which deletes `.` as a reserved
 *      animation-path character, so the bake actually sees `Light_Terracotta001`.
 *      Blender's counter is always three digits, which is why this doesn't eat a
 *      name that merely ends in a digit or two.
 *   2. three.js's own de-duplication, `Stationary_Water_1` — `GLTFParser` appends
 *      `_1`, `_2`, … when two nodes share a name after sanitising.
 *
 * Both are invisible in the `.glb` and only appear after loading, so neither shows
 * up when you inspect the file. Missing either one silently drops every affected
 * block: Magister's water arrives as `Stationary_Water_1`, and unstripped it typed
 * 634 samples as snow instead of ocean.
 */
export function normalizeBlockName(name: string): string {
  return name.trim().replace(/(?:\.?\d{3}|_\d+)$/, '');
}

/**
 * DRAFT block → type mapping, covering every block in `acra_test` and
 * `magister_test` (39 distinct names after suffix-stripping).
 *
 * Grouped by palette family. Where a family spans several types the split is by
 * shade — bright green reads as open ground, dark green as forest — which is the
 * assumption most likely to need correcting.
 */
export const DEFAULT_BLOCK_DICTIONARY: BlockDictionary = {
  // ── Water ──────────────────────────────────────────────────────────────────
  // Cyan is treated as shallows and folded into ocean; if shallow water ever
  // becomes its own type (different movement cost), it splits out here first.
  Stationary_Water: 'ocean',
  Blue_Concrete: 'ocean',
  Blue_Terracotta: 'ocean',
  Cyan_Concrete: 'ocean',
  Cyan_Terracotta: 'ocean',

  // ── Vegetation ─────────────────────────────────────────────────────────────
  // Lime (bright) → open ground; Green (deep) → forest.
  Grass_Block: 'plain',
  Moss_Block: 'plain',
  Lime_Wool: 'plain',
  Lime_Concrete: 'plain',
  Lime_Concrete_Powder: 'plain',
  Lime_Terracotta: 'plain',
  Green_Concrete: 'forest',
  Green_Concrete_Powder: 'forest',
  Green_Terracotta: 'forest',
  Podzol: 'forest',

  // ── Dry / arid ─────────────────────────────────────────────────────────────
  Sand: 'desert',
  Red_Sandstone: 'desert',
  Yellow_Concrete: 'desert',
  Yellow_Concrete_Powder: 'desert',
  Yellow_Terracotta: 'desert',
  Orange_Terracotta: 'desert',
  Light_Terracotta: 'desert',

  // ── Earth / rising ground ──────────────────────────────────────────────────
  // Brown is the bulk of Acra's surface (Brown_Wool alone is 14% of its mesh),
  // so whether it means `hill` or `plain` materially changes that whole world.
  Dirt: 'hill',
  Brown_Wool: 'hill',
  Brown_Concrete: 'hill',
  Brown_Concrete_Powder: 'hill',
  Brown_Terracotta: 'hill',
  Terracotta: 'hill',
  Clay: 'swamp',

  // ── Rock ───────────────────────────────────────────────────────────────────
  // Natural stones plus the grey concretes. `Stone` (32% of Acra) and
  // `Gray_Concrete` (37% of Magister) are almost certainly structural fill — the
  // raycast only ever reads the top surface, so they matter here only where they
  // actually break the surface as rock.
  Stone: 'mountain',
  Andesite: 'mountain',
  Diorite: 'mountain',
  Granite: 'mountain',
  Gravel: 'mountain',
  Gray_Concrete: 'mountain',
  Light_Concrete: 'mountain',
  Light_Concrete_Powder: 'mountain',

  // ── Snow / peaks ───────────────────────────────────────────────────────────
  White_Concrete: 'snow',
  White_Concrete_Powder: 'snow',
  White_Terracotta: 'snow',
};

/**
 * Classify a block name to a terrain type, or `null` when the dictionary does
 * not cover it.
 *
 * Returning `null` rather than a default is deliberate: an unmapped block should
 * be reported and mapped, not silently absorbed. Absorbing it is exactly how a
 * whole planet comes out one wrong type without anything failing.
 */
export function classifyBlock(
  name: string,
  dictionary: BlockDictionary = DEFAULT_BLOCK_DICTIONARY,
): TerrainType | null {
  // Exact match first, so a real block whose name happens to end in digits is never
  // mangled by the duplicate-suffix strip.
  const trimmed = name.trim();
  return dictionary[trimmed] ?? dictionary[normalizeBlockName(trimmed)] ?? null;
}
