import { describe, it, expect } from 'vitest';
import { POPOVER_EDGE, placePopover } from './popoverPlacement';

const viewport = { width: 1000, height: 800 };
const anchor = (left: number, top: number) => ({ left, top, bottom: top + 20, width: 40 });
const onScreen = (pos: { top: number; left: number }, panel: { width: number; height: number }) =>
  pos.left >= POPOVER_EDGE &&
  pos.top >= POPOVER_EDGE &&
  pos.left + Math.min(panel.width, viewport.width - 2 * POPOVER_EDGE) <= viewport.width - POPOVER_EDGE &&
  pos.top + Math.min(panel.height, viewport.height - 2 * POPOVER_EDGE) <= viewport.height - POPOVER_EDGE;

describe('placePopover', () => {
  it('sits centred just below the anchor when there is room', () => {
    expect(placePopover(anchor(480, 100), { width: 300, height: 200 }, viewport)).toEqual({ top: 126, left: 350 });
  });

  it('slides left to stay on screen at the right edge (the reported cut-off)', () => {
    const pos = placePopover(anchor(950, 100), { width: 332, height: 200 }, viewport);
    expect(pos.left).toBe(1000 - 332 - POPOVER_EDGE);
    expect(onScreen(pos, { width: 332, height: 200 })).toBe(true);
  });

  it('slides right to stay on screen at the left edge', () => {
    expect(placePopover(anchor(0, 100), { width: 300, height: 200 }, viewport).left).toBe(POPOVER_EDGE);
  });

  it('flips above the anchor near the bottom of the window', () => {
    expect(placePopover(anchor(480, 700), { width: 300, height: 200 }, viewport).top).toBe(700 - 6 - 200);
  });

  it('pins a pop-up that fits neither above nor below so it is still fully on screen', () => {
    const panel = { width: 300, height: 500 };
    const pos = placePopover(anchor(480, 380), panel, viewport);
    expect(onScreen(pos, panel)).toBe(true);
  });

  it('keeps a pop-up taller than the window at the top margin (it scrolls inside itself)', () => {
    expect(placePopover(anchor(480, 380), { width: 300, height: 2000 }, viewport).top).toBe(POPOVER_EDGE);
  });

  it('never goes off screen anywhere, on a phone-sized window too', () => {
    const phone = { width: 375, height: 667 };
    for (const [x, y] of [[0, 0], [340, 0], [0, 640], [340, 640], [180, 330]]) {
      const panel = { width: 332, height: 420 };
      const pos = placePopover({ left: x, top: y, bottom: y + 20, width: 30 }, panel, phone);
      expect(pos.left).toBeGreaterThanOrEqual(POPOVER_EDGE);
      expect(pos.left + panel.width).toBeLessThanOrEqual(phone.width - POPOVER_EDGE);
      expect(pos.top).toBeGreaterThanOrEqual(POPOVER_EDGE);
      expect(pos.top + panel.height).toBeLessThanOrEqual(phone.height - POPOVER_EDGE);
    }
  });
});
