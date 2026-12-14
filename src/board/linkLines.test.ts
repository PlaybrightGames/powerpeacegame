import { describe, it, expect } from 'vitest';
import { linkSegments, linkPreview, type StoredLink, type LinkablePlaced } from './linkLines';
import type { LinkPiece } from '../lib/linking';

const placed = (id: number, q: number, r = 0, nation = 'A'): LinkablePlaced => ({
  kind: 'facility', globalId: id, q, r, nationId: nation,
});
const link = (id: number, ids: number[], contract = false): StoredLink => ({
  id, planetId: 'p', isContractLink: contract,
  members: ids.map((i) => ({ kind: 'facility' as const, pieceId: i })),
});

describe('linkSegments', () => {
  it('joins a 2-piece link with one line', () => {
    const segs = linkSegments([link(1, [10, 11])], [placed(10, 0), placed(11, 1)]);
    expect(segs).toHaveLength(1);
    expect(segs[0]).toMatchObject({ linkId: 1, from: { q: 0, r: 0 }, to: { q: 1, r: 0 } });
  });

  it('draws a 3-in-a-row as two segments, not three', () => {
    // 0-1-2: the ends are two cells apart, so there is no line between them.
    const segs = linkSegments([link(1, [10, 11, 12])], [placed(10, 0), placed(11, 1), placed(12, 2)]);
    expect(segs).toHaveLength(2);
  });

  it('draws a triangle as three segments', () => {
    const segs = linkSegments(
      [link(1, [10, 11, 12])],
      [placed(10, 0, 0), placed(11, 1, 0), placed(12, 0, 1)],
    );
    expect(segs).toHaveLength(3);
  });

  it('refuses to draw a line between pieces that are not neighbours', () => {
    // A stale row, or a piece picked up and moved, would otherwise stripe a line across the map.
    const segs = linkSegments([link(1, [10, 11])], [placed(10, 0), placed(11, 7)]);
    expect(segs).toEqual([]);
  });

  it('skips a member that is not on screen rather than guessing where it is', () => {
    const segs = linkSegments([link(1, [10, 99])], [placed(10, 0)]);
    expect(segs).toEqual([]);
  });

  it('carries the contract flag through, so the renderer can draw it differently', () => {
    const segs = linkSegments([link(1, [10, 11], true)], [placed(10, 0), placed(11, 1)]);
    expect(segs[0].isContractLink).toBe(true);
  });
});

describe('linkPreview', () => {
  const fac = (id: number, q: number, r = 0, nationId = 'A'): LinkPiece => ({
    id, category: 'facility', typeName: 'Oil Well', nationId, planetId: 'p', q, r,
    isFactory: false, resources: [],
  });
  const ghost = fac(0, 1, 0);
  const free = () => null;

  it('glows the neighbours a piece would be able to link to', () => {
    const preview = linkPreview(ghost, [fac(1, 0), fac(2, 5)], free);
    expect(preview.neighbours).toEqual([{ q: 0, r: 0 }]); // the far one is not a neighbour
    expect(preview.refusal).toBeNull();
  });

  it('highlights BOTH ends, because a link is a pair', () => {
    // Ringing only the other piece reads as "that one is special" rather than "these two would
    // join". The candidate's own cell comes first so the renderer draws it with the pair.
    const preview = linkPreview(ghost, [fac(1, 0)], free);
    expect(preview.highlight).toEqual([{ q: 1, r: 0 }, { q: 0, r: 0 }]);
  });

  it('highlights all three ends of a link it would complete', () => {
    const preview = linkPreview(ghost, [fac(1, 0), fac(3, 1, -1)], free);
    expect(preview.highlight).toHaveLength(3);
    expect(preview.highlight[0]).toEqual({ q: 1, r: 0 }); // the piece being positioned
  });

  it('highlights nothing when there is nothing to link to', () => {
    // A lone ring around the cell you are already pointing at says nothing.
    expect(linkPreview(ghost, [fac(2, 5)], free).highlight).toEqual([]);
  });

  it('says so when there is nothing adjacent to link to', () => {
    const preview = linkPreview(ghost, [fac(2, 5)], free);
    expect(preview.neighbours).toEqual([]);
    expect(preview.refusal).toMatch(/neighbouring cells/);
    expect(preview.atCapacity).toBe(false); // a different problem from a full link
  });

  it('warns when every neighbour is already in a full link', () => {
    const preview = linkPreview(ghost, [fac(1, 0)], () => ({ id: 7, memberCount: 3 }));
    expect(preview.atCapacity).toBe(true);
    expect(preview.refusal).toMatch(/already holds 3 pieces/);
  });

  it('does not warn while one neighbour still has room', () => {
    const preview = linkPreview(
      ghost,
      [fac(1, 0), fac(3, 1, -1)],
      (p) => (p.id === 1 ? { id: 7, memberCount: 3 } : { id: 8, memberCount: 2 }),
    );
    expect(preview.atCapacity).toBe(false);
    expect(preview.refusal).toBeNull();
  });

  it('links across resource types, the rule the founder widened', () => {
    const farm: LinkPiece = { ...fac(1, 0), typeName: 'Farm', resources: ['Food'] };
    const well: LinkPiece = { ...ghost, resources: ['Oil'] };
    expect(linkPreview(well, [farm], free).neighbours).toHaveLength(1);
  });
});
