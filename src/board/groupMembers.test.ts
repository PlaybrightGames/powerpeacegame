// Founder, 2026-12-17: a group shows its members, linked — not a "×N".
import { describe, expect, it } from 'vitest';
import { MEMBER_SPACING, MIN_CLUSTER, linkPoints, memberOffsets } from './groupMembers';

const dist = (a: readonly [number, number], b: readonly [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

describe('memberOffsets', () => {
  it('stands a single unit on its spot', () => {
    expect(memberOffsets(1)).toEqual([[0, 0]]);
    expect(memberOffsets(0)).toEqual([[0, 0]]);
  });

  it('draws one model per member, as many as the group has', () => {
    for (const n of [2, 3, 4]) expect(memberOffsets(n)).toHaveLength(n);
  });

  it('keeps members apart but close: neighbours at least the spacing, the cluster small', () => {
    for (const n of [2, 3, 4]) {
      const o = memberOffsets(n);
      for (let i = 0; i < n; i++) {
        expect(dist(o[i], o[(i + 1) % n])).toBeGreaterThanOrEqual(MEMBER_SPACING - 1e-6);
        expect(Math.hypot(o[i][0], o[i][1])).toBeGreaterThanOrEqual(MIN_CLUSTER - 1e-6);
        // Well inside the cell (pitch 2.25), so a group never reads as pieces on two cells.
        expect(Math.hypot(o[i][0], o[i][1])).toBeLessThan(0.5);
      }
    }
  });

  it('is the same every time, so a group never jumps between renders', () => {
    expect(memberOffsets(4)).toEqual(memberOffsets(4));
  });
});

describe('linkPoints', () => {
  it('links nothing for a single unit', () => {
    expect(linkPoints(memberOffsets(1), 0.1)).toEqual([]);
  });

  it('joins two members with one segment', () => {
    const o = memberOffsets(2);
    expect(linkPoints(o, 0.1)).toEqual([
      [o[0][0], 0.1, o[0][1]],
      [o[1][0], 0.1, o[1][1]],
    ]);
  });

  it('closes three or more into a loop', () => {
    const pts = linkPoints(memberOffsets(4), 0.1);
    expect(pts).toHaveLength(5);
    expect(pts[4]).toEqual(pts[0]);
    expect(pts.every((p) => p[1] === 0.1)).toBe(true);
  });
});
