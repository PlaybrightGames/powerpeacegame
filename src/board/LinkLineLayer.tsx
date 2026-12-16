/**
 * LinkLines — the line between two linked cells, which is the entire board UI for linking.
 *
 * Founder, 2026-12-14: the piece cards were getting busy, so a link is drawn where it actually
 * exists — between the cells — rather than described on either end. With a cap of three, the line is
 * also the counter: you can see a link is full by looking at it.
 *
 * A contract link (cross-nation, ended by cancelling the contract rather than by editing it) is
 * drawn dashed, so the one kind a player cannot unpick by hand looks different from the ones they can.
 */
import { Line } from '@react-three/drei';
import { useMemo } from 'react';
import { linkSegments, type StoredLink, type LinkablePlaced } from './linkLines';

const OWN_LINK = '#7fd1a8';
const CONTRACT_LINK = '#e0b45c';

export default function LinkLineLayer({
  links,
  pieces,
  cellPos,
  lift = 0.14,
}: {
  links: readonly StoredLink[];
  pieces: readonly LinkablePlaced[];
  /** Planet-local axial → world position, the board's own `cellPos` for this planet. */
  cellPos: (q: number, r: number) => [number, number, number];
  /** How far above the ground the line floats, so it is not swallowed by the terrain. */
  lift?: number;
}) {
  const segments = useMemo(() => linkSegments(links, pieces), [links, pieces]);

  return (
    <>
      {segments.map((s, i) => {
        const a = cellPos(s.from.q, s.from.r);
        const b = cellPos(s.to.q, s.to.r);
        return (
          <Line
            key={`${s.linkId}-${i}`}
            points={[
              [a[0], a[1] + lift, a[2]],
              [b[0], b[1] + lift, b[2]],
            ]}
            color={s.isContractLink ? CONTRACT_LINK : OWN_LINK}
            lineWidth={2.4}
            transparent
            opacity={0.85}
            dashed={s.isContractLink}
            dashSize={0.35}
            gapSize={0.22}
          />
        );
      })}
    </>
  );
}

/**
 * The cells a piece being positioned could link to, glowed while it is on the board unconfirmed.
 *
 * Deliberately a ring, not a filled disc: a translucent disc on a planet with water reads as a
 * puddle. (The same reasoning the ownership ring was built on, which is the one piece of that idea
 * worth keeping now the ring itself is gone.)
 *
 * Amber when every candidate is already in a full link — the founder's "if there is already 3 in the
 * link it should warn". The sentence that goes with it is in the placement status strip, so no new
 * panel appears.
 */
export function LinkHintOverlay({
  cells,
  cellPos,
  cellSize,
  atCapacity = false,
  lift = 0.03,
  color,
}: {
  cells: readonly { q: number; r: number }[];
  cellPos: (q: number, r: number) => [number, number, number];
  cellSize: number;
  atCapacity?: boolean;
  lift?: number;
  /**
   * Ring colour, for a glow that is not about links — the military pickers glow the cells and
   * pieces a player can choose, and the one they have chosen in another colour. Absent, the ring
   * takes the link colours above.
   */
  color?: string;
}) {
  return (
    <>
      {cells.map((c) => {
        const p = cellPos(c.q, c.r);
        return (
          <mesh
            key={`${c.q},${c.r}`}
            position={[p[0], p[1] + lift, p[2]]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <ringGeometry args={[cellSize * 0.42, cellSize * 0.52, 24]} />
            <meshBasicMaterial
              color={color ?? (atCapacity ? '#e0b45c' : OWN_LINK)}
              transparent
              opacity={atCapacity || color ? 0.75 : 0.6}
            />
          </mesh>
        );
      })}
    </>
  );
}
