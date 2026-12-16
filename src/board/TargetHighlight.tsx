/**
 * TargetHighlight — the cell level an attack or a launch is aimed at, marked on the board BEFORE
 * the player presses Attack or Launch (founder, 2026-12-16): "Once a target has been selected, the
 * cell it has picked should be highlighted so they know its what the want before they click
 * attack/launch".
 *
 *   - The GROUND of a cell: a hex outline on the tile.
 *   - The AIR above a cell (R3-6): the same outline at the sky height the flyers share, with a thin
 *     line down to the cell it is above, so it reads as "the air over THAT cell".
 *
 * Not red (red is a hit — R2-9) and not colour alone (WCAG 1.4.1): a two-tone outline — a gold band
 * inside a white one — that pulses, and the panel says the target in words. With reduced motion it
 * holds still.
 *
 * PRIVATE to the attacker (founder: "I want to ensure this highlight is only visible to the
 * attacking nation"): it is drawn from local React state only. Choosing a target writes nothing —
 * no table, no broadcast — until Attack or Launch is pressed.
 */
import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import type { AttackLevel } from '../lib/attackLevels';
import { TARGET_GOLD, TARGET_WHITE, targetLift, targetPulse } from './targetMarkStyle';

/** Drawn above everything on the tile, like the hit flash, and never in the way of a click. */
const RENDER_ORDER = 6;
const NO_RAYCAST = () => {};

export interface TargetHighlightProps {
  /** The target cell's centre on its ground, in the frame this is drawn in. */
  pos: [number, number, number];
  /** The hex cell size (corner radius). */
  cellSize: number;
  level: AttackLevel;
  /** The sky height above the cell (0 in open space, which is drawn flat). */
  airLift: number;
  reducedMotion: boolean;
}

export function TargetHighlight({ pos, cellSize, level, airLift, reducedMotion }: TargetHighlightProps) {
  const ring = useRef<Group>(null);
  useFrame(() => {
    const s = targetPulse(Date.now(), reducedMotion);
    ring.current?.scale.set(s, s, s);
  });
  const lift = targetLift(level, airLift);
  return (
    <group name={`target-highlight-${level}`} position={pos}>
      {/* A circle of six segments IS a flat-top hexagon once laid flat, as the grid's cells are. */}
      <group ref={ring} position={[0, lift, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <mesh renderOrder={RENDER_ORDER} raycast={NO_RAYCAST}>
          <ringGeometry args={[cellSize * 0.98, cellSize * 1.1, 6]} />
          <meshBasicMaterial color={TARGET_WHITE} transparent opacity={0.95} depthTest={false} depthWrite={false} />
        </mesh>
        <mesh renderOrder={RENDER_ORDER + 1} raycast={NO_RAYCAST}>
          <ringGeometry args={[cellSize * 0.8, cellSize * 0.98, 6]} />
          <meshBasicMaterial color={TARGET_GOLD} transparent opacity={0.95} depthTest={false} depthWrite={false} />
        </mesh>
      </group>
      {level === 'air' && lift > 0 && (
        // The tether: which cell's air it is.
        <mesh position={[0, lift / 2, 0]} renderOrder={RENDER_ORDER} raycast={NO_RAYCAST}>
          <cylinderGeometry args={[cellSize * 0.03, cellSize * 0.03, lift, 6]} />
          <meshBasicMaterial color={TARGET_WHITE} transparent opacity={0.7} depthTest={false} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
}
