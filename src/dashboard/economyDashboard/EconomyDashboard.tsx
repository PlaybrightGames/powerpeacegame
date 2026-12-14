import React, { useCallback, useRef } from 'react';
import { SettlementsTable } from './SettlementsTable'; 
import { ShipmentsTable } from './ShipmentsTable';
import { FacilityTable } from './FacilityTable';
import '../../styles/economyStyles.css'; 
import { NationalResourceFlowTable } from './NationalResourceFlowTable';
import { useState } from 'react';
import { ECONOMY_SECTIONS, type PanelProps } from '../shell/shellModel';
import StoreDashboard from '../storeDashboard/StoreDashboard';
import { WorkersTable } from './WorkerTable';
import { ShipmentsNew } from './ShipmentsNew';

// Wraps, and its gap is fluid — the same treatment as the main nav in Dashboard.tsx, and for the
// same reason: four fixed 30px gaps at 16px type need ~560px, so in a small window the row ran
// past the edge of its column and under the Operations rail ("right now its a mess in a small
// window, especially with the active shipments/order tab right there", founder 2026-12-03).
const TAB_CONTAINER_STYLE: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 'clamp(4px, 1.5vw, 30px)', alignItems: 'center', justifyContent: 'center', marginBottom: '5px' };
// `border`/`backgroundColor`/`fontFamily` reset the user-agent button chrome — these tabs
// are <button>s (for keyboard access) but must still look like plain text labels.
//
// Both styles deliberately use `backgroundColor`, never the `background` shorthand:
// mixing the two makes React remove the longhand while the shorthand is still set, which
// does not reliably repaint and leaves the previously-active tab stuck looking highlighted
// until a full reload. Same rule in Dashboard.tsx.
const TAB_STYLE: React.CSSProperties = { cursor: 'pointer', fontWeight: 'bold', fontSize: 'clamp(13px, 1.1vw, 16px)', textTransform: 'uppercase', color: '#ffffff', padding: '6px clamp(6px, 0.9vw, 10px)', minHeight: '32px', whiteSpace: 'nowrap', border: 'none', backgroundColor: 'transparent', fontFamily: 'inherit', borderRadius: '10px' };
const ACTIVE_TAB_STYLE: React.CSSProperties = { ...TAB_STYLE, backgroundColor: '#333333' };
/**
 * The column holding the sub-tabs and whichever table is open.
 *
 * It used to be a flat `width: 70%`. A percentage is 70% at EVERY size, so on a small window the
 * tables were squeezed into two-thirds of an already-narrow column and overflowed it — and next
 * to a resource card with a 520px floor, 70% did not fit in the same row below about 1,800px
 * anyway, which is why the two overlapped.
 *
 * As a flex item it asks for twice the resource card's share (roughly the old 70/30 split) down
 * to a 420px basis, then `.dashboard-root` wraps and it takes the full width on its own line.
 */
const CONTENT_COLUMN_STYLE: React.CSSProperties = { flex: '2 1 420px', minWidth: 0 };

/**
 * The resource card's own tab, shown only when there is no room to put it beside the tables.
 *
 * Not a member of `ECONOMY_SECTIONS`: that list is the shared contract the Operations rail links
 * into ("View all shipments"), and this tab does not exist at every width.
 */
const BALANCE_TAB = 'Balance';

/**
 * Width, in px, at which the panel can hold both columns side by side.
 *
 * 800 = the two flex bases (360 + 420) plus the 20px gap between them — the exact point below
 * which `.dashboard-root` would wrap. Tabbing the card away at the same number is what stops the
 * two columns ever STACKING, which reads as one panel having lost its layout rather than as a
 * deliberate change ("this should prevent them from stacking, which i think would confuse
 * people", founder 2026-12-03).
 */
const TWO_COLUMN_MIN_PX = 800;

/**
 * Does the panel have room for both columns?
 *
 * Measured on the PANEL, not the window. The Operations rail is 48px or 300px depending on
 * whether the player has opened it, so the same window width leaves very different room — a
 * media query on the window would get this wrong by 252px whenever the rail is open.
 */
function useRoomForBothColumns(): [boolean, (el: HTMLElement | null) => void] {
  // Starts true so a wide screen never flashes the narrow layout on the way to being measured.
  const [roomy, setRoomy] = React.useState(true);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    const measure = () => {
      const width = el.getBoundingClientRect().width;
      // A width of 0 means "not laid out yet" (or hidden), not "narrow". Treating it as narrow
      // would flip the panel into tab mode for a frame on every mount.
      setRoomy(width === 0 || width >= TWO_COLUMN_MIN_PX);
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      observer.current = new ResizeObserver(measure);
      observer.current.observe(el);
    }
  }, []);
  return [roomy, ref];
}

export default function EconomyDashboard({ sectionRequest }: PanelProps = {}) {
  const [activePanel, setActivePanel] = useState<string>(sectionRequest?.section ?? ECONOMY_SECTIONS[0]);
  const [roomy, rootRef] = useRoomForBothColumns();
  // Balance first, so Facilities still comes directly after it.
  const tabs: readonly string[] = roomy ? ECONOMY_SECTIONS : [BALANCE_TAB, ...ECONOMY_SECTIONS];

  // Widening the panel takes the Balance tab away with it. Standing on a tab that no longer
  // exists would leave the column blank, so hand the player back to the default table — the card
  // they were reading is on screen again anyway, beside it.
  //
  // Both adjustments happen during render rather than in effects, so the stale tab is never
  // drawn for a frame first.
  if (roomy && activePanel === BALANCE_TAB) setActivePanel(ECONOMY_SECTIONS[0]);

  // The Operations rail links straight to a tab ("View all shipments"). Keyed on the request
  // OBJECT, not its text, so asking for the same tab twice still works after the player has
  // clicked away from it.
  const [handledRequest, setHandledRequest] = useState(sectionRequest);
  if (sectionRequest !== handledRequest) {
    setHandledRequest(sectionRequest);
    if (sectionRequest) setActivePanel(sectionRequest.section);
  }

  return (
    <div className="dashboard-root" ref={rootRef} style={{ padding: 'clamp(8px, 2vw, 20px)' }}>

      {/* Beside the tables while there is room; behind its own tab below, never stacked above. */}
      {roomy && <NationalResourceFlowTable/>}

      <div style={CONTENT_COLUMN_STYLE}>
        <div style={TAB_CONTAINER_STYLE}>
            {/* Real <button>s, not clickable <div>s: a div with onClick cannot be reached
                or activated from the keyboard (WCAG 2.1.1), and its label gets selected
                on a double-click, leaving a highlight that sticks around. */}
            {tabs.map(panel => (
              <button
                key={panel}
                type="button"
                className="tab-button"
                onClick={() => setActivePanel(panel)}
                aria-current={activePanel === panel ? 'page' : undefined}
                style={activePanel === panel ? ACTIVE_TAB_STYLE : TAB_STYLE}
              >
                {panel}
              </button>
            ))}
        </div>

        {!roomy && activePanel === BALANCE_TAB && <NationalResourceFlowTable />}
        {activePanel === 'Facilities' && <FacilityTable />}
        {activePanel === 'Settlements' && <SettlementsTable />}
        {activePanel === 'Shipments' && <ShipmentsTable />}
        {activePanel === 'Workers' && <WorkersTable />}
      </div>

    
    </div>
  );
}