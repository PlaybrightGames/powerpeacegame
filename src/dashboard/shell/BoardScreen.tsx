import React from 'react';
import BoardLayer from './BoardLayer';

/**
 * BoardScreen — the standalone fullscreen board at `/board`.
 *
 * This is the SHARED SCREEN: the TV or projector everyone at the table looks at. It is
 * deliberately chrome-free (no nav, no sidebar, no notifications) — nothing on it is
 * per-player, and nobody drives it from a keyboard across the room.
 *
 * It used to be "the route that happens to render <Board/>". Making it a named component
 * says out loud that fullscreen is a *presentation*, one of two, and gives the page the
 * document structure a full page owes a screen reader: a <main> landmark and an <h1>. The
 * board's own UI supplies its buttons; all this adds is the frame around them.
 *
 * The same <Board/> instance type is used by the in-dashboard tab (see BoardLayer) — one
 * board component, two presentations, no fork.
 */

/**
 * Visually hidden but present for assistive tech. The TV audience does not need a title
 * bar eating the screen; a screen-reader user still needs to know what the page is.
 */
const VISUALLY_HIDDEN: React.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  border: 0,
};

export default function BoardScreen() {
  return (
    <main style={{ margin: 0, padding: 0 }}>
      <h1 style={VISUALLY_HIDDEN}>Power &amp; Peace — game board</h1>
      <BoardLayer presentation="fullscreen" />
    </main>
  );
}
