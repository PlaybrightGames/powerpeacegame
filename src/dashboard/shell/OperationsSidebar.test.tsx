// The permanent operations rail: content, collapse behaviour, and accessibility.
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));

import OperationsSidebar from './OperationsSidebar';
import { useGameData } from '../../GameContext';

const mockUseGameData = useGameData as unknown as Mock;

function data(over: Record<string, unknown> = {}) {
  return {
    shipments: [
      { shipment_id: 1, destination: 'B', departed_at: '2026-08-17T10:00:00Z' },
      { shipment_id: 2, destination: 'C', departed_at: '2026-08-17T11:00:00Z' },
    ],
    // A shipment's cargo is its manifest now — one row per resource aboard.
    shipmentItems: [
      { id: 1, shipment_id: 1, resource: 'Steel', amount: 12, created_at: '' },
      { id: 2, shipment_id: 2, resource: 'Fuel', amount: 3, created_at: '' },
    ],
    orders: [
      { order_id: 10, piece_type: 'Tank', build_intervals: 2, ready_at: 102, stalled_remaining: null, facility_id: 42, nation_id: 'A' },
      // Its time has come; the server's next 5-second heartbeat delivers it.
      { order_id: 11, piece_type: 'Plane', build_intervals: 1, ready_at: 99, stalled_remaining: null, facility_id: 42, nation_id: 'A' },
    ],
    // Game time 100.0, frozen (paused): orders are read at a fixed moment.
    gameState: { interval: 100, next_interval_time: null, is_active: false, paused_remaining_ms: 60000, interval_length_ms: 60000 },
    facilities: [{ global_id: 42, facility_type: 'Factory', type_id: 3 }],
    ...over,
  };
}

describe('OperationsSidebar', () => {
  beforeEach(() => {
    mockUseGameData.mockReturnValue(data());
  });

  it('is a labelled landmark so it can be reached directly', () => {
    render(<OperationsSidebar />);
    expect(screen.getByRole('complementary', { name: 'Operations' })).toBeInTheDocument();
  });

  it('reports its cover as it opens and closes, so the board keeps its clock clear of it', async () => {
    const onWidthChange = vi.fn();
    window.innerWidth = 1024;
    render(<OperationsSidebar onWidthChange={onWidthChange} />);
    const aside = screen.getByRole('complementary', { name: 'Operations' });
    // Flush with the window's right edge, which is where it sits when nothing is scrolled: then
    // the cover and the rail's own width are the same number.
    const flushAt = (width: number) =>
      vi.spyOn(aside, 'getBoundingClientRect').mockReturnValue({
        left: 1024 - width, right: 1024, width, top: 0, bottom: 600, height: 600,
        x: 1024 - width, y: 0, toJSON: () => ({}),
      } as DOMRect);

    // Closed first, because that is now how it loads.
    flushAt(48);
    window.dispatchEvent(new Event('resize'));
    await waitFor(() => expect(onWidthChange).toHaveBeenLastCalledWith(48));

    flushAt(300);
    await userEvent.click(screen.getByRole('button', { name: /expand operations sidebar/i }));
    await waitFor(() => expect(onWidthChange).toHaveBeenLastCalledWith(300));
  });

  it('shows in-transit shipments without needing a tab change', () => {
    render(<OperationsSidebar />);
    expect(screen.getByText('12 Steel')).toBeInTheDocument();
    expect(screen.getByText('to B')).toBeInTheDocument();
  });

  it('shows construction orders with the intervals left and the factory', () => {
    render(<OperationsSidebar />);
    expect(screen.getByText('Tank')).toBeInTheDocument();
    expect(screen.getByText('2 intervals left · Factory #3')).toBeInTheDocument();
  });

  it('keeps a finished order, as finishing, until the server delivers it', () => {
    render(<OperationsSidebar />);
    expect(screen.getByText('Plane')).toBeInTheDocument();
    expect(screen.getByText('finishing · Factory #3')).toBeInTheDocument();
  });

  it('states the empty case rather than showing a blank rail', () => {
    mockUseGameData.mockReturnValue(data({ shipments: [], orders: [] }));
    render(<OperationsSidebar />);
    expect(screen.getByText('Nothing in transit.')).toBeInTheDocument();
    expect(screen.getByText('Nothing in production.')).toBeInTheDocument();
  });

  it('caps the list and says how many it withheld', () => {
    mockUseGameData.mockReturnValue(
      data({
        shipments: Array.from({ length: 8 }, (_, i) => ({
          shipment_id: i + 1,
          destination: 'B',
          departed_at: null,
        })),
        shipmentItems: Array.from({ length: 8 }, (_, i) => ({
          id: i + 1, shipment_id: i + 1, resource: 'Steel', amount: 1, created_at: '',
        })),
      }),
    );
    render(<OperationsSidebar />);
    expect(screen.getByText('+3 more')).toBeInTheDocument();
  });

  it('survives a context that has not loaded its arrays yet', () => {
    mockUseGameData.mockReturnValue({ shipments: undefined, orders: undefined, facilities: undefined });
    expect(() => render(<OperationsSidebar />)).not.toThrow();
  });

  describe('collapsing (the laptop-width fix)', () => {
    it('starts collapsed, with a real button reporting the state', async () => {
      render(<OperationsSidebar />);
      const toggle = screen.getByRole('button', { name: /expand operations sidebar/i });
      expect(toggle.tagName).toBe('BUTTON');
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
    });

    it('hides the body while collapsed, and says so', async () => {
      render(<OperationsSidebar />);
      // `hidden`, not unmounted: aria-controls must keep pointing at a real element.
      expect(screen.queryByText('12 Steel')).not.toBeVisible();
    });

    it('keeps the counts readable while collapsed', async () => {
      mockUseGameData.mockReturnValue(data({ orders: [data().orders[0]] }));
      render(<OperationsSidebar />);
      // 2 shipments, 1 order in production — a collapsed rail that says nothing
      // just costs a click.
      expect(screen.getByText('2 active shipments')).toBeInTheDocument();
      // Singular, not "1 construction orders" — the rail is read aloud as often as it is seen.
      expect(screen.getByText('1 construction order')).toBeInTheDocument();
    });

    it('expands, and collapses again', async () => {
      const user = userEvent.setup();
      render(<OperationsSidebar />);
      await user.click(screen.getByRole('button', { name: /expand operations sidebar/i }));
      expect(screen.getByText('12 Steel')).toBeVisible();
      await user.click(screen.getByRole('button', { name: /collapse operations sidebar/i }));
      expect(screen.queryByText('12 Steel')).not.toBeVisible();
    });

    it('is operable from the keyboard', async () => {
      const user = userEvent.setup();
      render(<OperationsSidebar />);
      const toggle = screen.getByRole('button', { name: /expand operations sidebar/i });
      toggle.focus();
      await user.keyboard('{Enter}');
      expect(screen.getByRole('button', { name: /collapse operations sidebar/i })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    });
  });

  describe('telling the board how much of the right edge it covers', () => {
    // The board is drawn full-window BEHIND this rail and is `position: fixed`, while the
    // dashboard scrolls sideways when the window is narrow. Reporting the rail's WIDTH is only
    // right at scroll 0; scrolled, the rail sits further left and the board's piece card was
    // placed underneath it, where its close button could not be clicked at all.
    const placeRailAt = (left: number) => {
      const aside = screen.getByRole('complementary', { name: 'Operations' });
      vi.spyOn(aside, 'getBoundingClientRect').mockReturnValue({
        left, right: left + 300, width: 300, top: 0, bottom: 600, height: 600, x: left, y: 0,
        toJSON: () => ({}),
      } as DOMRect);
      return aside;
    };

    it('reports the gap from the window edge, not the rail width', async () => {
      const onWidthChange = vi.fn();
      window.innerWidth = 1024;
      render(<OperationsSidebar onWidthChange={onWidthChange} />);
      placeRailAt(429); // the dashboard is scrolled right: the rail is NOT flush with the edge
      window.dispatchEvent(new Event('resize'));
      await waitFor(() => expect(onWidthChange).toHaveBeenLastCalledWith(595)); // 1024 - 429
    });

    it('re-reports when the page scrolls under the fixed board', async () => {
      const onWidthChange = vi.fn();
      window.innerWidth = 1024;
      render(<OperationsSidebar onWidthChange={onWidthChange} />);
      placeRailAt(724); // flush right
      window.dispatchEvent(new Event('resize'));
      await waitFor(() => expect(onWidthChange).toHaveBeenLastCalledWith(300));

      placeRailAt(500); // the user scrolls sideways
      window.dispatchEvent(new Event('scroll'));
      await waitFor(() => expect(onWidthChange).toHaveBeenLastCalledWith(524));
    });

    it('never reports a negative cover', async () => {
      const onWidthChange = vi.fn();
      window.innerWidth = 1024;
      render(<OperationsSidebar onWidthChange={onWidthChange} />);
      placeRailAt(2000); // scrolled entirely off to the right
      window.dispatchEvent(new Event('resize'));
      await waitFor(() => expect(onWidthChange).toHaveBeenLastCalledWith(0));
    });
  });

  describe('click-through to the full tables', () => {
    it('hands off to the Economy and Construct views instead of managing anything itself', async () => {
      const user = userEvent.setup();
      const onOpenView = vi.fn();
      render(<OperationsSidebar onOpenView={onOpenView} />);
      await user.click(screen.getByRole('button', { name: /expand operations sidebar/i }));

      // The Economy panel has sub-tabs and opens on Facilities by default, so asking for the VIEW
      // alone sent "View all shipments" to the wrong table (founder, 2026-11-29). It must name the
      // tab it means.
      await user.click(screen.getByRole('button', { name: 'View all shipments' }));
      expect(onOpenView).toHaveBeenCalledWith('Economy', 'Shipments');

      // Construct has no sub-tabs — it already shows the orders beside the shop — so no tab here.
      await user.click(screen.getByRole('button', { name: 'View all orders' }));
      expect(onOpenView).toHaveBeenCalledWith('Construct');
    });

    it('omits the links when there is nowhere to hand off to', () => {
      render(<OperationsSidebar />);
      expect(screen.queryByRole('button', { name: 'View all shipments' })).not.toBeInTheDocument();
    });
  });

  it('has no WCAG A/AA accessibility violations when expanded', async () => {
    const user = userEvent.setup();
    const { container } = render(<OperationsSidebar onOpenView={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: /expand operations sidebar/i }));
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no WCAG A/AA accessibility violations when collapsed', async () => {
    const { container } = render(<OperationsSidebar onOpenView={vi.fn()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

/**
 * The rail was a flat 300px whatever the window — most of the panel beside it on a laptop, wider
 * than the whole screen on a phone, and the biggest single piece of the dashboard's sideways
 * overflow. It now starts shut and stays shut until asked.
 */
describe('OperationsSidebar starts closed', () => {
  const realWidth = window.innerWidth;
  const setWindowWidth = (px: number) => {
    Object.defineProperty(window, 'innerWidth', { value: px, configurable: true, writable: true });
  };
  afterEach(() => setWindowWidth(realWidth));

  it('is collapsed on a wide window too, not just a narrow one', () => {
    setWindowWidth(1440);
    render(<OperationsSidebar />);
    expect(screen.getByRole('button', { name: /Expand operations sidebar/ })).toBeInTheDocument();
  });

  it('stays open once the player opens it, even as the window changes', async () => {
    const user = userEvent.setup();
    setWindowWidth(1440);
    render(<OperationsSidebar />);
    await user.click(screen.getByRole('button', { name: /Expand operations sidebar/ }));
    await act(async () => {
      setWindowWidth(320);
      window.dispatchEvent(new Event('resize'));
    });
    // A rail that re-closes itself after you open it is worse than one that never moves.
    expect(screen.getByRole('button', { name: /Collapse operations sidebar/ })).toBeInTheDocument();
  });
});
