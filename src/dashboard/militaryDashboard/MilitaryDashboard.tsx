import React from 'react';
import '../../App.css';
import { useGameData } from '../../GameContext';
import { BaseStorage } from './BaseStorage';
import { UnitsCard } from './UnitsCard';
import { IncomingMissiles } from './IncomingMissiles';


/**
 * The cards sit one UNDER another, at every width (founder, 2026-12-03). Order (founder,
 * 2026-12-16 redesign): the missiles your radar sees coming, then "Not placed yet", then one card
 * per Military Base, then "On the board". Every unit is listed once, in the card for where it is.
 *
 * Earlier layout: the missiles your radar
 * sees coming, the units in play, then the units in your Military Bases. Incoming missiles come
 * first because they are the one thing here with a clock on it. Turning a Worker into Troops moved
 * to the Store's Troops card (founder, 2026-12-16 — R2-8: a "Store item costing 1 Worker").
 *
 * This was a wrapping flex ROW, so on a wide screen the reserve table landed beside the active
 * one and on a narrow screen it dropped below — the relationship between the two tables changed
 * with the window, which is not something the reader should have to re-learn per screen.
 *
 * The bases panel replaced the old "Dormant Units" table when the founder's military rules landed
 * (2026-12-15): a stored piece is now dormant OR activated, and the two are managed base by base.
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
 * Each panel gets a plain wrapper, and it is load-bearing.
 *
 * App.css carries a global `section { flex: 1 1 450px }`, and every panel is a `<section>`. In a
 * COLUMN that 450px basis is a HEIGHT, so stacking them directly would have forced each one to
 * 450px tall whatever it contains. The wrapper is not a flex container, so the rule goes inert
 * and each panel keeps sizing to its own content.
 */
const TABLE_SLOT: React.CSSProperties = { minWidth: 0 };
const BASE_CARDS: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '10px', minWidth: 0 };


export default function MilitaryDashboard() {

  const { units } = useGameData();

  return (
    <div className="container" style={{ backgroundColor: '#121212', minHeight: '100vh', color: 'white', padding: '10px' }}>
      <main style={DASHBOARD_CONTAINER}>

        <div style={TABLE_SLOT}>
          {units ? <IncomingMissiles /> : null}
        </div>

        {units ? (
          <>
            <div style={TABLE_SLOT}><UnitsCard group="notPlaced" /></div>
            {/* A grid, not a flex column: App.css's `section { flex: 1 1 450px }` would make each base
                card 450px TALL in a flex column (see TABLE_SLOT). Grid items ignore `flex`. */}
            <div style={BASE_CARDS}><BaseStorage /></div>
            <div style={TABLE_SLOT}><UnitsCard group="placed" /></div>
          </>
        ) : <p>Your units have not loaded yet.</p>}

      </main>
    </div>
  );
}
