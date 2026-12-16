/**
 * Regression guard (founder, 2026-12-16): "There is a dashed line that is drawn when a missile is
 * launched. That needs to be removed as it should not be obvious where the missile is headed".
 *
 * The board draws missiles in react-three-fiber, which this repo has no renderer test setup for, so
 * this reads the source: the in-flight missile layer must draw no line or path toward its target.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const source = readFileSync(join(__dirname, 'MissilesInFlight.tsx'), 'utf8');

describe('missiles in flight show no path to their target', () => {
  it('draws no Line, dashed line or path-ahead from the missile layer', () => {
    expect(source).not.toMatch(/<Line\b/);
    expect(source).not.toMatch(/\bdashed\b/);
    expect(source).not.toMatch(/ArcPath|arcPath|flightPath/);
  });
});
