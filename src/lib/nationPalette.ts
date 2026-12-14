/**
 * nationPalette.ts — the colours a host can give a nation, and how a nation's colour is decided.
 *
 * Founder decision (2026-12-13): a CURATED palette, but a generous one. Every colour here is
 *   - readable as text on the game's dark panels (≥ 4.5:1, WCAG AA — the leaderboard writes nation
 *     names in their colour), and
 *   - clearly different from every other colour in the list (OKLab distance ≥ 0.07), so no two
 *     nations can end up looking alike.
 * Both properties are asserted in nationPalette.test.ts, so a colour added later that breaks
 * either one fails the build. The list was generated from evenly spaced hues and tones, keeping a
 * candidate only when it passed both checks.
 *
 * A nation's colour: the host's choice (`nation.piece_color`, shared through `nation_scores`) if
 * there is one, else the app's default for that nation (`styleConstants.nationColors`).
 */
import { nationColors } from '../styleConstants';

export interface PaletteColor {
  name: string;
  hex: string;
}

export const NATION_PALETTE: readonly PaletteColor[] = [
  { name: 'Deep Rose', hex: '#f1498d' },
  { name: 'Pale Rose', hex: '#ffc5d5' },
  { name: 'Deep Red', hex: '#f84b4e' },
  { name: 'Red', hex: '#ff8c76' },
  { name: 'Deep Coral', hex: '#e56806' },
  { name: 'Orange', hex: '#fa960b' },
  { name: 'Pale Orange', hex: '#fecd9f' },
  { name: 'Deep Amber', hex: '#c68206' },
  { name: 'Gold', hex: '#cfaf02' },
  { name: 'Deep Gold', hex: '#a19507' },
  { name: 'Soft Gold', hex: '#ceca95' },
  { name: 'Pale Gold', hex: '#e4dc7a' },
  { name: 'Lime', hex: '#a4c025' },
  { name: 'Deep Lime', hex: '#73a402' },
  { name: 'Olive', hex: '#8cb05b' },
  { name: 'Green', hex: '#65cc66' },
  { name: 'Pale Green', hex: '#a6eca5' },
  { name: 'Deep Jade', hex: '#08af5a' },
  { name: 'Soft Jade', hex: '#9bd6bf' },
  { name: 'Deep Teal', hex: '#0aaa8f' },
  { name: 'Teal', hex: '#01ceae' },
  { name: 'Pale Teal', hex: '#6cf1e0' },
  { name: 'Cyan', hex: '#07c7dc' },
  { name: 'Deep Sky', hex: '#09a3bf' },
  { name: 'Pale Sky', hex: '#9de4ff' },
  { name: 'Blue', hex: '#53bbfe' },
  { name: 'Deep Blue', hex: '#0797f7' },
  { name: 'Deep Iris', hex: '#6d86ff' },
  { name: 'Iris', hex: '#96acff' },
  { name: 'Pale Iris', hex: '#d5d2ff' },
  { name: 'Deep Violet', hex: '#a070fe' },
  { name: 'Violet', hex: '#c697ff' },
  { name: 'Deep Orchid', hex: '#c85de0' },
  { name: 'Soft Orchid', hex: '#c388d0' },
  { name: 'Orchid', hex: '#ea86e7' },
  { name: 'Rose', hex: '#ff83ad' },
  { name: 'White', hex: '#ffffff' },
  { name: 'Silver', hex: '#bfc5ce' },
];

/**
 * The leaderboard's highlight for YOUR nation's row. Dark enough that every palette colour stays
 * readable on it (the old `darkgreen` failed for 51 of 64 nation colours); the row's green border
 * still says "this is you".
 */
export const OWN_ROW_BACKGROUND = '#0c2316';

/** Neutral tint for a piece or row with no known nation. */
export const NO_NATION_COLOR = '#888888';

/** The host's chosen colours, by nation id. A nation without a choice is simply absent. */
export type ChosenColors = Readonly<Record<string, string>>;

/** Pull the chosen colours out of the shared `nation_scores` rows. */
export function chosenColorsFrom(
  rows: readonly { id: string; piece_color?: string | null }[] | null | undefined,
): ChosenColors {
  const out: Record<string, string> = {};
  for (const r of rows ?? []) if (r.piece_color) out[r.id] = r.piece_color;
  return out;
}

/** A nation's colour: the host's choice, else the app's default, else neutral. */
export function nationColor(nationId: string | null | undefined, chosen?: ChosenColors): string {
  if (!nationId) return NO_NATION_COLOR;
  return chosen?.[nationId] || nationColors[nationId] || NO_NATION_COLOR;
}

/** The palette entry for a colour, if it is one (case-insensitive). */
export function paletteEntry(hex: string | null | undefined): PaletteColor | null {
  if (!hex) return null;
  const h = hex.toLowerCase();
  return NATION_PALETTE.find((c) => c.hex === h) ?? null;
}

/** Which OTHER nation has already chosen this colour, if any. */
export function colorTakenBy(hex: string, chosen: ChosenColors, exceptNationId: string): string | null {
  const h = hex.toLowerCase();
  for (const [id, c] of Object.entries(chosen)) {
    if (id !== exceptNationId && c.toLowerCase() === h) return id;
  }
  return null;
}

// ── Colour maths (used by the tests that hold the palette to its promises) ────

function channelToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function rgbOf(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}

/** WCAG relative luminance. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map(channelToLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Perceptual distance in OKLab; about 0.02 is the smallest difference people notice. */
export function colorDistance(a: string, b: string): number {
  const lab = (hex: string) => {
    const [r, g, bl] = rgbOf(hex).map(channelToLinear);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
