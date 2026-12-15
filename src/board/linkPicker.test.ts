import { describe, it, expect } from 'vitest';
import {
  togglePick,
  pickIsLinkable,
  pickLabel,
  pickMembers,
  linkSetSucceeded,
  linkDissolveSucceeded,
  type Pick,
} from './linkPicker';

const at = (id: number, q: number, r = 0): Pick => ({ kind: 'facility', id, q, r, slot: 1 });
// Stand-in for the real rule: neighbours on a row.
const adjacent = (a: Pick, b: Pick) =>
  (Math.abs(a.q - b.q) + Math.abs(a.q + a.r - b.q - b.r) + Math.abs(a.r - b.r)) / 2 === 1;

describe('togglePick', () => {
  it('seeds a selection with the first piece, no adjacency needed', () => {
    const { picks, refusal } = togglePick([], at(1, 0), adjacent);
    expect(picks).toHaveLength(1);
    expect(refusal).toBeNull();
  });

  it('adds a neighbour', () => {
    const { picks } = togglePick([at(1, 0)], at(2, 1), adjacent);
    expect(picks.map((p) => p.id)).toEqual([1, 2]);
  });

  it('refuses a piece that neighbours nothing chosen', () => {
    const { picks, refusal } = togglePick([at(1, 0)], at(2, 5), adjacent);
    expect(picks.map((p) => p.id)).toEqual([1]);
    expect(refusal).toMatch(/does not neighbour/);
  });

  it('accepts a third that touches either of the first two', () => {
    const { picks, refusal } = togglePick([at(1, 0), at(2, 1)], at(3, 2), adjacent);
    expect(picks).toHaveLength(3);
    expect(refusal).toBeNull();
  });

  it('refuses a fourth and says how to make room', () => {
    const { picks, refusal } = togglePick([at(1, 0), at(2, 1), at(3, 2)], at(4, 3), adjacent);
    expect(picks).toHaveLength(3);
    expect(refusal).toMatch(/at most 3 pieces/);
    expect(refusal).toMatch(/Click one again/); // tells them the way out, not just "no"
  });

  it('takes a piece back out when clicked again, even at the cap', () => {
    const { picks, refusal } = togglePick([at(1, 0), at(2, 1), at(3, 2)], at(2, 1), adjacent);
    expect(picks.map((p) => p.id)).toEqual([1, 3]);
    expect(refusal).toBeNull();
  });

  it('lets the seed itself be removed', () => {
    expect(togglePick([at(1, 0)], at(1, 0), adjacent).picks).toEqual([]);
  });
});

describe('pick helpers', () => {
  it('needs two before it is linkable', () => {
    expect(pickIsLinkable([at(1, 0)])).toBe(false);
    expect(pickIsLinkable([at(1, 0), at(2, 1)])).toBe(true);
    expect(pickIsLinkable([at(1, 0), at(2, 1), at(3, 2)])).toBe(true);
  });

  it('shows the count in the button, so no card needs a badge', () => {
    expect(pickLabel([at(1, 0)])).toBe('Pick a neighbour to link');
    expect(pickLabel([at(1, 0), at(2, 1)])).toBe('Link these 2');
    expect(pickLabel([at(1, 0), at(2, 1), at(3, 2)])).toBe('Link these 3');
  });

  it('hands link_set just the kind and id', () => {
    expect(pickMembers([at(1, 0), at(2, 1)])).toEqual([
      { kind: 'facility', id: 1 },
      { kind: 'facility', id: 2 },
    ]);
  });
});

// These assert against the EXACT strings prod returns (read out of pg_proc on 2026-12-14). They are
// the coupling between the SQL wording and the board's idea of success, so they are meant to fail
// loudly if either side is reworded.
describe('reading the RPC verdicts', () => {
  it('accepts link_set success', () => {
    expect(linkSetSucceeded('Linked 2 pieces.')).toBe(true);
    expect(linkSetSucceeded('Linked 3 pieces.')).toBe(true);
  });

  it('treats every link_set refusal as a refusal', () => {
    for (const said of [
      'A link needs at least 2 pieces.',
      'A link may hold at most 3 pieces.',
      'The same piece is listed twice.',
      'One of those pieces is not on the board.',
      'All pieces in a link must be on the same planet.',
      'You must own at least one piece in the link.',
      'No active trade-link contract with B.',
      'Those pieces do not all touch each other. A link needs neighbouring cells.',
      'One of those pieces changed its link this cycle. Links can only be changed once a cycle.',
    ]) {
      expect(linkSetSucceeded(said)).toBe(false);
    }
  });

  it('accepts link_dissolve success and refuses the rest', () => {
    expect(linkDissolveSucceeded('Link broken.')).toBe(true);
    for (const said of [
      'No such link.',
      'You do not own a piece in that link.',
      'That link comes from a trade-link contract. End the contract to break it.',
      'That link changed this cycle. Links can only be changed once a cycle.',
    ]) {
      expect(linkDissolveSucceeded(said)).toBe(false);
    }
  });
});
