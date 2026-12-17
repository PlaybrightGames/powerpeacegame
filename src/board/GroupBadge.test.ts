// The "×4" over a group of Troops or Space Fighters (founder, 2026-12-16 — R2-7). jsdom draws no
// canvas, so a stand-in 2D context records what the badge paints.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasTexture, SRGBColorSpace } from 'three';
import { groupBadgeTexture } from './groupBadgeTexture';

afterEach(() => {
  vi.restoreAllMocks();
});

function fakeContext() {
  const calls: { fillText: unknown[][] } = { fillText: [] };
  const ctx = {
    beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), arc: vi.fn(), closePath: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
    fillText: (...args: unknown[]) => calls.fillText.push(args),
    fillStyle: '', strokeStyle: '', lineWidth: 0, font: '', textAlign: '', textBaseline: '',
  };
  return { ctx, calls };
}

describe('groupBadgeTexture', () => {
  it('paints the size, white, onto a texture the board can draw', () => {
    const { ctx, calls } = fakeContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    const texture = groupBadgeTexture('×4');
    expect(texture).toBeInstanceOf(CanvasTexture);
    expect(texture?.colorSpace).toBe(SRGBColorSpace);
    expect(calls.fillText.map((c) => c[0])).toEqual(['×4']);
    expect(ctx.fillStyle).toBe('#ffffff');
  });

  it('paints a crowded cell\'s "+2" in the REVERSE colours, so it never reads as a group\'s "×N"', () => {
    const { ctx, calls } = fakeContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    const texture = groupBadgeTexture('+2', 'overflow');
    expect(texture).toBeInstanceOf(CanvasTexture);
    expect(calls.fillText.map((c) => c[0])).toEqual(['+2']);
    expect(ctx.fillStyle).toBe('#0a0e14');
  });

  it('draws nothing, rather than failing, where there is no 2D canvas', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(groupBadgeTexture('×2')).toBeNull();
  });
});
