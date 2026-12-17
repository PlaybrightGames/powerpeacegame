import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * A unit row's "⋯" menu on the Military page: every action for that unit, in one place (founder,
 * 2026-12-16 redesign — "things repeating"; each action is reachable once).
 *
 * The menu is rendered into `document.body` rather than inside the card. The cards are <section>s,
 * and App.css carries a global `section { overflow-x: auto }`, which (per the CSS overflow spec)
 * computes to `auto` on BOTH axes — so a menu opening downwards out of the last row was clipped
 * ("the bottom unit … has their demobilize button cut off"). A portal leaves every ancestor's
 * overflow, and fixed coordinates (flipping above the button when there is no room below) keep it
 * on screen whichever row it belongs to.
 */
export interface MenuItem {
  key: string;
  label: string;
  onSelect: () => void;
  /**
   * Shown greyed out with this reason under it, and does nothing. It stays focusable
   * (`aria-disabled`, not `disabled`) so a keyboard or screen-reader user can still reach the reason.
   */
  disabledReason?: string;
}

const MENU_WIDTH = 200;
const MENU_GAP = 4;
const MENU_FALLBACK_HEIGHT = 120; // used only before the menu has been measured

export function ActionMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const place = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const menuHeight = menuRef.current?.offsetHeight || MENU_FALLBACK_HEIGHT;
    const spaceBelow = window.innerHeight - rect.bottom;
    const flipUp = spaceBelow < menuHeight + MENU_GAP && rect.top > spaceBelow;
    const top = flipUp
      ? Math.max(MENU_GAP, rect.top - menuHeight - MENU_GAP)
      : Math.min(rect.bottom + MENU_GAP, Math.max(MENU_GAP, window.innerHeight - menuHeight - MENU_GAP));
    const left = Math.max(MENU_GAP, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - MENU_GAP));
    setCoords({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (isOpen) place();
  }, [isOpen, place]);

  useEffect(() => {
    if (!isOpen) return;
    // Portalled, so "outside" is tested against BOTH the anchor and the menu — the anchor alone
    // would tear the menu down on mousedown and swallow the click on an item.
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (anchorRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
        anchorRef.current?.focus();
      }
    };
    // Fixed coordinates do not follow a scrolling ancestor, so close on scroll and resize.
    const close = () => setIsOpen(false);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [isOpen]);

  const menu = (
    <div
      ref={menuRef}
      role="menu"
      aria-label={label}
      style={{ ...s.popover, top: coords?.top ?? 0, left: coords?.left ?? 0, visibility: coords ? 'visible' : 'hidden' }}
    >
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          role="menuitem"
          className="military-menu-item"
          aria-disabled={item.disabledReason ? true : undefined}
          style={item.disabledReason ? { ...s.item, ...s.itemDisabled } : s.item}
          onClick={() => {
            if (item.disabledReason) return;
            item.onSelect();
            setIsOpen(false);
          }}
        >
          {item.label}
          {item.disabledReason && <span style={s.reason}>{item.disabledReason}</span>}
        </button>
      ))}
    </div>
  );

  return (
    <>
      <style>{`
        .military-menu-btn:hover { background: #2a2a2a !important; }
        .military-menu-item:hover:not([aria-disabled="true"]) { background: #333 !important; color: #fff !important; }
        .military-menu-item:focus-visible { outline: 2px solid #bb86fc; outline-offset: -2px; }
      `}</style>
      <button
        ref={anchorRef}
        type="button"
        className="military-menu-btn"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((o) => !o)}
        style={s.anchor}
      >
        <span aria-hidden="true">⋯</span>
      </button>
      {isOpen && createPortal(menu, document.body)}
    </>
  );
}

const s: Record<string, React.CSSProperties> = {
  anchor: { background: 'transparent', border: '1px solid #3a3a3a', color: '#ccc', borderRadius: '4px', cursor: 'pointer', padding: '0 8px', fontSize: '1.1rem', lineHeight: 1.4 },
  popover: { position: 'fixed', backgroundColor: '#1e1e1e', border: '1px solid #444', borderRadius: '6px', zIndex: 1500, width: `${MENU_WIDTH}px`, boxShadow: '0 4px 12px rgba(0,0,0,0.5)', overflow: 'hidden', padding: '4px' },
  item: { display: 'block', width: '100%', boxSizing: 'border-box', background: 'transparent', border: 'none', borderRadius: '4px', textAlign: 'left', font: 'inherit', padding: '8px 10px', fontSize: '0.85rem', cursor: 'pointer', color: '#ddd' },
  itemDisabled: { cursor: 'not-allowed', color: '#999' },
  reason: { display: 'block', fontSize: '0.72rem', color: '#ffb74d', marginTop: '2px' },
};
