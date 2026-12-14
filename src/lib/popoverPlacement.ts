/**
 * Where to put a pop-up so ALL of it is on screen.
 *
 * Centred under its anchor, then slid back inside the window: one rule that works at either edge
 * without knowing which side of the page the anchor is on. Below the anchor by default; above it
 * when it would hang off the bottom and fits above; otherwise pinned as high as it can go, where
 * its max-height (the window, less the margins) and its own scrollbar keep it on screen.
 *
 * The same rule the "?" tooltips use (InfoTooltip), as a pure function so it can be tested.
 */
export interface AnchorBox {
  top: number;
  bottom: number;
  left: number;
  width: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Gap between the anchor and the pop-up, and the smallest margin kept to the window edge. */
export const POPOVER_GAP = 6;
export const POPOVER_EDGE = 8;

export function placePopover(anchor: AnchorBox, panel: Size, viewport: Size): { top: number; left: number } {
  const widest = viewport.width - POPOVER_EDGE * 2;
  const width = Math.min(panel.width, widest);
  const centred = anchor.left + anchor.width / 2 - width / 2;
  const left = Math.min(Math.max(POPOVER_EDGE, centred), Math.max(POPOVER_EDGE, viewport.width - width - POPOVER_EDGE));

  const height = Math.min(panel.height, viewport.height - POPOVER_EDGE * 2);
  const below = anchor.bottom + POPOVER_GAP;
  const above = anchor.top - POPOVER_GAP - height;
  const top =
    below + height <= viewport.height - POPOVER_EDGE
      ? below
      : above >= POPOVER_EDGE
        ? above
        : Math.max(POPOVER_EDGE, viewport.height - height - POPOVER_EDGE);

  return { top, left };
}
