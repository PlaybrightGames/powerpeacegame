import { CanvasTexture, SRGBColorSpace } from 'three';

/**
 * Paints the "×4" pill drawn over a GROUP of Troops or Space Fighters on the board (founder,
 * 2026-12-16 — R2-7). Kept apart from the `GroupBadge` component so that file exports only a
 * component (react-refresh) and this stays testable without rendering a scene.
 */

/** The pill's look: white on near-black (well over 4.5:1), as the board's chrome. */
const BADGE_W = 128;
const BADGE_H = 64;

/** Paints the pill and its text onto a fresh canvas; null where there is no 2D canvas (tests). */
export function groupBadgeTexture(text: string): CanvasTexture | null {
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
  ctx.fillStyle = 'rgba(10,14,20,0.9)';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 38px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, BADGE_W / 2, BADGE_H / 2 + 2);

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
