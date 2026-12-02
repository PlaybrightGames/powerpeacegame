import React, { Suspense, lazy } from 'react';
import type { BoardPresentation } from './shellModel';

/**
 * BoardLayer — the ONE place the 3D board is mounted, in either presentation.
 *
 * The board is a viewport-sized layer (its own root is 100vw × 100vh), so it is mounted
 * `position: fixed` at inset 0 with the dashboard chrome painted above it. That is not a
 * workaround: it IS the persistent-backdrop geometry the founder asked us to build toward.
 * Switching `shellMode` to 'backdrop' (see shellModel.ts) makes this layer render for every
 * view instead of only the Board view — no change to this component, and none to the board,
 * which never learns whether it is a tab, a TV screen, or a backdrop.
 *
 * The board is `lazy()`-loaded because it pulls in three.js / react-three-fiber: a player who
 * never opens the board should not pay for the 3D engine, and the dashboard's tests should
 * not have to boot WebGL in jsdom.
 *
 * Do not edit src/board/** from here. This module consumes the board's default export and
 * nothing else.
 */
const Board = lazy(() => import('../../board/Board'));

interface BoardLayerProps {
  /** 'tab' = inside the dashboard chrome; 'fullscreen' = the standalone TV/projector URL. */
  presentation?: BoardPresentation;
  /**
   * Accessible name for the board region. Only used in the 'tab' presentation — in
   * 'fullscreen' the board IS the page and <BoardScreen> supplies the document structure.
   */
  label?: string;
}

const LAYER_STYLE: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  // Behind the dashboard chrome, which sits in its own stacking context above this.
  // In backdrop mode this stays exactly where it is; only the panels move.
  zIndex: 0,
  overflow: 'hidden',
};

const FALLBACK_STYLE: React.CSSProperties = {
  ...LAYER_STYLE,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  backgroundColor: '#06080b',
  color: '#94a1b0',
  font: '500 14px system-ui, sans-serif',
};

export default function BoardLayer({ presentation = 'tab', label = 'Game board' }: BoardLayerProps) {
  return (
    <Suspense
      fallback={
        <div style={FALLBACK_STYLE} role="status">
          Loading board…
        </div>
      }
    >
      {presentation === 'fullscreen' ? (
        <Board />
      ) : (
        <div style={LAYER_STYLE} role="region" aria-label={label}>
          <Board />
        </div>
      )}
    </Suspense>
  );
}
