// Shared, pre-configured axe runner for accessibility tests.
//
// We scope axe to the WCAG 2.0/2.1 Level A & AA success criteria — the standard
// that ADA / EN 301 549 / Section 508 lawsuits are measured against — and drop
// axe's "best-practice" rules (e.g. landmark/region), which false-positive when we
// render an isolated component fragment rather than a whole page.
//
// NOTE: color-contrast can't be evaluated in jsdom (no layout/canvas), so axe
// reports it as "incomplete", not a violation. Contrast must be checked another
// way (design review / a real browser). See the accessibility rule in memory.
import { configureAxe } from 'jest-axe';

export const axe = configureAxe({
  runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
});
