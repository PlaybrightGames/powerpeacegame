/**
 * HitFlashLayer — the red of a hit, drawn on the board (founder, 2026-12-16 — `MILITARY_DESIGN.md`
 * §8.1 R2-9): each cell just hit flashes red for a few seconds, and each piece it destroyed is drawn
 * as a red ghost, then disappears. (A piece that survived is tinted red on its own marker —
 * `LivePiece.hit`.) What to draw and for how long is `hitFlash.ts`; this only draws it.
 *
 * The ghosts HERE stand on their cell: they are the fallback for a piece the board never drew (it
 * opened after the hit). A piece the board was drawing is drawn red by the board itself, where it was
 * drawn when it was hit — a flyer at its height, a unit part-way down its road (`ghostsAsDrawn`).
 *
 * Used in two places with a `cellPos` for its frame: inside a planet's spinning tile (planet-local
 * cells, so the flash turns with the planet) and in world space for open space. A hit on the AIR
 * above a cell (R3-6) is drawn `airLift` above it — at the sky height the flyers share — not on the
 * ground tile. The cell is a
 * flat-top hexagon like the grid: a pulsing fill under a steady outline, or — under
 * `prefers-reduced-motion` — the steady red outline alone. The pulse runs in `useFrame` off this
 * device's clock, so it never re-renders React.
 *
 * Drawn for looking only: a flash cannot be clicked, and never stops a click reaching the cell.
 */
import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { MeshBasicMaterial } from 'three';
import { assetRefForKey, type PackManifest } from '../lib/assetResolver';
import { facingRotationY } from '../lib/rotation';
import { FittedModel } from './FittedModel';
import { PIECE_CATEGORY } from './livePieces';
import { PIECE_WORLD_SCALE } from './pieceScale';
import { HIT_RED, flashOpacity, type FlashCell, type HitGhost } from './hitFlash';

/** How far above the ground the flash sits, so it never fights the terrain for the same pixels. */
const FLASH_LIFT = 0.08;
/** Drawn after the planet and its pieces' ground contact, so terrain never hides a hit. */
const FLASH_RENDER_ORDER = 5;
/** Ignore pointer rays entirely: the flash is decoration over a cell the player may still click. */
const NO_RAYCAST = () => {};

export interface HitFlashProps {
  cells: readonly FlashCell[];
  ghosts: readonly HitGhost[];
  /** A cell's centre in THIS frame: planet-local inside a tile, world for open space. */
  cellPos: (q: number, r: number) => [number, number, number];
  /** The hex cell size (corner radius) of the grid. */
  cellSize: number;
  /**
   * How far above its cell a hit on the AIR level is drawn (R3-6: the one sky height every flyer
   * shares). 0 in open space, where the flyers are drawn on the plane itself.
   */
  airLift?: number;
  manifest: PackManifest | null;
  reducedMotion: boolean;
}

export function HitFlash({ cells, ghosts, cellPos, cellSize, manifest, reducedMotion, airLift = 0 }: HitFlashProps) {
  if (cells.length === 0 && ghosts.length === 0) return null;
  const at = (q: number, r: number, level: 'ground' | 'air'): [number, number, number] => {
    const p = cellPos(q, r);
    return level === 'air' ? [p[0], p[1] + airLift, p[2]] : p;
  };
  return (
    <group name="hit-flash">
      {cells.map((c) => (
        <HitCell key={c.key} pos={at(c.q, c.r, c.level)} size={cellSize} startedAt={c.startedAt} reducedMotion={reducedMotion} />
      ))}
      {ghosts.map((g) => {
        const artRef = manifest ? assetRefForKey(manifest, PIECE_CATEGORY[g.kind], g.typeKey) : null;
        // A type with no art draws nothing on the board, so it has no ghost either; its cell flashes.
        if (!artRef) return null;
        return (
          <group key={g.key} name={`hit-ghost-${g.key}`} position={at(g.q, g.r, g.level)}>
            <group rotation={[0, facingRotationY(g.facing), 0]}>
              <FittedModel assetRef={artRef} manifest={manifest} scale={PIECE_WORLD_SCALE} tint={HIT_RED} />
            </group>
          </group>
        );
      })}
    </group>
  );
}

function HitCell({
  pos,
  size,
  startedAt,
  reducedMotion,
}: {
  pos: [number, number, number];
  size: number;
  startedAt: number;
  reducedMotion: boolean;
}) {
  const fill = useRef<MeshBasicMaterial>(null);
  const ring = useRef<MeshBasicMaterial>(null);

  useFrame(() => {
    const o = flashOpacity(Date.now() - startedAt, reducedMotion);
    if (fill.current) fill.current.opacity = o.fill;
    if (ring.current) ring.current.opacity = o.ring;
  });

  // A circle of six segments IS a flat-top hexagon once laid flat: its corners fall at 0°, 60°, …
  // on the X axis, as the grid's do.
  return (
    <group position={[pos[0], pos[1] + FLASH_LIFT, pos[2]]} rotation={[-Math.PI / 2, 0, 0]}>
      {!reducedMotion && (
        <mesh renderOrder={FLASH_RENDER_ORDER} raycast={NO_RAYCAST}>
          <circleGeometry args={[size * 0.92, 6]} />
          <meshBasicMaterial ref={fill} color={HIT_RED} transparent opacity={0} depthTest={false} depthWrite={false} />
        </mesh>
      )}
      <mesh renderOrder={FLASH_RENDER_ORDER + 1} raycast={NO_RAYCAST}>
        <ringGeometry args={[size * 0.8, size * 0.98, 6]} />
        <meshBasicMaterial ref={ring} color={HIT_RED} transparent opacity={0} depthTest={false} depthWrite={false} />
      </mesh>
    </group>
  );
}
