/**
 * FacingGroup — a group that TURNS to a yaw rather than jumping to it.
 *
 * A piece that fires turns to face its target, and one that stops turns to the way it came in
 * (`src/lib/facing.ts`, migration 20261216211000). The new facing arrives with a board refetch; drawn
 * straight it would snap. This eases `rotation.y` to it the short way round at a fixed rate —
 * and, under `prefers-reduced-motion`, snaps (no motion at all).
 *
 * A freshly mounted group starts AT its yaw: a board loading in must not spin every piece into place.
 */
import { useRef, useState, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import { TURN_RATE_RAD_PER_S, turnToward } from '../lib/facing';
import { usePrefersReducedMotion } from './useHitFlash';

export function FacingGroup({ yaw, children }: { yaw: number; children: ReactNode }) {
  const ref = useRef<Group>(null);
  const reduced = usePrefersReducedMotion();
  // The yaw it is first drawn at — read once, so a later change is turned to, not jumped to.
  const [initial] = useState(yaw);

  useFrame((_, delta) => {
    const g = ref.current;
    if (!g || g.rotation.y === yaw) return;
    g.rotation.y = turnToward(g.rotation.y, yaw, reduced ? Infinity : TURN_RATE_RAD_PER_S * delta);
  });

  return (
    <group ref={ref} rotation={[0, initial, 0]}>
      {children}
    </group>
  );
}
