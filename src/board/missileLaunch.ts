/**
 * missileLaunch.ts — where a missile is drawn leaving from.
 *
 * Its own module: `journey.ts` cannot import `pieceScale.ts` (pieceScale's imports lead back to
 * journey, and the cycle left TALLEST_PIECE_WORLD_HEIGHT undefined when journey loaded).
 */
import { TALLEST_PIECE_WORLD_HEIGHT } from './pieceScale';

/**
 * How far above the ground under its launch point a missile starts, in world units: the height of
 * the tallest piece. Founder, 2026-12-16: "it takes a long time after launching a missile for it to
 * actually show … most people would think its not working". The arc used to start AT the ground,
 * inside the host's model, and with a slow missile (a 3.6-cell shot is 0.6 of a 5-minute interval)
 * it took about 45 seconds to climb out of a Launcher. Starting it clear of every host's top shows
 * it the moment it is fired.
 */
export const MISSILE_LAUNCH_CLEARANCE = TALLEST_PIECE_WORLD_HEIGHT;

/**
 * The height a missile is drawn leaving from: just over the tallest piece, above the ground under
 * its launch point — or above open space's height when it was launched from open space (`groundY`
 * null). Visual only: range and interception are measured on the ground track, as before.
 */
export function missileLaunchHeight(groundY: number | null, openSpaceY: number): number {
  const base = groundY !== null && Number.isFinite(groundY) ? groundY : openSpaceY;
  return base + MISSILE_LAUNCH_CLEARANCE;
}
