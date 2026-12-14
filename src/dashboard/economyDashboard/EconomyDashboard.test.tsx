// Tests for the Economy sub-tab bar.
//
// Playtest bug: "once clicked, that tab label looks highlighted and stays that way
// unless the page is totally refreshed."
//
// These tabs were clickable <div>s. Two consequences: a double-click selected the label
// text and left a selection highlight behind, and the tabs could not be reached from the
// keyboard at all. They are now real <button>s carrying the `tab-button` class, which
// suppresses the mouse focus ring and text selection while keeping a visible
// :focus-visible ring for keyboard users (see src/index.css).
//
// The visual half of the fix lives in CSS and cannot be asserted in jsdom, so what is
// pinned here is the part that CAN regress silently in JSX: element type, the class that
// carries the styling, keyboard operability, and which tab is marked current.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn(() => ({})) }));
vi.mock('../../supabaseClient', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));

// Heavy data-driven children are stubbed so only the tab bar renders.
// Renders a marker rather than null: whether this card is a column or a tab is now behaviour.
vi.mock('./NationalResourceFlowTable', () => ({ NationalResourceFlowTable: () => <div>Resource balance card</div> }));
vi.mock('./FacilityTable', () => ({ FacilityTable: () => <div>Facilities panel</div> }));
vi.mock('./SettlementsTable', () => ({ SettlementsTable: () => <div>Settlements panel</div> }));
vi.mock('./ShipmentsTable', () => ({ ShipmentsTable: () => <div>Shipments panel</div> }));
vi.mock('./WorkerTable', () => ({ WorkersTable: () => <div>Workers panel</div> }));
vi.mock('./ShipmentsNew', () => ({ ShipmentsNew: () => null }));
vi.mock('../storeDashboard/StoreDashboard', () => ({ default: () => null }));

import EconomyDashboard from './EconomyDashboard';

const TABS = ['Facilities', 'Settlements', 'Shipments', 'Workers'];

describe('EconomyDashboard sub-tabs', () => {
  it('renders every tab as a real button, not a clickable div', () => {
    render(<EconomyDashboard />);
    for (const tab of TABS) {
      const el = screen.getByRole('button', { name: tab });
      expect(el.tagName).toBe('BUTTON');
    }
  });

  it('gives each tab the tab-button class that suppresses the sticky highlight', () => {
    render(<EconomyDashboard />);
    for (const tab of TABS) {
      expect(screen.getByRole('button', { name: tab })).toHaveClass('tab-button');
    }
  });

  it('marks only the active tab as current', async () => {
    const user = userEvent.setup();
    render(<EconomyDashboard />);

    expect(screen.getByRole('button', { name: 'Facilities' })).toHaveAttribute('aria-current', 'page');

    await user.click(screen.getByRole('button', { name: 'Settlements' }));

    expect(screen.getByRole('button', { name: 'Settlements' })).toHaveAttribute('aria-current', 'page');
    // The previously active tab must give the marker up — two "current" tabs was the
    // shape of the reported bug.
    expect(screen.getByRole('button', { name: 'Facilities' })).not.toHaveAttribute('aria-current');
  });

  it('switches panels on click', async () => {
    const user = userEvent.setup();
    render(<EconomyDashboard />);

    expect(screen.getByText('Facilities panel')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Workers' }));
    expect(screen.getByText('Workers panel')).toBeInTheDocument();
    expect(screen.queryByText('Facilities panel')).not.toBeInTheDocument();
  });

  it('is operable from the keyboard, which clickable divs never were', async () => {
    const user = userEvent.setup();
    render(<EconomyDashboard />);

    await user.tab(); // first focusable element is the first tab
    expect(screen.getByRole('button', { name: 'Facilities' })).toHaveFocus();

    await user.tab();
    const settlements = screen.getByRole('button', { name: 'Settlements' });
    expect(settlements).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(settlements).toHaveAttribute('aria-current', 'page');
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<EconomyDashboard />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

/**
 * The regression: this sub-nav was a fixed 30px-gap row at 16px type inside a column pinned to
 * `width: 70%`, so in a small window it ran past its column and under the Operations rail. jsdom
 * does no layout, so what is pinned here is the two properties that let it fit — the ones a later
 * style tidy-up would quietly drop.
 */
describe('EconomyDashboard in a narrow window', () => {
  it('lets the sub-tab row wrap rather than overflow its column', () => {
    render(<EconomyDashboard />);
    expect(screen.getByRole('button', { name: 'Facilities' }).parentElement).toHaveStyle({
      flexWrap: 'wrap',
    });
  });

  it('keeps each sub-tab a tappable size once the padding shrinks', () => {
    render(<EconomyDashboard />);
    for (const tab of TABS) {
      expect(screen.getByRole('button', { name: tab })).toHaveStyle({ minHeight: '32px' });
    }
  });

  it('does not pin the content column to a fraction of the width at every size', () => {
    render(<EconomyDashboard />);
    // A flat `70%` is 70% on a phone too, which is what squeezed the tables and left 30% of a
    // small screen empty beside them. The column may cap itself on a wide screen; it may not
    // refuse to use a narrow one.
    const column = screen.getByRole('button', { name: 'Facilities' }).parentElement?.parentElement;
    expect(column).not.toHaveStyle({ width: '70%' });
  });
});

/**
 * Below 800px of panel the resource card stops being a column and becomes the FIRST sub-tab,
 * rather than stacking above the tables — "this should prevent them from stacking, which i think
 * would confuse people" (founder, 2026-12-03).
 *
 * jsdom reports every width as 0, so these tests state one: the component measures its own root,
 * not the window, because the Operations rail changes how much room the panel really has.
 */
describe('EconomyDashboard when the panel is too narrow for two columns', () => {
  const realRect = HTMLElement.prototype.getBoundingClientRect;
  const panelWidth = (width: number) => {
    HTMLElement.prototype.getBoundingClientRect = function () {
      return { ...realRect.call(this), width } as DOMRect;
    };
  };
  afterEach(() => {
    HTMLElement.prototype.getBoundingClientRect = realRect;
  });

  it('offers Balance as the first tab, with Facilities straight after it', () => {
    panelWidth(600);
    render(<EconomyDashboard />);
    const labels = screen
      .getAllByRole('button')
      .map((b) => b.textContent)
      .filter((t): t is string => !!t && ['Balance', ...TABS].includes(t));
    expect(labels.slice(0, 2)).toEqual(['Balance', 'Facilities']);
  });

  it('shows the resource card only once it is asked for, not stacked above the tables', async () => {
    const user = userEvent.setup();
    panelWidth(600);
    render(<EconomyDashboard />);
    // Opens on Facilities, as it does at every width.
    expect(screen.queryByText('Resource balance card')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Balance' }));
    expect(screen.getByText('Resource balance card')).toBeInTheDocument();
  });

  it('keeps the card as a column, and offers no Balance tab, when there is room', () => {
    panelWidth(1200);
    render(<EconomyDashboard />);
    expect(screen.queryByRole('button', { name: 'Balance' })).not.toBeInTheDocument();
    expect(screen.getByText('Resource balance card')).toBeInTheDocument();
  });

  it('treats an unmeasured panel as roomy rather than flashing the narrow layout', () => {
    // jsdom's own 0 width, left alone on purpose.
    render(<EconomyDashboard />);
    expect(screen.queryByRole('button', { name: 'Balance' })).not.toBeInTheDocument();
  });
});

// The Operations rail asks for a tab by handing over a request OBJECT. Applied during render
// (it used to be an effect), so these pin what the effect did: open the asked-for tab on
// mount and on every new request — the same tab twice included.
describe('EconomyDashboard section requests', () => {
  it('opens on the requested tab', () => {
    render(<EconomyDashboard sectionRequest={{ section: 'Shipments' }} />);
    expect(screen.getByRole('button', { name: 'Shipments' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('Shipments panel')).toBeInTheDocument();
  });

  it('honours a second request for the same tab after the player clicked away', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<EconomyDashboard sectionRequest={{ section: 'Shipments' }} />);
    await user.click(screen.getByRole('button', { name: 'Workers' }));
    expect(screen.getByText('Workers panel')).toBeInTheDocument();

    rerender(<EconomyDashboard sectionRequest={{ section: 'Shipments' }} />);

    expect(screen.getByText('Shipments panel')).toBeInTheDocument();
  });

  it('does not re-apply the same request object on an unrelated re-render', async () => {
    const user = userEvent.setup();
    const request = { section: 'Shipments' };
    const { rerender } = render(<EconomyDashboard sectionRequest={request} />);
    await user.click(screen.getByRole('button', { name: 'Workers' }));

    rerender(<EconomyDashboard sectionRequest={request} />);

    expect(screen.getByText('Workers panel')).toBeInTheDocument();
  });

  it('falls back to Facilities when asked for Balance while the card is already a column', () => {
    // jsdom's unmeasured panel counts as roomy, so there is no Balance tab to stand on.
    render(<EconomyDashboard sectionRequest={{ section: 'Balance' }} />);
    expect(screen.getByRole('button', { name: 'Facilities' })).toHaveAttribute('aria-current', 'page');
  });
});

describe('EconomyDashboard tab styling', () => {
  // The root cause of the sticky highlight. React patches individual style properties
  // on re-render; if the inactive style declares the `background` shorthand and the
  // active style declares the `backgroundColor` longhand, deactivating a tab asks React
  // to drop the longhand while the shorthand is still set. That is a documented
  // conflict (React logs a warning) and the removal does not reliably repaint, so the
  // old tab keeps its grey background until the page is reloaded.
  it('uses backgroundColor rather than the background shorthand, so deactivation repaints', async () => {
    const user = userEvent.setup();
    render(<EconomyDashboard />);

    const facilities = screen.getByRole('button', { name: 'Facilities' });
    const settlements = screen.getByRole('button', { name: 'Settlements' });

    // Active tab is grey. (Not asserting `.style.background` is empty — jsdom's CSSOM
    // reflects the shorthand back from the longhand, so that would test jsdom, not us.
    // The real proof is that deactivation below actually repaints.)
    expect(facilities.style.backgroundColor).toBe('rgb(51, 51, 51)');

    await user.click(settlements);

    // The deactivated tab must actually go transparent — not merely lose aria-current.
    expect(facilities.style.backgroundColor).toBe('transparent');
    expect(settlements.style.backgroundColor).toBe('rgb(51, 51, 51)');
  });

  it('logs no React style-conflict warning when switching tabs', async () => {
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
    const user = userEvent.setup();
    render(<EconomyDashboard />);

    await user.click(screen.getByRole('button', { name: 'Shipments' }));
    await user.click(screen.getByRole('button', { name: 'Facilities' }));

    const conflict = warn.mock.calls.find(c => String(c[0]).includes('conflicting property'));
    expect(conflict).toBeUndefined();
    warn.mockRestore();
  });
});

describe('EconomyDashboard — opening at a sub-tab the rail asked for', () => {
  it('defaults to Facilities when nothing asked for a tab', () => {
    render(<EconomyDashboard />);
    expect(screen.getByText('Facilities panel')).toBeInTheDocument();
  });

  it('opens on Shipments when the Operations rail links to it', () => {
    // The founder's bug: "View all shipments" opened the Facilities table.
    render(<EconomyDashboard sectionRequest={{ section: 'Shipments' }} />);
    expect(screen.getByText('Shipments panel')).toBeInTheDocument();
    expect(screen.queryByText('Facilities panel')).not.toBeInTheDocument();
  });

  it('still lets you change tabs afterwards', async () => {
    const user = userEvent.setup();
    render(<EconomyDashboard sectionRequest={{ section: 'Shipments' }} />);
    await user.click(screen.getByRole('button', { name: 'Workers' }));
    expect(screen.getByText('Workers panel')).toBeInTheDocument();
  });

  it('re-applies when the SAME tab is asked for again', async () => {
    // A fresh request object per click is what makes the second ask work: the player opened
    // Shipments, browsed to Facilities, and clicked the same link again.
    const user = userEvent.setup();
    const { rerender } = render(<EconomyDashboard sectionRequest={{ section: 'Shipments' }} />);
    await user.click(screen.getByRole('button', { name: 'Facilities' }));
    expect(screen.getByText('Facilities panel')).toBeInTheDocument();

    rerender(<EconomyDashboard sectionRequest={{ section: 'Shipments' }} />);
    expect(screen.getByText('Shipments panel')).toBeInTheDocument();
  });
});
