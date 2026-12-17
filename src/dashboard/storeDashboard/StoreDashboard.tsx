import React from 'react';
import '../../App.css';
import { FactoryStore } from './Store';
import { ActiveOrders } from './ActiveOrders';
import '../../styles/economyStyles.css'; 
import { useRememberedScroll, CONSTRUCT_SCROLL_KEY } from '../useRememberedScroll';

/**
 * Store beside Active Orders, stacking when there is no room for both.
 *
 * Founder, 2026-12-03: "the buildable items are being cut off when there is more than one per
 * category." The row did not wrap and the store column had a hard `min-width: 600px`, so on a
 * 375px phone the column was laid out 600px wide — `.card-grid` fitted TWO 265px tracks into it
 * and the second card in every category started 326px in, past the edge of the window. There was
 * no way to reach it either: `.store-container` is `overflow: hidden`, so nothing scrolled.
 *
 * Flex BASES instead of a min-width, plus `flex-wrap`, so the two columns keep their 4:1 split
 * while they both fit and the orders sidebar drops underneath once they do not.
 */
const DASHBOARD_CONTAINER: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: '20px',
  width: '100%',
  padding: 'clamp(10px, 2vw, 20px)',
  boxSizing: 'border-box',
  alignItems: 'flex-start',
};

/** The store gets the lion's share of a shared row, and the whole row once it cannot share. */
const STORE_SECTION: React.CSSProperties = {
  flex: '4 1 420px',
  // Without this a flex item refuses to shrink below its content, which is how a grid of
  // fixed-width cards pushes a column wider than the window.
  minWidth: 0,
};

const SIDEBAR_SECTION: React.CSSProperties = {
  // Grow 0: the orders card is capped at 300px by `.sidebar-variant` anyway, so letting this
  // column grow only parked dead space beside it and took room off the store.
  flex: '0 1 300px',
  minWidth: 0,
  position: 'sticky', // keeps orders visible while scrolling the store, when they sit side by side
  top: '20px',
};

export default function StoreDashboard() {
  useRememberedScroll(CONSTRUCT_SCROLL_KEY);
  // `.summary-container` is `max-height: 90vh; overflow: hidden` — written for the economy panels,
  // which scroll inside themselves. Here it would clip the orders sidebar the moment it wrapped
  // underneath the store, so this panel opts out of the clipping locally rather than changing a
  // rule the economy panels rely on.
  return (
    <div
      className="summary-container"
      style={{
        backgroundColor: '#121212',
        minHeight: '100vh',
        height: 'auto',
        maxHeight: 'none',
        overflow: 'visible',
        color: 'white',
      }}
    >
      <main style={DASHBOARD_CONTAINER}>
        <div style={STORE_SECTION}>
          <FactoryStore />
        </div>
        
        <aside style={SIDEBAR_SECTION}>
          <ActiveOrders/>
        </aside>
      </main>
    </div>
  );
}