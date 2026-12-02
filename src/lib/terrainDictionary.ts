/**
 * terrainDictionary.ts — the vertex-colour → terrain-TYPE map, and nearest-colour classification.
 *
 * Terrain type is authored in Blender as an invisible vertex-colour layer (`ART_SPEC.md` §3). The
 * bake samples that colour at each hex and maps it to a `TerrainType` here. Because glTF quantises
 * vertex colours (~8-bit) we classify by the NEAREST dictionary colour, never exact equality — so
 * paint with pure, well-separated colours.
 *
 * ⚠️ PLACEHOLDER palette: these RGBs are illustrative. The real paint-colour → type mapping is the
 * "type dictionary" still pending game-design; swap the values here when it's locked. Colours are
 * normalised floats 0..1 (three.js / glTF convention). Pure: no three.js, no React.
 */
import type { TerrainType } from './terrain';

/** An RGB colour, each channel a float in [0, 1]. */
export interface RGB {
  r: number;
  g: number;
  b: number;
}

/** One dictionary entry: the colour painted for a terrain type. */
export interface ColorType {
  type: TerrainType;
  color: RGB;
}

/** An ordered colour→type dictionary. */
export type ColorDictionary = readonly ColorType[];

/**
 * Placeholder palette — pure, well-separated colours per type. Replace with the real painted
 * colours when the type dictionary is locked. `space` won't appear on a planet mesh but is listed
 * for completeness.
 */
export const DEFAULT_TERRAIN_DICTIONARY: ColorDictionary = [
  { type: 'ocean', color: { r: 0, g: 0, b: 1 } },
  { type: 'plain', color: { r: 0, g: 1, b: 0 } },
  { type: 'forest', color: { r: 0, g: 0.4, b: 0 } },
  { type: 'desert', color: { r: 1, g: 0.85, b: 0.4 } },
  { type: 'hill', color: { r: 0.6, g: 0.5, b: 0.2 } },
  { type: 'mountain', color: { r: 0.5, g: 0.5, b: 0.5 } },
  { type: 'snow', color: { r: 1, g: 1, b: 1 } },
  { type: 'swamp', color: { r: 0.3, g: 0.35, b: 0.2 } },
  { type: 'space', color: { r: 0, g: 0, b: 0 } },
];

/** Squared Euclidean distance between two colours (cheaper than the root; ordering is identical). */
function colorDistanceSq(a: RGB, b: RGB): number {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return dr * dr + dg * dg + db * db;
}

/**
 * Classify a sampled colour to the nearest terrain type in `dictionary`. Robust to glTF colour
 * quantisation — a colour a little off its painted value still lands on the right type, as long as
 * the palette entries are well separated. Throws on an empty dictionary.
 */
export function classifyColor(
  color: RGB,
  dictionary: ColorDictionary = DEFAULT_TERRAIN_DICTIONARY,
): TerrainType {
  if (dictionary.length === 0) {
    throw new Error('terrainDictionary: dictionary is empty');
  }
  let best = dictionary[0];
  let bestDist = colorDistanceSq(color, best.color);
  for (let i = 1; i < dictionary.length; i++) {
    const d = colorDistanceSq(color, dictionary[i].color);
    if (d < bestDist) {
      bestDist = d;
      best = dictionary[i];
    }
  }
  return best.type;
}
