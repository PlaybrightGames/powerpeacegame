// The delivery record. Three things matter here:
//   * it does NOT fetch the feed until the player asks — the feed is ~10 kB of an 18 kB refetch
//   * it shows what ARRIVED, from whom, in what resource, because that is what you settle up on
//   * a row reads as the sentence the founder asked for
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { axe } from '../../test/axe';
import { useGameData } from '../../GameContext';
import type { Mock } from 'vitest';

const { mockLiveFeed } = vi.hoisted(() => ({ mockLiveFeed: vi.fn() }));
vi.mock('../../GameContext', () => ({ useGameData: vi.fn(), useLiveFeed: mockLiveFeed }));
const mockUseGameData = useGameData as unknown as Mock;

import { ShipmentHistory } from './ShipmentHistory';

const SENT = 'Nation A shipped 100 Copper from TestMine #1 to TestDepot #1 (B) via TestTruck #12';

const feedRow = (over = {}) => ({
  id: 1, nation: 'A', event_type: 'external_shipment', cycle: 2, interval: 22,
  point_value: 3, points: 3, created_at: '2026-12-01T10:00:00Z', body: SENT, ...over,
});

function context(over = {}) {
  return {
    gameFeed: [feedRow()],
    feedHasMore: false,
    feedLoadingMore: false,
    loadMoreFeed: vi.fn(),
    ...over,
  };
}

const open = () => userEvent.click(screen.getByRole('button', { name: 'Show shipment history' }));

beforeEach(() => {
  mockLiveFeed.mockClear();
});

describe('ShipmentHistory — opt in before paying for the feed', () => {
  it('starts collapsed and does NOT declare the feed, so nothing is fetched', () => {
    mockUseGameData.mockReturnValue(context());
    render(<ShipmentHistory />);
    expect(screen.getByRole('button', { name: 'Show shipment history' })).toHaveAttribute('aria-expanded', 'false');
    expect(mockLiveFeed).not.toHaveBeenCalled();
    expect(screen.queryByText(/TestDepot/)).not.toBeInTheDocument();
  });

  it('declares the feed only once the player asks for the history', async () => {
    mockUseGameData.mockReturnValue(context());
    render(<ShipmentHistory />);
    await open();
    expect(mockLiveFeed).toHaveBeenCalled();
  });

  it('can be put away again', async () => {
    mockUseGameData.mockReturnValue(context());
    render(<ShipmentHistory />);
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Hide shipment history' }));
    expect(screen.getByRole('button', { name: 'Show shipment history' })).toBeInTheDocument();
  });
});

describe('ShipmentHistory — what it shows', () => {
  it('reads a delivery as the full sentence, interval and all', async () => {
    mockUseGameData.mockReturnValue(context());
    render(<ShipmentHistory />);
    await open();
    expect(screen.getByText(
      'shipment of 100 Copper from TestMine #1 to TestDepot #1 (B) via TestTruck #12 was completed interval 22',
    )).toBeInTheDocument();
    expect(screen.getByText('Sent abroad')).toBeInTheDocument();
  });

  it('shows what ARRIVED from each nation, by resource — so you know what to pay for', async () => {
    mockUseGameData.mockReturnValue(context({
      gameFeed: [
        feedRow({ id: 1, event_type: 'shipment_received', nation: 'B', point_value: 0 }),
        feedRow({
          id: 2, event_type: 'shipment_received', nation: 'B', point_value: 0,
          body: 'Nation A shipped 7 Steel from TestMine #2 to TestDepot #1 (B) via TestTruck #12',
        }),
      ],
    }));
    render(<ShipmentHistory />);
    await open();
    expect(screen.getByText('Received from other nations')).toBeInTheDocument();
    expect(screen.getByText(/100 Copper · 7 Steel in 2 deliveries/)).toBeInTheDocument();
    // One badge per inbound row, so both deliveries are visibly from A.
    expect(screen.getAllByText('Received from A')).toHaveLength(2);
  });

  it('does not claim you received anything when you only sent', async () => {
    mockUseGameData.mockReturnValue(context());
    render(<ShipmentHistory />);
    await open();
    expect(screen.queryByText('Received from other nations')).not.toBeInTheDocument();
    expect(screen.getByText('Nations you have shipped to')).toBeInTheDocument();
  });

  it('still renders a pre-migration row, minus the parts it cannot know', async () => {
    mockUseGameData.mockReturnValue(context({
      gameFeed: [feedRow({ body: 'Nation A completed an external shipment of 1 Copper to Tier III Factory #1 (B)' })],
    }));
    render(<ShipmentHistory />);
    await open();
    expect(screen.getByText('shipment of 1 Copper to Tier III Factory #1 (B) was completed interval 22')).toBeInTheDocument();
  });

  it('ignores feed events that are not deliveries', async () => {
    mockUseGameData.mockReturnValue(context({
      gameFeed: [feedRow({ event_type: 'facility_built', body: 'Nation A built something' })],
    }));
    render(<ShipmentHistory />);
    await open();
    expect(screen.getByText('No completed deliveries yet.')).toBeInTheDocument();
  });

  it('pages back through older deliveries using the provider loader', async () => {
    const loadMoreFeed = vi.fn();
    mockUseGameData.mockReturnValue(context({ feedHasMore: true, loadMoreFeed }));
    render(<ShipmentHistory />);
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Load older deliveries' }));
    expect(loadMoreFeed).toHaveBeenCalledWith('nation');
  });

  it('disables the pager while a page is in flight', async () => {
    mockUseGameData.mockReturnValue(context({ feedHasMore: true, feedLoadingMore: true }));
    render(<ShipmentHistory />);
    await open();
    expect(screen.getByRole('button', { name: 'Loading older deliveries…' })).toBeDisabled();
  });

  it('has no accessibility violations, collapsed or open', async () => {
    mockUseGameData.mockReturnValue(context());
    const { container } = render(<ShipmentHistory />);
    expect(await axe(container)).toHaveNoViolations();
    await open();
    expect(await axe(container)).toHaveNoViolations();
  });
});
