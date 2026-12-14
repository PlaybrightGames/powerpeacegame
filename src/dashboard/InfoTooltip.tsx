import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import '../styles/economyStyles.css';

/**
 * The little "?" and the explanation it opens.
 *
 * Replaces the hover-only `.info-icon > .tooltip` pattern, which had three faults:
 *
 *   1. **It got cut off.** The panel was `position: absolute` inside the card, so it was clipped
 *      by any scrolling ancestor and ran off the window near an edge — the leaderboard's was cut
 *      in half (founder, 2026-12-03). This one is portalled to <body> with `position: fixed` and
 *      its coordinates CLAMPED to the viewport, so it is always fully on screen whatever it is
 *      attached to. If it is taller than the window it scrolls inside itself rather than
 *      overflowing it.
 *   2. **Hover does not exist on a phone**, which is a size we now support. It opens on click.
 *   3. **A `<div>` is not reachable from the keyboard.** It is a real `<button>` with
 *      `aria-expanded`, and Escape closes it (WCAG 2.1 1.4.13 asks that it be dismissible).
 *
 * Clicking it again, clicking away, or pressing Escape closes it.
 */
interface InfoTooltipProps {
  /** What the button says it will explain, for screen readers: "About the leaderboard". */
  label: string;
  /** How wide the panel may be, in px. It is capped to the window regardless. */
  maxWidth?: number;
  /** The character in the circle. '?' everywhere except the action list, which uses 'i'. */
  glyph?: string;
  children: React.ReactNode;
}

/** Gap between the icon and the panel, and the smallest margin kept to the window edge. */
const GAP = 6;
const EDGE = 8;

const PANEL_BASE: React.CSSProperties = {
  position: 'fixed',
  // Without this the `width` below is the CONTENT box, so the 10px padding and 1px border push
  // the panel 22px wider than it claims — enough to hang off the edge of a phone after clamping.
  boxSizing: 'border-box',
  zIndex: 2000,
  backgroundColor: '#1a1a1a',
  border: '1px solid #bb86fc',
  borderRadius: '10px',
  padding: '10px',
  color: '#f3f3f3',
  fontSize: '0.8rem',
  fontWeight: 'normal',
  textAlign: 'left',
  textTransform: 'none',
  letterSpacing: 'normal',
  boxShadow: '0 4px 15px rgba(0,0,0,0.6)',
  overflowY: 'auto',
};

export function InfoTooltip({ label, maxWidth = 420, glyph = '?', children }: InfoTooltipProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  // Closing forgets where the panel was, so reopening measures afresh behind `visibility:
  // hidden` instead of flashing at the old spot. Done where it closes, not in an effect.
  const close = useCallback(() => {
    setOpen(false);
    setPos(null);
  }, []);

  /**
   * Put the panel under the icon, then pull it back inside the window.
   *
   * Centring on the icon and clamping afterwards is what makes one rule work at both edges of the
   * screen: the panel slides along until it fits, rather than needing to know which side of the
   * page its icon happens to be on.
   */
  const place = useCallback(() => {
    const button = buttonRef.current?.getBoundingClientRect();
    const panel = panelRef.current?.getBoundingClientRect();
    if (!button || !panel) return;

    const widest = window.innerWidth - EDGE * 2;
    const left = Math.min(
      Math.max(EDGE, button.left + button.width / 2 - panel.width / 2),
      Math.max(EDGE, window.innerWidth - Math.min(panel.width, widest) - EDGE),
    );

    // Below the icon by default; above it when that would hang off the bottom and there is more
    // room up top. The panel's own max-height keeps it on screen either way.
    const below = button.bottom + GAP;
    const fitsBelow = below + panel.height <= window.innerHeight - EDGE;
    const above = button.top - GAP - panel.height;
    const top = fitsBelow ? below : (above >= EDGE ? above : Math.max(EDGE, window.innerHeight - panel.height - EDGE));

    setPos({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    // Capture phase: the dashboard's own scrollers move the icon, and their scroll does not bubble.
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        buttonRef.current?.focus(); // Esc should not strand the keyboard somewhere else.
      }
    };
    const onPointer = (e: MouseEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      close();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onPointer);
    };
  }, [open, close]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="info-icon info-icon-button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={label}
        onClick={(e) => {
          // Some of these sit inside a clickable row (the economy action list). Opening the
          // explanation must not also fire whatever is underneath it.
          e.stopPropagation();
          if (open) close();
          else setOpen(true);
        }}
      >
        <span aria-hidden="true">{glyph}</span>
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            style={{
              ...PANEL_BASE,
              width: `min(${maxWidth}px, calc(100vw - ${EDGE * 2}px))`,
              maxHeight: `calc(100vh - ${EDGE * 2}px)`,
              top: pos?.top ?? 0,
              left: pos?.left ?? 0,
              // Hidden for the one frame between rendering (to be measured) and being placed.
              visibility: pos ? 'visible' : 'hidden',
            }}
          >
            {children}
          </div>,
          document.body,
        )}
    </>
  );
}
