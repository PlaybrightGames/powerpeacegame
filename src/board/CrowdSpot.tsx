import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import { easeToward } from './pieceCrowds';
import { groupBadgeTexture } from './groupBadgeTexture';
import { overflowLabel } from '../lib/cellCrowd';

/**
 * A piece's spot inside a crowded cell (`cellCrowd.ts`; founder, 2026-12-16: "i need to be able to
 * see them separately so I know there are two"). Wraps the piece's own drawing and shifts it by
 * `offset` (x, y, z — y keeps it on the ground under its new spot), EASING there rather than jumping:
 * a unit that sets off slides back to its road's centre line, one that arrives slides out to its
 * spot, and its neighbours make room smoothly. Reduced motion: it simply goes there.
 *
 * Keep it keyed by the piece, around BOTH the standing and the moving drawing, so the ease survives
 * the switch between them. Picking stays the piece's own (its model owns its click).
 */
export function CrowdSpot({
  offset,
  reducedMotion = false,
  children,
}: {
  offset: readonly [number, number, number] | null | undefined;
  reducedMotion?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<Group>(null);
  const target = offset ?? ORIGIN;
  // Where it first appears: already in its spot — a piece loading in does not slide.
  const [start] = useState<[number, number, number]>(() => [target[0], target[1], target[2]]);
  useFrame((_, dt) => {
    const g = ref.current;
    if (!g) return;
    const [x, y, z] = reducedMotion ? target : easeToward([g.position.x, g.position.y, g.position.z], target, dt);
    g.position.set(x, y, z);
  });
  return (
    <group ref={ref} position={start}>
      {children}
    </group>
  );
}

const ORIGIN: readonly [number, number, number] = [0, 0, 0];

/** On-screen size — the same as the group's "×N" badge. */
const BADGE_SCALE: [number, number, number] = [0.045, 0.0225, 1];

/** Never hit by a ray: the badge must not take a click meant for a piece or the ground. */
const noRaycast = () => undefined;

/**
 * The "+N" over a crowded cell: more than six Troops/Tanks share it, and N of them are not drawn. Its own
 * look (dark on light) and sign, so it is never read as a group's "×N". Drawn in the scene like the
 * group badge (the board keeps no DOM over the canvas); its words are its `name` and `userData`.
 */
export function CrowdOverflowBadge({ count, position }: { count: number; position: [number, number, number] }) {
  const text = `+${count}`;
  const texture = useMemo(() => groupBadgeTexture(text, 'overflow'), [text]);
  useEffect(() => () => texture?.dispose(), [texture]);
  if (!texture) return null;
  const label = overflowLabel(count);
  return (
    <sprite
      position={position}
      scale={BADGE_SCALE}
      raycast={noRaycast}
      renderOrder={10}
      name={`crowd-overflow: ${label}`}
      userData={{ label }}
    >
      <spriteMaterial map={texture} transparent depthWrite={false} sizeAttenuation={false} toneMapped={false} />
    </sprite>
  );
}
