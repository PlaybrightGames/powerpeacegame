import { useEffect, useMemo } from 'react';
import { groupBadgeTexture } from './groupBadgeTexture';

/**
 * The "×4" over a GROUP of Troops or Space Fighters on the board (founder, 2026-12-16 — R2-7:
 * "Troops should be able to combine into a larger troups that can move as one and attack as one").
 *
 * Drawn IN the scene — a sprite carrying a small canvas texture (painted by `groupBadgeTexture`) —
 * never as DOM over the canvas: the board keeps no `<Html>` (planetLabel.test.ts guards that, after
 * captions over the planets came back twice). A sprite always faces the camera, and with
 * `sizeAttenuation` off it keeps the same size on screen at any zoom, like text would.
 *
 * Decorative: the piece's card and every list already say "Troops #3 ×4", so the badge takes no
 * clicks (its raycast is a no-op) and the click on the piece's model still picks the piece.
 */

/** On-screen size: about 4.4% × 2.2% of the view's height (with the board's 44° field of view). */
const BADGE_SCALE: [number, number, number] = [0.045, 0.0225, 1];

/** Never hit by a ray: the badge must not take a click meant for the piece or the ground. */
const noRaycast = () => undefined;

export function GroupBadge({ text, lift }: { text: string; lift: number }) {
  const texture = useMemo(() => groupBadgeTexture(text), [text]);
  useEffect(() => () => texture?.dispose(), [texture]);
  if (!texture) return null;
  return (
    <sprite position={[0, lift, 0]} scale={BADGE_SCALE} raycast={noRaycast} renderOrder={10}>
      <spriteMaterial map={texture} transparent depthWrite={false} sizeAttenuation={false} toneMapped={false} />
    </sprite>
  );
}
