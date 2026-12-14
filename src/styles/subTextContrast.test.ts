import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Contrast guard for the shared `.sub-text` class.
 *
 * jest-axe does NOT check colour contrast — it is a static DOM check, and contrast needs computed
 * colours against a real background. So every axe test in this repo passed while `.sub-text` sat at
 * `#666`, which is 2.84:1 on the dashboard panels: well under the 4.5:1 WCAG 2.1 AA requires for
 * normal-size text. It took a human saying "I can't read this" to catch it.
 *
 * This test is the machine version of that sentence. `.sub-text` is the app's most-used text class
 * (58 uses across 13 files), so a regression here is an accessibility regression almost everywhere
 * at once — and accessibility is a legal exposure for this project, not a nicety.
 */

/** WCAG 2.1 relative luminance. */
function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(full.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Every background `.sub-text` is actually rendered on across the dashboards. */
const PANEL_BACKGROUNDS = ['#141414', '#1a1a1a', '#202020', '#252525'];

// Plain path from the project root: vitest's import.meta.url is not a file: URL.
const css = readFileSync('src/styles/economyStyles.css', 'utf8');

/** The faint-text classes. All three were #666, and all three failed AA at every panel shade. */
const FAINT_CLASSES = ['sub-text', 'settlement-id', 'section-title'];

function ruleBody(cls: string): string {
  const m = css.match(new RegExp(`\\.${cls}\\s*\\{([^}]*)\\}`));
  if (!m) throw new Error(`.${cls} not found in economyStyles.css`);
  return m[1];
}

describe('faint text contrast', () => {
  it.each(FAINT_CLASSES)('.%s declares a colour we can check', (cls) => {
    expect(ruleBody(cls).match(/color:\s*(#[0-9a-fA-F]{3,6})/)?.[1]).toBeDefined();
  });

  it.each(
    FAINT_CLASSES.flatMap((cls) => PANEL_BACKGROUNDS.map((bg) => [cls, bg] as const)),
  )('.%s meets WCAG AA (4.5:1) on %s', (cls, bg) => {
    const colour = ruleBody(cls).match(/color:\s*(#[0-9a-fA-F]{3,6})/)![1];
    expect(contrastRatio(colour, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it('.sub-text is large enough to read: at least 0.7rem', () => {
    const size = ruleBody('sub-text').match(/font-size:\s*([\d.]+)rem/)?.[1];
    expect(Number(size)).toBeGreaterThanOrEqual(0.7);
  });

  // Proves the guard can fail — without this, a broken ratio function would pass everything.
  it('actually rejects the old value', () => {
    expect(contrastRatio('#666666', '#202020')).toBeLessThan(4.5);
  });
});
