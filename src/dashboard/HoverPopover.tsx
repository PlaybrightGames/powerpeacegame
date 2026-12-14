import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { POPOVER_EDGE, placePopover } from '../lib/popoverPlacement';

/**
 * A value with a marker (✅ ⚠️ ⛔️) that opens an explanation — the National Resource Balance
 * markers.
 *
 * They used to place themselves from a GUESSED height (450px) and only ever lined their left edge
 * up with the number, so they ran off the right of the window, and off the top whenever the guess
 * was wrong (founder, 2026-12-14: "often getting cut off"). This measures the real pop-up and
 * places it with the same rule as the "?" tooltips (`placePopover`), so all of it is always on
 * screen; one taller than the window scrolls inside itself.
 *
 * Opens on hover as before, and also on keyboard focus and on tap (there is no hover on a phone).
 * It stays open while the pointer is over the pop-up itself, so a long one can be scrolled
 * (WCAG 1.4.13), and Escape or clicking elsewhere closes it.
 */
export interface HoverPopoverProps {
  /** What the button shows: the number and its marker. */
  trigger: React.ReactNode;
  /** The explanation. */
  children: React.ReactNode;
  /** Class for the pop-up's look (e.g. `resource-feedback-overlay`). */
  panelClassName?: string;
  /** Names the open pop-up for screen readers, e.g. "Steel stockpile details". */
  label: string;
}

/** Long enough to move the pointer from the number onto the pop-up without it closing. */
const CLOSE_DELAY_MS = 150;

export function HoverPopover({ trigger, children, panelClassName, label }: HoverPopoverProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // How the click that follows was started. A TAP fires a fake hover before its click, so a
  // simple "click toggles" closed the pop-up the instant the tap opened it.
  const press = useRef<{ type: string | null; wasOpen: boolean }>({ type: null, wasOpen: false });
  const panelId = useId();

  const cancelClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const show = () => {
    cancelClose();
    setOpen(true);
  };
  const close = useCallback(() => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
    setOpen(false);
    setPos(null); // reopening measures afresh instead of flashing at the old spot
  }, []);
  const closeSoon = () => {
    cancelClose();
    closeTimer.current = setTimeout(close, CLOSE_DELAY_MS);
  };

  const place = useCallback(() => {
    const anchor = buttonRef.current?.getBoundingClientRect();
    const panel = panelRef.current?.getBoundingClientRect();
    if (!anchor || !panel) return;
    setPos(placePopover(anchor, panel, { width: window.innerWidth, height: window.innerHeight }));
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    // Capture phase: the dashboard's own scrollers move the number, and their scroll does not bubble.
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
      if (e.key === 'Escape') close();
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

  useEffect(() => cancelClose, []);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="hover-popover-trigger"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onMouseEnter={show}
        onMouseLeave={closeSoon}
        onFocus={show}
        onBlur={(e) => {
          if (!panelRef.current?.contains(e.relatedTarget as Node | null)) closeSoon();
        }}
        onPointerDown={(e) => {
          press.current = { type: e.pointerType, wasOpen: open };
        }}
        onClick={() => {
          const { type, wasOpen } = press.current;
          press.current = { type: null, wasOpen: false };
          if (type === 'mouse') show(); // hover already opened it; a click must not shut it
          else if (type) (wasOpen ? close : show)(); // tap: first tap opens, the next closes
          else (open ? close : show)(); // keyboard (Enter / Space)
        }}
      >
        {trigger}
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="region"
            aria-label={label}
            className={panelClassName}
            onMouseEnter={cancelClose}
            onMouseLeave={closeSoon}
            style={{
              position: 'fixed',
              zIndex: 9999,
              boxSizing: 'border-box',
              maxHeight: `calc(100vh - ${POPOVER_EDGE * 2}px)`,
              overflowY: 'auto',
              // The class animates `all`, which would slide the pop-up in from the corner while it
              // is being placed.
              transition: 'none',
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
