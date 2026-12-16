/**
 * targetMarkStyle.ts — how the target highlight looks and moves (`TargetHighlight.tsx`): its
 * colours, its pulse and its height. Not red (red is a hit — R2-9) and not colour alone (WCAG
 * 1.4.1): two tones, a pulse, and the panel's words. Pure: no React, no I/O.
 */
import type { AttackLevel } from '../lib/attackLevels';

/** The band colours: gold inside white — never red, the hit colour. */
export const TARGET_GOLD = '#f2d16b';
export const TARGET_WHITE = '#ffffff';

/** One pulse, in milliseconds. */
const PULSE_MS = 1200;

/** The outline's scale at `ms` into its pulse: 1 to 1.12 and back; 1 throughout with reduced motion. */
export function targetPulse(ms: number, reducedMotion: boolean): number {
  if (reducedMotion) return 1;
  const phase = (((ms % PULSE_MS) + PULSE_MS) % PULSE_MS) / PULSE_MS;
  return 1 + 0.12 * (0.5 - 0.5 * Math.cos(phase * 2 * Math.PI));
}

/** How far above its cell the outline is drawn: the sky height for the air, just over the tile for the ground. */
export function targetLift(level: AttackLevel, airLift: number): number {
  return level === 'air' ? airLift : 0.06;
}
