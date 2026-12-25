import React, { useEffect, useRef, useState } from 'react';
import { useGameData } from '../../GameContext';
import {
  activeShipments,
  capped,
  constructionOrders,
  countLabel,
} from './operationsSummary';
import { useGameNow } from '../useGameNow';
import type { ShellView } from './shellModel';

/**
 * OperationsSidebar — the permanent right-hand rail: what is in transit, and what is being
 * built, visible from every tab.
 *
 * Playtest feedback: both answers were buried a tab away (Economy → Shipments, Store →
 * Active Orders), so players lost track of their own in-flight work while doing anything
 * else under the interval clock. This is a READ-ONLY glance — it never mutates a shipment or
 * an order; the "View all" links hand you to the tables that do.
 *
 * Layout honesty: at laptop width a permanently-open 300px rail eats a third of a table, so
 * it collapses to a 48px counter rail. That is a real <button> with aria-expanded/aria-controls,
 * and the body element stays in the DOM (with `hidden`) so the reference stays valid and the
 * collapsed state is announced correctly.
 */

const MAX_ROWS = 5; // enough to be useful; capped so the rail cannot outgrow the viewport
const RAIL_OPEN_PX = 300;
const RAIL_CLOSED_PX = 48;


const SR_ONLY: React.CSSProperties = {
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

const ASIDE_BASE: React.CSSProperties = {
  // The dashboard's chrome layer lets clicks through to the board (Dashboard.tsx); the rail is
  // real, drawn chrome, so it takes back the clicks over itself.
  pointerEvents: 'auto',
  flex: '0 0 auto',
  boxSizing: 'border-box',
  backgroundColor: '#1a1a1a',
  borderLeft: '1px solid #2e2e2e',
  color: 'white',
  fontFamily: 'sans-serif',
  // Sticky, not fixed: it stays put while a long table scrolls, without being ripped out of
  // the flex row (which is what would make it overlap the panel at narrow widths).
  position: 'sticky',
  top: 0,
  alignSelf: 'flex-start',
  maxHeight: '100vh',
  overflowY: 'auto',
};

const HEADER_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  padding: '10px',
  borderBottom: '1px solid #2e2e2e',
};

const TOGGLE_STYLE: React.CSSProperties = {
  cursor: 'pointer',
  border: '1px solid #3a3a3a',
  backgroundColor: '#262626',
  color: '#ffffff',
  borderRadius: '8px',
  padding: '4px 8px',
  fontFamily: 'inherit',
  fontSize: '14px',
  lineHeight: 1,
};

const SECTION_TITLE_STYLE: React.CSSProperties = {
  margin: '0 0 6px 0',
  fontSize: '12px',
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  color: '#c9d1d9',
};

const ROW_STYLE: React.CSSProperties = {
  backgroundColor: '#242424',
  borderRadius: '8px',
  padding: '6px 8px',
  marginBottom: '6px',
  fontSize: '13px',
  lineHeight: 1.35,
};

const META_STYLE: React.CSSProperties = { color: '#b6bfc9', fontSize: '12px' };

const EMPTY_STYLE: React.CSSProperties = { ...META_STYLE, margin: 0 };

const LINK_BTN_STYLE: React.CSSProperties = {
  cursor: 'pointer',
  border: 'none',
  backgroundColor: 'transparent',
  color: '#8fd0ff',
  padding: '2px 0',
  fontFamily: 'inherit',
  fontSize: '12px',
  textDecoration: 'underline',
};

const COUNT_PILL_STYLE: React.CSSProperties = {
  backgroundColor: '#333333',
  borderRadius: '999px',
  padding: '1px 8px',
  fontSize: '12px',
  fontWeight: 'bold',
};

interface OperationsSidebarProps {
  /**
   * Switch the dashboard to a full view, optionally AT one of that panel's sub-tabs. Without the
   * sub-tab the panel opens on its own default, which sent "View all shipments" to the Facilities
   * table (founder, 2026-11-29).
   */
  onOpenView?: (view: ShellView, section?: string) => void;
  /**
   * Told how much of the WINDOW'S RIGHT EDGE this rail covers, in px. The board is drawn
   * full-window BEHIND the dashboard chrome, so its corner instruments need this to stay clear of
   * the rail — Dashboard.tsx turns it into `--pnp-board-inset-right`.
   *
   * Measured from where the rail actually IS (`innerWidth - left`), not from how wide it is. The
   * two are the same only while the page is at horizontal scroll 0: the dashboard is wider than a
   * narrow window and scrolls sideways, while the board layer is `position: fixed` and does not —
   * so a scrolled page moved the rail left over a board that had reserved only its width. The
   * piece card landed UNDERNEATH the rail, and its close button, being covered, swallowed every
   * click: the founder's "the x button doesn't seem to respond" (2026-11-29).
   */
  onWidthChange?: (px: number) => void;
}

export default function OperationsSidebar({ onOpenView, onWidthChange }: OperationsSidebarProps) {
  /**
   * Starts CLOSED, at every window size and on every refresh (founder, 2026-12-03).
   *
   * An open rail is a flat 300px whatever the window — most of the panel beside it on a laptop,
   * wider than the whole screen on a phone. Opening it is a deliberate glance, not the state you
   * should have to dismiss each time the page loads. The 48px collapsed rail still carries both
   * counts, so nothing is hidden by starting shut.
   *
   * Deliberately NOT remembered between loads and NOT re-decided on resize: the player's choice
   * lasts as long as the page, and a refresh is a fresh start.
   */
  const [expanded, setExpanded] = useState(false);
  const width = expanded ? RAIL_OPEN_PX : RAIL_CLOSED_PX;
  const asideRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!onWidthChange) return;
    const report = () => {
      const el = asideRef.current;
      if (!el) return;
      onWidthChange(Math.max(0, Math.round(window.innerWidth - el.getBoundingClientRect().left)));
    };
    report();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(report) : null;
    if (observer && asideRef.current) observer.observe(asideRef.current);
    window.addEventListener('resize', report);
    // Capture phase: the dashboard's own scroller moves the rail, and that scroll does not bubble.
    window.addEventListener('scroll', report, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', report);
      window.removeEventListener('scroll', report, true);
    };
  }, [width, onWidthChange]);
  const { shipments, shipmentItems, orders, facilities } = useGameData();

  const ships = activeShipments(shipments, shipmentItems);
  const now = useGameNow((orders?.length ?? 0) > 0);
  const builds = constructionOrders(orders, facilities, now);
  const shownShips = capped(ships, MAX_ROWS);
  const shownBuilds = capped(builds, MAX_ROWS);
  const shipCountLabel = countLabel(ships.length, 'active shipment');
  const buildCountLabel = countLabel(builds.length, 'construction order');

  return (
    <aside
      ref={asideRef}
      aria-label="Operations"
      style={{ ...ASIDE_BASE, width }}
    >
      <div style={{ ...HEADER_STYLE, justifyContent: expanded ? 'space-between' : 'center' }}>
        {expanded && (
          <h2 style={{ margin: 0, fontSize: '14px', letterSpacing: '0.04em' }}>Operations</h2>
        )}
        <button
          type="button"
          className="tab-button"
          onClick={() => setExpanded(v => !v)}
          aria-expanded={expanded}
          aria-controls="operations-sidebar-body"
          style={TOGGLE_STYLE}
        >
          <span aria-hidden="true">{expanded ? '›' : '‹'}</span>
          <span style={SR_ONLY}>
            {expanded
              ? 'Collapse operations sidebar'
              : `Expand operations sidebar: ${shipCountLabel}, ${buildCountLabel}`}
          </span>
        </button>
      </div>

      {/* Collapsed rail still carries the two numbers — a collapsed panel that tells you
          nothing just costs a click. */}
      {!expanded && (
        <div style={{ padding: '10px 4px', textAlign: 'center' }}>
          <p style={{ ...META_STYLE, margin: '0 0 10px 0' }}>
            <span aria-hidden="true" style={{ display: 'block', fontSize: '16px' }}>
              🚚
            </span>
            <span aria-hidden="true" style={{ fontWeight: 'bold', color: 'white' }}>
              {ships.length}
            </span>
            <span style={SR_ONLY}>{shipCountLabel}</span>
          </p>
          <p style={{ ...META_STYLE, margin: 0 }}>
            <span aria-hidden="true" style={{ display: 'block', fontSize: '16px' }}>
              🏗️
            </span>
            <span aria-hidden="true" style={{ fontWeight: 'bold', color: 'white' }}>
              {builds.length}
            </span>
            <span style={SR_ONLY}>{buildCountLabel}</span>
          </p>
        </div>
      )}

      <div id="operations-sidebar-body" hidden={!expanded} style={{ padding: '10px' }}>
        <section aria-labelledby="ops-shipments-title" style={{ marginBottom: '16px' }}>
          <h3 id="ops-shipments-title" style={SECTION_TITLE_STYLE}>
            Active shipments <span style={COUNT_PILL_STYLE}>{ships.length}</span>
          </h3>

          {ships.length === 0 ? (
            <p style={EMPTY_STYLE}>Nothing in transit.</p>
          ) : (
            <>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {shownShips.shown.map(s => (
                  <li key={s.id} style={ROW_STYLE}>
                    <div style={{ fontWeight: 'bold' }}>
                      {s.cargo}
                    </div>
                    <div style={META_STYLE}>to {s.destination || 'unassigned'}</div>
                  </li>
                ))}
              </ul>
              {shownShips.hidden > 0 && (
                <p style={{ ...META_STYLE, margin: '0 0 4px 0' }}>+{shownShips.hidden} more</p>
              )}
            </>
          )}

          {onOpenView && (
            <button type="button" style={LINK_BTN_STYLE} onClick={() => onOpenView('Economy', 'Shipments')}>
              View all shipments
            </button>
          )}
        </section>

        <section aria-labelledby="ops-orders-title">
          <h3 id="ops-orders-title" style={SECTION_TITLE_STYLE}>
            Construction orders <span style={COUNT_PILL_STYLE}>{builds.length}</span>
          </h3>

          {builds.length === 0 ? (
            <p style={EMPTY_STYLE}>Nothing in production.</p>
          ) : (
            <>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {shownBuilds.shown.map(o => (
                  <li key={o.id} style={ROW_STYLE}>
                    <div style={{ fontWeight: 'bold' }}>{o.pieceType}</div>
                    <div style={META_STYLE}>
                      {o.timeLabel} · {o.facilityLabel}
                    </div>
                  </li>
                ))}
              </ul>
              {shownBuilds.hidden > 0 && (
                <p style={{ ...META_STYLE, margin: '0 0 4px 0' }}>+{shownBuilds.hidden} more</p>
              )}
            </>
          )}

          {onOpenView && (
            <button type="button" style={LINK_BTN_STYLE} onClick={() => onOpenView('Construct')}>
              View all orders
            </button>
          )}
        </section>
      </div>
    </aside>
  );
}
