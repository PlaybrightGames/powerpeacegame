import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TARGET_GOLD, TARGET_WHITE, targetLift, targetPulse } from './targetMarkStyle';

describe('TargetHighlight — the target marked before firing', () => {
  it('sits at the sky height for the air, just over the tile for the ground', () => {
    expect(targetLift('air', 2.5)).toBe(2.5);
    expect(targetLift('ground', 2.5)).toBeCloseTo(0.06, 9);
  });

  it('pulses between 1 and 1.12, and holds still with reduced motion', () => {
    expect(targetPulse(0, false)).toBeCloseTo(1, 9);
    expect(targetPulse(600, false)).toBeCloseTo(1.12, 9);
    expect(targetPulse(-600, false)).toBeCloseTo(1.12, 9);
    for (const ms of [0, 300, 600, 900]) expect(targetPulse(ms, true)).toBe(1);
  });

  it('is never red — red is a hit (R2-9) — and is two-toned, not colour alone', () => {
    const red = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      return r > 160 && g < 100 && b < 100;
    };
    expect(red(TARGET_GOLD)).toBe(false);
    expect(red(TARGET_WHITE)).toBe(false);
    expect(TARGET_GOLD).not.toBe(TARGET_WHITE);
    expect(readFileSync(join(process.cwd(), 'src/board/TargetHighlight.tsx'), 'utf8') + readFileSync(join(process.cwd(), 'src/board/targetMarkStyle.ts'), 'utf8')).not.toMatch(/HIT_RED/);
  });
});
