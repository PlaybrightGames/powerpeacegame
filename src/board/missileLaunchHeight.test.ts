// Founder, 2026-12-16: "it takes a long time after launching a missile for it to actually show,
// which i think is confusing and most people would think its not working."
//
// Cause: the arc started AT the ground under the launch point — inside its host's model. On prod,
// strike #2 (a Cruise Missile from a Launcher, 3.6 cells, launched 3700.214 → impact 3700.815, with a
// 5-minute interval) only climbed past a host-tall height about a quarter of the way in: ~45 s of a
// missile nobody could see. It now leaves from just over the tallest piece.
import { describe, it, expect } from 'vitest';
import { missileArcAt, missileFlight, strikeDrawnHeightAt, type PointAt } from './journey';
import { MISSILE_LAUNCH_CLEARANCE, missileLaunchHeight } from './missileLaunch';
import { TALLEST_PIECE_WORLD_HEIGHT } from './pieceScale';

// Prod strike #2, flattened onto a test board: the target 8 units away on ground 1.5 high.
const strike = {
  kind: 'strike' as const,
  from_x: 0,
  from_z: 0,
  launched_interval: '3700.21362249666666666667',
  impact_interval: '3700.81454770924399866667',
  planet_id: 'p1',
  q: -3,
  r: 3,
};
const GROUND = 1.5;
const pointAt: PointAt = () => [8, GROUND, 0];
const launched = Number(strike.launched_interval);
const impact = Number(strike.impact_interval);
const INTERVAL_SECONDS = 300;

/** Seconds after launch until the missile's tip is above the top of a host standing at the launch point. */
function secondsHidden(launchY: number): number {
  const flight = missileFlight(strike, pointAt, launchY)!;
  const hostTop = GROUND + TALLEST_PIECE_WORLD_HEIGHT;
  for (let i = 0; i <= 1000; i++) {
    const t = launched + ((impact - launched) * i) / 1000;
    if (missileArcAt(flight, t).position[1] > hostTop) return (t - launched) * INTERVAL_SECONDS;
  }
  return Infinity;
}

describe('a launched missile shows at once (founder, 2026-12-16)', () => {
  it('leaves from just over the tallest piece, above the ground under its launch point', () => {
    expect(MISSILE_LAUNCH_CLEARANCE).toBe(TALLEST_PIECE_WORLD_HEIGHT);
    expect(missileLaunchHeight(GROUND, 0.5)).toBeCloseTo(GROUND + TALLEST_PIECE_WORLD_HEIGHT);
  });

  it('launched from open space, it leaves from over open space\'s height', () => {
    expect(missileLaunchHeight(null, 0.5)).toBeCloseTo(0.5 + TALLEST_PIECE_WORLD_HEIGHT);
    expect(missileLaunchHeight(Number.NaN, 0.5)).toBeCloseTo(0.5 + TALLEST_PIECE_WORLD_HEIGHT);
  });

  it('regression: from the ground it stayed inside its host for many seconds; now it is out at once', () => {
    expect(secondsHidden(0)).toBeGreaterThan(20);
    // Within the first second: it starts at the host's top and rises from there.
    expect(secondsHidden(missileLaunchHeight(GROUND, 0.5))).toBeLessThan(1);
  });

  it('still lands on its target', () => {
    const flight = missileFlight(strike, pointAt, missileLaunchHeight(GROUND, 0.5))!;
    const end = missileArcAt(flight, impact);
    expect(end.arrived).toBe(true);
    expect(end.position[1]).toBeCloseTo(GROUND);
  });

  it('an interceptor meets the strike where the strike is DRAWN, launch height included', () => {
    const launchY = missileLaunchHeight(GROUND, 0.5);
    const mid = (launched + impact) / 2;
    const drawn = missileArcAt(missileFlight(strike, pointAt, launchY)!, mid).position[1];
    expect(strikeDrawnHeightAt(strike, mid, pointAt, 0, launchY)).toBeCloseTo(drawn);
  });
});
