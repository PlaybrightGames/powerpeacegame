import React, { useState, useEffect } from 'react';
import { Unit, Facility, resourceStockpileData, Settlement, Shipment } from '../../types'; 
import '../../App.css';
import { useGameData } from '../../GameContext';
import { ActiveUnitsTable } from './ActiveUnitTable';
import { DormantUnitsTable } from './DormantUnitTable';


/**
 * Dormant units sit UNDER the active ones, at every width (founder, 2026-12-03).
 *
 * This was a wrapping flex ROW, so on a wide screen the dormant table landed beside the active
 * one and on a narrow screen it dropped below — the relationship between the two tables changed
 * with the window, which is not something the reader should have to re-learn per screen.
 */
const DASHBOARD_CONTAINER: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
  width: '100%',
  padding: '10px',
  boxSizing: 'border-box',
};

/**
 * Each table gets a plain wrapper, and it is load-bearing.
 *
 * App.css carries a global `section { flex: 1 1 450px }`, and both tables are `<section>`s. In a
 * COLUMN that 450px basis is a HEIGHT, so stacking them directly would have forced both tables to
 * 450px tall whatever they contain. The wrapper is not a flex container, so the rule goes inert
 * and each table keeps sizing to its own content.
 */
const TABLE_SLOT: React.CSSProperties = { minWidth: 0 };


export default function MilitaryDashboard() {

  const {facilities, settlements, units, shipments } = useGameData();

  return (
    <div className="container" style={{ backgroundColor: '#121212', minHeight: '100vh', color: 'white', padding: '10px' }}>
      <main style={DASHBOARD_CONTAINER}>

        <div style={TABLE_SLOT}>
          {units ? <ActiveUnitsTable /> : <p>No units data found.</p>}
        </div>

        <div style={TABLE_SLOT}>
          {units ? <DormantUnitsTable /> : <p>No dormant unit data found.</p>}
        </div>
        
      </main>
    </div>
  );
}