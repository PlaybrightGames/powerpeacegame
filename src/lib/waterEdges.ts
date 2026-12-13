/**
 * waterEdges.ts — which of a hex's six steps cross water the grid is too coarse to hold.
 *
 * A cell's terrain type is sampled at ONE point, its centre (`generatePlanet`). That is fine for
 * open ground and open sea, but a channel narrower than a hex passes BETWEEN two centres: both
 * sample as land, both cells are typed land, and a truck drives over water that visibly separates
 * two land masses (founder, 2026-12-12 — 20 such steps existed on planet 1 alone).
 *
 * Widening the channel into a full water cell would fix the step but redraw the coastline, and the
 * board renders the continuous field rather than chunky hexes, so the map would stop matching the
 * picture. The separation is a property of the EDGE between two cells, so that is where it is
 * recorded: the cells keep their types and the step between them is simply not there.
 *
 * Pure: a sampler and a layout in, a bitmask out.
 */
import { AXIAL_DIRECTIONS, axialToWorld, type Axial, type Layout } from './hex';
import { isWater, type TerrainType } from './terrain';

/**
 * How far along the step to look for water.
 *
 * The step's own endpoints are the two cell centres and are land by construction, so only the
 * span between them is worth sampling. The ends are left out: a cell centre's immediate
 * surroundings belong to that cell, and sampling too close to them turns every coastal pair into
 * a blocked edge.
 */
const SAMPLE_FROM = 0.25;
const SAMPLE_TO = 0.75;
const SAMPLE_STEPS = 6;

/**
 * A six-bit mask of the steps out of `cell` that cross water, one bit per
 * {@link AXIAL_DIRECTIONS} index.
 *
 * Symmetric by construction — the segment from A to B is the segment from B to A — so a step is
 * blocked whichever end the pathfinder reaches first.
 */
export function waterEdgeMask(
  cell: Axial,
  layout: Layout,
  sampleType: (x: number, z: number) => TerrainType,
): number {
  const a = axialToWorld(cell, layout);
  let mask = 0;
  for (let i = 0; i < AXIAL_DIRECTIONS.length; i += 1) {
    const dir = AXIAL_DIRECTIONS[i];
    const b = axialToWorld({ q: cell.q + dir.q, r: cell.r + dir.r }, layout);
    for (let s = 0; s <= SAMPLE_STEPS; s += 1) {
      const t = SAMPLE_FROM + ((SAMPLE_TO - SAMPLE_FROM) * s) / SAMPLE_STEPS;
      if (isWater(sampleType(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t))) {
        mask |= 1 << i;
        break;
      }
    }
  }
  return mask;
}

/** True when the step from a cell in direction `index` crosses water. */
export function edgeCrossesWater(mask: number | undefined, index: number): boolean {
  return mask !== undefined && (mask & (1 << index)) !== 0;
}
