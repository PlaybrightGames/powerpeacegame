/**
 * routeLine.ts — the points that draw a route on a planet.
 *
 * A route line is sampled along each segment and placed on the SAMPLED GROUND, so it climbs a
 * ridge instead of cutting through it. That is right for a truck and wrong for everything that
 * flies: a plane's route was drawn hugging the terrain like a road while the plane itself arced
 * over it, so the line and the craft disagreed (founder, 2026-11-29: "it shows the path like its a
 * truck moving... it does the actual movement correctly, just the path is wrong").
 *
 * So a flying route is lifted by the same profile the craft flies (`cruiseLift`): climbing away,
 * holding its cruise, settling at the end. The line is then the path, not a picture of where the
 * path would be if the craft drove.
 *
 * Pure: no three.js, no React. The caller supplies the two bits of planet geometry it needs.
 */
import type { Axial } from '../lib/hex';
import { cruiseLift, type LiftEnds, type WorldPoint } from './journey';

export interface RouteLineOptions {
  /** Constant clearance above the ground, so a line is not buried in the terrain it follows. */
  lift: number;
  /**
   * Peak height of the flight arc above the ground, or 0 for anything that travels ON the ground.
   * Should be the altitude the moving piece is actually drawn at, or line and craft part company.
   */
  cruise?: number;
  /**
   * Which ends of the flight touch the ground. A route being HELD mid-air sets off from its cruise
   * and must not be drawn climbing out of the ground it is not on (founder, 2026-11-30) — the same
   * profile the craft itself is drawn on, so line and craft agree.
   */
  ends?: LiftEnds;
  /** Samples per segment; more makes a smoother curve over uneven ground. */
  samplesPerSegment: number;
}

/**
 * World points tracing `cells`, following the ground and — for a flyer — rising onto its cruise.
 *
 * The arc is parameterised by the fraction of the WHOLE route, not of each segment, so it peaks
 * once in the middle of the trip rather than once per hex. A flyer pays the same for every hex
 * (terrain does not touch an air unit's cost), so that fraction is also how far through the
 * journey it is — which is what makes this line agree with where the craft is drawn.
 */
export function routeLinePoints(
  cells: readonly Axial[],
  cellPos: (q: number, r: number) => WorldPoint,
  sampleElevation: (x: number, z: number) => number,
  opts: RouteLineOptions,
): WorldPoint[] {
  const { lift, cruise = 0, ends, samplesPerSegment } = opts;
  const segments = cells.length - 1;
  if (segments < 1) return [];
  const steps = Math.max(1, Math.floor(samplesPerSegment));
  const pts: WorldPoint[] = [];

  for (let i = 0; i < segments; i += 1) {
    const a = cellPos(cells[i].q, cells[i].r);
    const b = cellPos(cells[i + 1].q, cells[i + 1].r);
    const last = i + 1 === segments;
    for (let n = 0; n <= steps; n += 1) {
      if (n === steps && !last) break; // the next segment starts here
      const t = n / steps;
      const x = a[0] + (b[0] - a[0]) * t;
      const z = a[2] + (b[2] - a[2]) * t;
      const along = (i + t) / segments; // how far through the whole route this sample is
      pts.push([x, sampleElevation(x, z) + lift + (cruise > 0 ? cruiseLift(along, cruise, undefined, ends) : 0), z]);
    }
  }
  return pts;
}
