import { CanvasTexture, SRGBColorSpace } from 'three';

/**
 * Paints a small pill for the board: today the "+2" over a crowded cell (`CrowdSpot`). The `group`
 * look painted the "×4" over a group until the founder replaced that badge with the group's members
 * drawn linked (2026-12-17, `groupMembers.ts`); it is kept as the default, dark look. Kept apart
 * from the component so that file exports only a component (react-refresh) and this stays testable
 * without rendering a scene.
 */

/** The pill's look: white on near-black (well over 4.5:1), as the board's chrome. */
const BADGE_W = 128;
const BADGE_H = 64;

/**
 * Which pill: `group` — the "×4" on ONE piece made of several members (white on near-black); or
 * `overflow` — the "+2" over a crowded cell, counting pieces NOT drawn there (`cellCrowd.ts`), in the
 * reverse colours (near-black on white, well over 4.5:1) so the two never read as one another.
 */
export type BadgeVariant = 'group' | 'overflow';

const LOOKS: Record<BadgeVariant, { fill: string; stroke: string; text: string }> = {
  group: { fill: 'rgba(10,14,20,0.9)', stroke: 'rgba(255,255,255,0.55)', text: '#ffffff' },
  overflow: { fill: 'rgba(245,246,248,0.95)', stroke: 'rgba(10,14,20,0.85)', text: '#0a0e14' },
};

/** Paints the pill and its text onto a fresh canvas; null where there is no 2D canvas (tests). */
export function groupBadgeTexture(text: string, variant: BadgeVariant = 'group'): CanvasTexture | null {
  const look = LOOKS[variant];
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = BADGE_W;
  canvas.height = BADGE_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const r = BADGE_H / 2 - 4;
  ctx.beginPath();
  ctx.moveTo(4 + r, 4);
  ctx.lineTo(BADGE_W - 4 - r, 4);
  ctx.arc(BADGE_W - 4 - r, BADGE_H / 2, r, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(4 + r, BADGE_H - 4);
  ctx.arc(4 + r, BADGE_H / 2, r, Math.PI / 2, (3 * Math.PI) / 2);
  ctx.closePath();
  ctx.fillStyle = look.fill;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = look.stroke;
  ctx.stroke();

  ctx.fillStyle = look.text;
  ctx.font = '700 38px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, BADGE_W / 2, BADGE_H / 2 + 2);

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
