import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Regression guard: an UNCLAIMED planet carries no label.
 *
 * The board used to render an "Awaiting nation" placard above every planet with no owner, so a
 * board nobody had joined wore four captions saying nothing — and that is exactly what the first
 * visitor to the deployed site saw, over all four planets (founder, 2026-12-02: "an 'awaiting
 * nation' tag above each planet, which I thought we had previously gotten rid of").
 *
 * Asserted against the SOURCE rather than a render, because the label lives inside `Board`'s
 * `<Canvas>` and jsdom cannot draw one (the same reason `movement.test.ts` reads its own source).
 * It is a weak test in exchange for catching the only way this comes back: someone re-adding the
 * empty-state branch. The strong version needs the label extracted into its own component, which
 * is worth doing when something else in it needs testing.
 */
const SOURCE = readFileSync(join(process.cwd(), 'src/board/Board.tsx'), 'utf8');

describe('planet label', () => {
  it('has no "Awaiting nation" placard', () => {
    // The element and its style, not the words: the comment above the label explains why the
    // placard was removed, and a bare text search would match that explanation.
    expect(SOURCE).not.toContain('>Awaiting nation<');
    expect(SOURCE).not.toContain('LABEL_EMPTY_STYLE');
  });

  it('renders the label only for an occupied planet', () => {
    expect(SOURCE).toContain('{showLabel && occupied && (');
  });

  it('still names the nation and its points when a planet IS claimed', () => {
    expect(SOURCE).toContain('Nation {tile.nationId}');
    expect(SOURCE).toContain('{tile.points?.toLocaleString()}');
  });
});
