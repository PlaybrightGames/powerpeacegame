import { useLayoutEffect, type RefObject } from 'react';

/** Where the Construct tab's page was scrolled to, kept for when the player comes back to it. */
export const CONSTRUCT_SCROLL_KEY = 'pnp:construct-scroll';
/** Where its list of things to build (a scroll box of its own) was scrolled to. */
export const CONSTRUCT_LIST_SCROLL_KEY = 'pnp:construct-list-scroll';

/**
 * Keep a panel's scroll position for when the player comes back to its tab (founder, 2026-12-17,
 * on the Construct tab: "have it save the view its on when players go to another game tab").
 *
 * The dashboard scrolls the PAGE, and every tab shares it — so without this, coming back to a panel
 * lands wherever the last tab left the page. While the panel is shown its position is written to
 * sessionStorage as the player scrolls; when it is shown again, the page goes back there.
 *
 * sessionStorage, like the panel's other view choices: view state for this browser tab, not
 * something to outlive the session. A layout effect, so the listener is gone before the next panel
 * is laid out — the page clamping to a SHORTER panel is never saved as this one's position.
 *
 * Pass `box` to remember a scroll box INSIDE the panel instead of the page (Construct's list of
 * things to build scrolls on its own).
 */
export function useRememberedScroll(key: string, box?: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = box ? box.current : null;
    if (box && !el) return;
    const target: HTMLElement | Window = el ?? window;
    const position = () => (el ? el.scrollTop : window.scrollY);
    const goTo = (y: number) => (el ? el.scrollTo(0, y) : window.scrollTo(0, y));
    const saved = readScroll(key);
    if (saved > 0) {
      goTo(saved);
      // Once more after the first paint, for content that lays out a moment later.
      requestAnimationFrame(() => goTo(saved));
    }
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        writeScroll(key, position());
      });
    };
    target.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      target.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [key, box]);
}

function storage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null; // storage can throw when disabled/blocked (private mode, iframe)
  }
}

/** The saved position, or 0. Never throws. */
export function readScroll(key: string): number {
  try {
    const n = Number(storage()?.getItem(key));
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

/** Save a position. Never throws — persistence is a convenience, not a requirement. */
export function writeScroll(key: string, y: number): void {
  try {
    storage()?.setItem(key, String(Math.max(0, Math.round(y))));
  } catch {
    /* ignore */
  }
}
