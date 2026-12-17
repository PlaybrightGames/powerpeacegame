/**
 * Width, in px, the Economy panel needs INSIDE its padding to hold the resource card and the tables
 * side by side: the two flex bases (400 + 420) plus the 20px gap between them. Below it
 * `.dashboard-root` would wrap them onto two rows. The card's 400 is what its table needs for the
 * Production column to show in full (founder, 2026-12-17), so side by side never clips it.
 */
export const TWO_COLUMN_MIN_PX = 840;

/**
 * Is there room for both columns side by side?
 *
 * Measured INSIDE the padding (regression, founder 2026-12-17: "that change makes it very confusing
 * to find the facilities"). Measuring the border box counted the panel's own padding as room for the
 * columns, so between 800px and about 840px the panel kept the card beside the tables while the
 * columns, short of room, wrapped and STACKED — the resource card filled the screen and pushed the
 * Facilities tabs out of sight below it.
 *
 * A width of 0 means "not laid out yet" (or hidden), not "narrow": treating it as narrow would flip
 * the panel into tab mode for a frame on every mount.
 */
export function hasRoomForBothColumns(borderBoxWidth: number, paddingLeft: number, paddingRight: number): boolean {
  if (borderBoxWidth === 0) return true;
  return borderBoxWidth - (paddingLeft || 0) - (paddingRight || 0) >= TWO_COLUMN_MIN_PX;
}
