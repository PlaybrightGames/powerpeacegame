/**
 * boardPosition.ts — the unified `(q, r, layer)` position, tagged by FRAME.
 *
 * The whole board is stacked hex (`ART_SPEC.md` §3), but a position lives in one of two
 * coordinate frames at a time:
 *   - **planet-local** — on a planet's surface; `(q, r)` rotates with the tile, so the
 *     coordinate is stable as the planet spins. Carries the `planetId`.
 *   - **world** — in the ocean/space between planets; that region is static (doesn't
 *     spin), so a single global grid is valid there.
 *
 * A piece is in exactly ONE frame; crossing between them (launch / land) is a conversion,
 * handled elsewhere with the planet's centre + live rotation(t) — deliberately NOT here.
 * This file is pure data + guards: no rotation math, no three.js, no React.
 */
import type { Axial } from './hex';

/** A position on a planet's spinning surface. */
export interface PlanetPosition {
  frame: 'planet';
  planetId: string;
  q: number;
  r: number;
  /** Discrete vertical layer (see `./layers.ts`). On the surface this is the ground layer. */
  layer: number;
}

/** A position in the static ocean/space between planets. */
export interface WorldPosition {
  frame: 'world';
  q: number;
  r: number;
  /** Discrete vertical layer — altitude in the travel space. */
  layer: number;
}

/** A board position in either frame. Discriminate on `frame`. */
export type BoardPosition = PlanetPosition | WorldPosition;

/** Construct a planet-local position. */
export function planetPos(
  planetId: string,
  q: number,
  r: number,
  layer: number,
): PlanetPosition {
  return { frame: 'planet', planetId, q, r, layer };
}

/** Construct a world (travel-space) position. */
export function worldPos(q: number, r: number, layer: number): WorldPosition {
  return { frame: 'world', q, r, layer };
}

/** Type guard: is this position on a planet surface? */
export function isPlanet(pos: BoardPosition): pos is PlanetPosition {
  return pos.frame === 'planet';
}

/** Type guard: is this position in the travel space? */
export function isWorld(pos: BoardPosition): pos is WorldPosition {
  return pos.frame === 'world';
}

/** The `(q, r)` hex of a position, dropping the frame and layer. */
export function toAxial(pos: BoardPosition): Axial {
  return { q: pos.q, r: pos.r };
}

/** Same position at a different vertical layer (frame and hex preserved). */
export function withLayer<P extends BoardPosition>(pos: P, layer: number): P {
  return { ...pos, layer };
}

/**
 * True when two positions are the same cell in the same frame (same planet for planet
 * frame). Positions in different frames are never equal, even at matching `(q, r, layer)`.
 */
export function positionsEqual(a: BoardPosition, b: BoardPosition): boolean {
  if (a.frame !== b.frame) return false;
  if (a.q !== b.q || a.r !== b.r || a.layer !== b.layer) return false;
  if (a.frame === 'planet' && b.frame === 'planet') {
    return a.planetId === b.planetId;
  }
  return true;
}
