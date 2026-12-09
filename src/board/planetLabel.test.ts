import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Regression guard: a planet carries NO label at all.
 *
 * History, because this has come back twice. The board originally drew an "Awaiting nation"
 * placard over every planet, so a board nobody had joined wore four captions saying nothing
 * (founder, 2026-12-02: "an 'awaiting nation' tag above each planet, which I thought we had
 * previously gotten rid of"). That was replaced by a label shown only for an *occupied* planet,
 * naming the top-scoring nation and its points.
 *
 * That label was removed entirely on 2026-12-09. It came from the 2x2 placeholder-tile design
 * that predates real planets, and it asserted that a nation OWNED a planet purely by score rank —
 * which is not how the board works. It had in fact never rendered, because it was gated on an
 * active nation and no nation has ever had `is_active = true`; shipping the admin feature that
 * sets that flag would have silently woken it up showing something false.
 *
 * Asserted against the SOURCE rather than a render, because the label lived inside `Board`'s
 * `<Canvas>` and jsdom cannot draw one (the same reason `movement.test.ts` reads its own source).
 * It is a weak test in exchange for catching the only way this returns: someone re-adding a
 * caption over a planet.
 */
const SOURCE = readFileSync(join(process.cwd(), 'src/board/Board.tsx'), 'utf8');

describe('planet label', () => {
  it('has no "Awaiting nation" placard', () => {
    // The element and its style, not the words: the comment left in the source explains why the
    // label was removed, and a bare text search would match that explanation.
    expect(SOURCE).not.toContain('>Awaiting nation<');
    expect(SOURCE).not.toContain('LABEL_EMPTY_STYLE');
  });

  it('renders no nation/score caption over a planet', () => {
    expect(SOURCE).not.toContain('Nation {tile.nationId}');
    expect(SOURCE).not.toContain('tile.points');
    expect(SOURCE).not.toContain('showLabel');
  });

  // `<Html>` is drei's DOM-in-canvas escape hatch and the label was its only user here. Anything
  // new that reaches for it is drawing text over the board again, which is what this guards.
  it('draws no DOM inside the canvas at all', () => {
    expect(SOURCE).not.toContain('<Html');
  });

  it('keeps no orphaned label styling', () => {
    for (const dead of ['LABEL_HEIGHT', 'LABEL_HEAD_STYLE', 'LABEL_NAME_STYLE',
                        'YOU_MARK_STYLE', 'LABEL_SCORE_STYLE', 'LABEL_UNIT_STYLE']) {
      expect(SOURCE).not.toContain(dead);
    }
  });
});
