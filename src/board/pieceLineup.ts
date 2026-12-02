/**
 * pieceLineup.ts — what the piece lineup (`/piece-demo`) shows, and what it is still missing.
 *
 * Two questions, both pure, both about the gap between the DB's list of things that can stand on
 * the board and the art the pack actually ships:
 *
 *   • {@link lineup} — the pieces to draw, **one per distinct piece of art**. Nine units share one
 *     in-house blockout, and nine copies of it read as nine finished pieces: "for the flyers,
 *     please don't just repeat the same art as we need to actually see we have and dont have"
 *     (founder, 2026-12-02). So art is grouped by `asset_ref` and the units that share it are
 *     named on the one entry.
 *   • {@link missingArt} — every type key with **no** art, and separately every key whose art is
 *     only a placeholder we made ourselves. The second tier exists because a placeholder is not a
 *     piece: it keeps the board working and still has to be drawn by the artist.
 *
 * No React, no three.js, no I/O — the manifest and the DB key list come in as plain data.
 */
import type { AssetCategory, AssetEntry, PackManifest } from '../lib/assetResolver';

/** The categories the lineup draws, in the order they appear. */
export const LINEUP_CATEGORIES: readonly AssetCategory[] = [
  'unit_types',
  'facility_types',
  'settlement_types',
];

/** A type key as the database holds it: Title-Case primary key, plus which table it came from. */
export interface TypeKey {
  category: AssetCategory;
  key: string;
}

/** Everything the lineup's label says about one piece of art. */
export interface PieceFacts {
  /** The DB primary key of the first type that uses this art. */
  key: string;
  /** Heading for the label — the art's own name when several types share it. */
  label: string;
  category: AssetCategory;
  assetRef: string;
  /** ISO date the art landed, or null when the manifest does not say. */
  added: string | null;
  /** Who made it: `artist` authored, `in_house` a placeholder of ours. */
  source: 'artist' | 'in_house' | null;
  /** Does the art carry the `#CCCCCC` team-colour marker (`teamColor.ts`)? */
  teamColor: boolean;
  /** How much of the piece the marker covers, in words — or why there is none. */
  teamColorNote: string | null;
  /** Other DB keys drawn with this same art; empty for a piece of its own. */
  sharedWith: string[];
}

/** `pieces/placeholder_craft` → `Placeholder craft`. Used when one art serves many type keys. */
export function artName(assetRef: string): string {
  const leaf = assetRef.split('/').pop() ?? assetRef;
  const words = leaf.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function facts(category: AssetCategory, entry: AssetEntry): PieceFacts {
  return {
    key: entry.key,
    label: String(entry.display_name ?? entry.key),
    category,
    assetRef: entry.asset_ref,
    added: typeof entry.added === 'string' ? entry.added : null,
    source: entry.source === 'artist' || entry.source === 'in_house' ? entry.source : null,
    teamColor: entry.team_color === true,
    teamColorNote: typeof entry.team_color_note === 'string' ? entry.team_color_note : null,
    sharedWith: [],
  };
}

/**
 * One entry per distinct `asset_ref` the pack declares, in manifest order.
 *
 * The first type key to claim an `asset_ref` represents it; the rest are listed in `sharedWith`
 * and the label switches to the ART's name, because calling the shared blockout "Transport"
 * implies the Transport has been drawn.
 */
export function lineup(manifest: PackManifest | null): PieceFacts[] {
  if (!manifest) return [];
  const byRef = new Map<string, PieceFacts>();
  for (const category of LINEUP_CATEGORIES) {
    for (const entry of manifest[category] ?? []) {
      if (!entry || typeof entry.asset_ref !== 'string' || typeof entry.key !== 'string') continue;
      const seen = byRef.get(entry.asset_ref);
      if (seen) {
        seen.sharedWith.push(entry.key);
        seen.label = artName(entry.asset_ref);
      } else {
        byRef.set(entry.asset_ref, facts(category, entry));
      }
    }
  }
  return [...byRef.values()];
}

/** What the pack still owes the board. */
export interface MissingReport {
  /** Type keys with no art at all — the board draws its magenta fallback for these. */
  none: TypeKey[];
  /** Type keys whose only art is a placeholder we made in-house. */
  placeholder: TypeKey[];
}

/**
 * Compare the DB's type keys against the pack.
 *
 * `known` is every row of `unit_types` / `facility_types` / `settlement_types`, so this list stays
 * true as the game grows: a type added to the DB shows up as missing art without anyone editing a
 * list by hand.
 */
export function missingArt(
  manifest: PackManifest | null,
  known: readonly TypeKey[],
): MissingReport {
  const none: TypeKey[] = [];
  const placeholder: TypeKey[] = [];
  for (const want of known) {
    const entry = (manifest?.[want.category] ?? []).find(
      (e) => e && e.key === want.key && typeof e.asset_ref === 'string',
    );
    if (!entry) none.push(want);
    else if (entry.source === 'in_house') placeholder.push(want);
  }
  return { none, placeholder };
}
