import React from 'react';
import EconomyDashboard from '../economyDashboard/EconomyDashboard';
import MilitaryDashboard from '../militaryDashboard/MilitaryDashboard';
import StoreDashboard from '../storeDashboard/StoreDashboard';
import WorldDashboard from '../worldDashboard/WorldDashboard';
import NationPanel from '../scoreboard/NationPanel';
import ContractsAccountant from '../contracts/ContractsAccountant';
import {
  panelForView,
  panelPresentation,
  type PanelProps,
  type PanelSectionRequest,
  type ShellMode,
  type ShellView,
} from './shellModel';

/**
 * PanelHost — the ONLY place that maps a view to a panel component.
 *
 * This is half of the seam described in shellModel.ts. Everything else in the app asks
 * "which view is active?" and hands the answer here; nothing else contains
 * `view === 'Economy' && <EconomyDashboard/>`. That is what keeps the move to the persistent
 * backdrop model a layout change rather than a rewrite: when panels become floating overlays
 * above the always-mounted board, `panelPresentation(mode)` flips to 'overlay' and only the
 * wrapper below changes. The panel components themselves never learn about it.
 */
const PANEL_COMPONENTS: Record<string, React.ComponentType<PanelProps>> = {
  Economy: EconomyDashboard,
  Military: MilitaryDashboard,
  Store: StoreDashboard,
  World: WorldDashboard,
  Nation: NationPanel,
  Contracts: ContractsAccountant,
};

interface PanelHostProps {
  view: ShellView;
  mode?: ShellMode;
  /** Open the panel at one of its sub-tabs — what the Operations rail's links ask for. */
  sectionRequest?: PanelSectionRequest | null;
}

/** Panel fills the page under the nav. */
const INLINE_STYLE: React.CSSProperties = {
  width: '100%',
  padding: 0,
  boxSizing: 'border-box',
  height: '100%',
  minWidth: 0,
};

/**
 * Backdrop mode (not yet switched on): the panel floats over the always-rendered board.
 * `pointerEvents` stays auto on the card itself so the panel is usable, while the area
 * around it belongs to the board underneath.
 */
const OVERLAY_STYLE: React.CSSProperties = {
  position: 'relative',
  zIndex: 1,
  width: '100%',
  minWidth: 0,
  boxSizing: 'border-box',
  maxHeight: 'calc(100vh - 120px)',
  overflowY: 'auto',
  backgroundColor: 'rgba(18, 18, 18, 0.92)',
  borderRadius: '12px',
};

export default function PanelHost({ view, mode, sectionRequest }: PanelHostProps) {
  const panel = panelForView(view, mode);
  const Panel = panel ? PANEL_COMPONENTS[panel] : null;

  return (
    <div style={panelPresentation(mode) === 'overlay' ? OVERLAY_STYLE : INLINE_STYLE}>
      {Panel ? <Panel sectionRequest={sectionRequest} /> : null}
    </div>
  );
}
