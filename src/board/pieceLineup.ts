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
 *   • {@link groupLineup} — those pieces arranged into families ("all factories together, all oil
 *     together", founder 2026-12-03), which is both the order they are drawn in and the order the
 *     viewer's next/previous arrows walk.
 *
 * No React, no three.js, no I/O — the manifest and the DB key list come in as plain data.
 */
import type { AssetCategory, AssetEntry, PackManifest } from '../lib/assetResolver';

/** The categories the lineup draws, in the order they appear. */
export const LINEUP_CATEGORIES: readonly AssetCategory[] = [
  'unit_types',
  'facility_types',
  'settlement_types',
  'loadouts',
];

/** A type key as the database holds it: Title-Case primary key, plus which table it came from. */
export interface TypeKey {
  category: AssetCategory;
  key: string;
  /**
   * Taken out of the current game (`facility_types.is_available = false`). A tabled type owes no
   * art for this playtest, so it is not listed as missing — founder, 2026-12-15.
   */
  tabled?: boolean;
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
  /**
   * The colour the art's `#FF0D00` resource marker takes for this type, or null. A mine's whole
   * identity on the board is this colour, so two types sharing one file but not one colour are two
   * different pieces to look at.
   */
  resourceColor: string | null;
  /** Other DB keys drawn with this same art; empty for a piece of its own. */
  sharedWith: string[];
}

/** `pieces/factory_t1` → `Factory t1`. Used when one art serves many type keys. */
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
    resourceColor: typeof entry.resource_color === 'string' ? entry.resource_color : null,
    sharedWith: [],
  };
}

/**
 * One entry per distinct piece of art the pack declares, in manifest order — an `asset_ref`, or
 * for art with a resource marker an `asset_ref` in one resource colour.
 *
 * The first type key to claim an `asset_ref` represents it; the rest are listed in `sharedWith`
 * and the label switches to the ART's name, because calling the shared blockout "Space Carrier"
 * implies the Space Carrier has been drawn.
 *
 * Mines are the exception that keeps their own entries: one Mine file serves every mine type, but
 * each type paints it a different resource colour, and the founder asked to see them all "so we
 * know they look right" (2026-12-15). Collapsed onto one card, twelve of the thirteen colours
 * could never be checked.
 */
export function lineup(manifest: PackManifest | null): PieceFacts[] {
  if (!manifest) return [];
  const byRef = new Map<string, PieceFacts>();
  for (const category of LINEUP_CATEGORIES) {
    for (const entry of manifest[category] ?? []) {
      if (!entry || typeof entry.asset_ref !== 'string' || typeof entry.key !== 'string') continue;
      const piece = facts(category, entry);
      const id = lineupId(piece);
      const seen = byRef.get(id);
      if (seen) {
        seen.sharedWith.push(entry.key);
        seen.label = artName(entry.asset_ref);
      } else {
        byRef.set(id, piece);
      }
    }
  }
  return [...byRef.values()];
}

/** What makes two lineup entries the same piece to look at: the file, and its resource colour. */
export function lineupId(piece: Pick<PieceFacts, 'assetRef' | 'resourceColor'>): string {
  return piece.resourceColor ? `${piece.assetRef}|${piece.resourceColor.toLowerCase()}` : piece.assetRef;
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
    if (want.tabled) continue;
    const entry = (manifest?.[want.category] ?? []).find(
      (e) => e && e.key === want.key && typeof e.asset_ref === 'string',
    );
    if (!entry) none.push(want);
    else if (entry.source === 'in_house') placeholder.push(want);
  }
  return { none, placeholder };
}

// ── Grouping ─────────────────────────────────────────────────────────────────

/**
 * A named family of pieces — "all factories together, all oil together" (founder, 2026-12-03).
 *
 * A flat run of two dozen cells in manifest order makes you hunt for the piece you want and gives
 * no way to see that, say, the four factories share a look. Grouping is the page's index.
 */
export interface PieceGroup {
  title: string;
  pieces: PieceFacts[];
}

/**
 * Our own blockouts, kept together and shown last.
 *
 * They are the to-do list rather than the lineup, and filing them by subject would scatter the one
 * thing the founder asked to be able to see at a glance: what the artist still owes.
 */
const PLACEHOLDER_GROUP = 'Made in-house — placeholder';

/** Where a piece matching no family lands, so grouping can never silently drop one. */
const OTHER: Readonly<Record<AssetCategory, string>> = {
  unit_types: 'Other units',
  facility_types: 'Other facilities',
  settlement_types: 'Other settlements',
  planets: 'Planets',
  loadouts: 'Other loadouts',
};

interface GroupRule {
  title: string;
  match: (piece: PieceFacts) => boolean;
}

const named = (re: RegExp) => (p: PieceFacts) => re.test(p.key);

/**
 * Families, **in priority order** — the first match wins, and that order is also the order the
 * lineup draws them in.
 *
 * Matched against the DB key rather than a hand-kept list of pieces, so art that lands for a type
 * the game already has files itself: a new `Gold Mine` joins Mines, a fifth factory joins
 * Factories, without anyone editing this file. That is the same contract the rest of the page
 * keeps — drop a `.glb` in, name it in the manifest, and it appears.
 *
 * Priority matters where names overlap: `Gas Power Plant` is Power, not Oil & gas, so Power is
 * listed first. Several families are empty today (no mine or research art exists yet); they cost
 * nothing and are what makes the first of those pieces land in the right place.
 */
const GROUPS: readonly GroupRule[] = [
  { title: 'Settlements', match: (p) => p.category === 'settlement_types' },
  // Matched on category, not name, and listed before Military on purpose: every loadout name
  // contains "missile" or "icbm", so the Military rule would otherwise scatter them through the
  // single pieces and you could not see at a glance which combinations the pack actually covers.
  { title: 'Loadouts — carried combinations', match: (p) => p.category === 'loadouts' },
  { title: 'Factories', match: named(/factory/i) },
  { title: 'Power', match: named(/power plant|reactor/i) },
  { title: 'Research', match: named(/research/i) },
  { title: 'Oil & gas', match: named(/\boil\b|\bgas\b|refinery|\brig\b|driller|\bwell\b/i) },
  { title: 'Mines', match: named(/\bmines?\b|\bminer\b|\bpit\b/i) },
  { title: 'Food & water', match: named(/fishing|barn|crop|food|water|oxygen/i) },
  {
    title: 'Military',
    match: named(
      /military|radar|launcher|missile|icbm|warhead|bomber|tank|troops|battleship|frigate|corvette|fighter|satellite|command ship/i,
    ),
  },
  { title: 'Transport & craft', match: named(/truck|transport|space carrier|barge|convoy|plane|boat/i) },
];

/** Every group title, in the order the lineup draws them. */
const GROUP_ORDER: readonly string[] = [
  ...GROUPS.map((g) => g.title),
  OTHER.unit_types,
  OTHER.facility_types,
  OTHER.settlement_types,
  OTHER.loadouts,
  PLACEHOLDER_GROUP,
];

/** Which family a piece belongs to. In-house blockouts are decided by who drew them, not by name. */
export function groupTitle(piece: PieceFacts): string {
  if (piece.source === 'in_house') return PLACEHOLDER_GROUP;
  return GROUPS.find((g) => g.match(piece))?.title ?? OTHER[piece.category];
}

/**
 * {@link lineup}, arranged into families, empty ones omitted.
 *
 * Every piece comes out in exactly one group — `OTHER` catches anything the rules miss — so the
 * grouped total always equals the ungrouped one.
 */
export function groupLineup(pieces: readonly PieceFacts[]): PieceGroup[] {
  const byTitle = new Map<string, PieceFacts[]>();
  for (const piece of pieces) {
    const title = groupTitle(piece);
    const list = byTitle.get(title);
    if (list) list.push(piece);
    else byTitle.set(title, [piece]);
  }
  return GROUP_ORDER.flatMap((title) => {
    const found = byTitle.get(title);
    return found ? [{ title, pieces: found }] : [];
  });
}

/**
 * The next or previous position in a list that wraps at both ends.
 *
 * The viewer steps through the lineup with two arrows and should never hit a dead end: past the
 * last piece is the first one. Pulled out as a function because off-by-one and the sign of a
 * negative `%` in JavaScript are exactly what a test should hold still.
 */
export function stepIndex(current: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return (((current + delta) % length) + length) % length;
}
