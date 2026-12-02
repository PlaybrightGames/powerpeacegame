// PanelHost is the single place that maps a view to a panel. These tests keep every
// pre-existing tab wired up, and pin that the board view renders no panel — which is what
// lets the board be mounted separately (and, later, permanently).
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../economyDashboard/EconomyDashboard', () => ({ default: () => <div>Economy panel</div> }));
vi.mock('../militaryDashboard/MilitaryDashboard', () => ({ default: () => <div>Military panel</div> }));
vi.mock('../storeDashboard/StoreDashboard', () => ({ default: () => <div>Store panel</div> }));
vi.mock('../worldDashboard/WorldDashboard', () => ({ default: () => <div>World panel</div> }));
vi.mock('../scoreboard/NationPanel', () => ({ default: () => <div>Nation panel</div> }));
vi.mock('../contracts/ContractsAccountant', () => ({ default: () => <div>Contracts panel</div> }));

import PanelHost from './PanelHost';
import { PANEL_VIEWS, BOARD_VIEW } from './shellModel';

describe('PanelHost', () => {
  it.each([...PANEL_VIEWS])('renders the %s panel', view => {
    render(<PanelHost view={view} />);
    expect(screen.getByText(`${view} panel`)).toBeInTheDocument();
  });

  it('renders exactly one panel at a time', () => {
    render(<PanelHost view="Economy" />);
    expect(screen.getByText('Economy panel')).toBeInTheDocument();
    expect(screen.queryByText('Military panel')).not.toBeInTheDocument();
  });

  it('renders no panel for the board view — the board is mounted elsewhere', () => {
    render(<PanelHost view={BOARD_VIEW} />);
    for (const view of PANEL_VIEWS) {
      expect(screen.queryByText(`${view} panel`)).not.toBeInTheDocument();
    }
  });

  it('still picks the right panel in backdrop mode (only the presentation changes)', () => {
    // The forward-compatibility check: when the board becomes a permanent backdrop, the
    // panel decision must be untouched.
    render(<PanelHost view="Contracts" mode="backdrop" />);
    expect(screen.getByText('Contracts panel')).toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<PanelHost view="Economy" />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
