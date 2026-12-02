import React from 'react';
import { SettlementsTable } from './SettlementsTable'; 
import { ShipmentsTable } from './ShipmentsTable';
import { FacilityTable } from './FacilityTable';
import '../../styles/economyStyles.css'; 
import { NationalResourceFlowTable } from './NationalResourceFlowTable';
import { useEffect, useState } from 'react';
import { ECONOMY_SECTIONS, type PanelProps } from '../shell/shellModel';
import StoreDashboard from '../storeDashboard/StoreDashboard';
import { WorkersTable } from './WorkerTable';
import { ShipmentsNew } from './ShipmentsNew';

const TAB_CONTAINER_STYLE: React.CSSProperties = { display: 'flex', gap: '30px', alignItems: 'center', justifyContent: 'center', marginBottom: '5px'};
// `border`/`backgroundColor`/`fontFamily` reset the user-agent button chrome — these tabs
// are <button>s (for keyboard access) but must still look like plain text labels.
//
// Both styles deliberately use `backgroundColor`, never the `background` shorthand:
// mixing the two makes React remove the longhand while the shorthand is still set, which
// does not reliably repaint and leaves the previously-active tab stuck looking highlighted
// until a full reload. Same rule in Dashboard.tsx.
const TAB_STYLE: React.CSSProperties = { cursor: 'pointer', fontWeight: 'bold', fontSize: '16px', textTransform: 'uppercase', color: '#ffffff', padding: '5px 10px', border: 'none', backgroundColor: 'transparent', fontFamily: 'inherit', borderRadius: '10px' };
const ACTIVE_TAB_STYLE: React.CSSProperties = { ...TAB_STYLE, backgroundColor: '#333333' };

export default function EconomyDashboard({ sectionRequest }: PanelProps = {}) {
  const [activePanel, setActivePanel] = useState<string>(ECONOMY_SECTIONS[0]);

  // The Operations rail links straight to a tab ("View all shipments"). Keyed on the request
  // OBJECT, not its text, so asking for the same tab twice still works after the player has
  // clicked away from it.
  useEffect(() => {
    if (sectionRequest) setActivePanel(sectionRequest.section);
  }, [sectionRequest]);

  return (
    <div className="dashboard-root" style={{ padding: '20px' }}>

      <NationalResourceFlowTable/>

      <div style={{width: '70%'}}> 
        <div style={TAB_CONTAINER_STYLE}>
            {/* Real <button>s, not clickable <div>s: a div with onClick cannot be reached
                or activated from the keyboard (WCAG 2.1.1), and its label gets selected
                on a double-click, leaving a highlight that sticks around. */}
            {ECONOMY_SECTIONS.map(panel => (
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

        {activePanel === 'Facilities' && <FacilityTable />}
        {activePanel === 'Settlements' && <SettlementsTable />}
        {activePanel === 'Shipments' && <ShipmentsTable />}
        {activePanel === 'Workers' && <WorkersTable />}
      </div>

    
    </div>
  );
}