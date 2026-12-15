/**
 * linkPicker.ts — the rules for choosing which pieces go in a link, as a pure reducer.
 *
 * Choosing is a client-side act with a server-side verdict: `link_set` re-checks everything and is
 * the only thing that decides. This module exists so the board can refuse the obvious cases on the
 * spot, with a sentence, instead of a round trip that comes back "no".
 *
 * Kept out of Board.tsx because the interesting part is the rules, and the rules deserve tests.
 */
import { MAX_LINK_MEMBERS } from '../lib/linking';

/** A piece in the pending selection. */
export interface Pick {
  kind: string;
  id: number;
  q: number;
  r: number;
  slot: number;
}

export interface PickResult {
  picks: Pick[];
  /** Why the click did nothing, for the status strip. Null when the selection changed. */
  refusal: string | null;
}

const same = (a: Pick, b: Pick) => a.kind === b.kind && a.id === b.id;

/**
 * Add or remove a piece from the selection.
 *
 * `eligible` answers "may these two be in one link?" — the caller supplies it so this module never
 * needs to know about nations, terrain or trade-link contracts. A new piece must be eligible with at
 * least ONE piece already chosen, which is what keeps a selection connected: a link of three is a
 * chain or a triangle, never two pieces and a stranger across the map.
 */
export function togglePick(
  picks: readonly Pick[],
  piece: Pick,
  eligible: (a: Pick, b: Pick) => boolean,
): PickResult {
  // Clicking something already chosen takes it back out. Always allowed -- a selection you cannot
  // undo is a trap, and the server has not been told anything yet.
  if (picks.some((p) => same(p, piece))) {
    return { picks: picks.filter((p) => !same(p, piece)), refusal: null };
  }

  if (picks.length >= MAX_LINK_MEMBERS) {
    return {
      picks: [...picks],
      refusal: `A link holds at most ${MAX_LINK_MEMBERS} pieces. Click one again to take it out.`,
    };
  }

  if (picks.length > 0 && !picks.some((p) => eligible(p, piece))) {
    return {
      picks: [...picks],
      refusal: 'That piece does not neighbour anything you have chosen.',
    };
  }

  return { picks: [...picks, piece], refusal: null };
}

/** Whether the selection is something `link_set` would accept: two or three connected pieces. */
export function pickIsLinkable(picks: readonly Pick[]): boolean {
  return picks.length >= 2 && picks.length <= MAX_LINK_MEMBERS;
}

/** What the confirm button should say, so the count is visible without a badge on any card. */
export function pickLabel(picks: readonly Pick[]): string {
  if (picks.length < 2) return 'Pick a neighbour to link';
  return `Link these ${picks.length}`;
}

/** The members argument `link_set` expects. */
export function pickMembers(picks: readonly Pick[]): { kind: string; id: number }[] {
  return picks.map((p) => ({ kind: p.kind, id: p.id }));
}

/**
 * Did `link_set` / `link_dissolve` agree?
 *
 * Both answer in sentences and a refusal is still a *successful* RPC call — there is no error to
 * catch, so the only way to tell is the text. Matching prose is brittle, which is exactly why these
 * live here with tests pinned to the strings the functions actually return: if the SQL wording
 * changes, a test fails instead of a refusal quietly rendering as "done".
 *
 * (The sturdier fix is a status code out of SQL rather than a sentence. That is a bigger change
 * across every one of these RPCs, and is noted in DEFERRED_TODO.)
 */
export function linkSetSucceeded(said: string): boolean {
  return /^Linked \d+ pieces\./.test(said);
}

export function linkDissolveSucceeded(said: string): boolean {
  return said.trim() === 'Link broken.';
}
