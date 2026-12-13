/**
 * ShipmentHistory — what has been delivered, in and out, and who you may owe for it.
 *
 * There is no shipment-history table: `complete_shipment` DELETES the shipment row once the cargo
 * is unloaded, so the `game_feed` rows it writes are the only lasting record a delivery happened.
 *
 * OPT-IN ON PURPOSE. Reading `gameFeed` means DECLARING it with `useLiveFeed()`, and the feed is the
 * single biggest part of a refetch — ~10 kB of an 18 kB round trip. Charging every visitor to the
 * Shipments tab for history most of them are not reading is exactly the kind of cost this game
 * cannot afford on the Supabase free tier. So the hook lives in a CHILD that is not mounted until
 * the player asks for it (founder, 2026-12-12): no button press, no fetch. Hooks cannot be called
 * conditionally, which is why this is two components rather than one with an `if`.
 */
import { useState } from 'react';
import { useGameData, useLiveFeed } from '../../GameContext';
import { InfoTooltip } from '../InfoTooltip';
import {
  shipmentHistory, tradePartners, receivedByNation, describeShipment,
} from '../../lib/shipmentHistory';
import '../../styles/economyStyles.css';

export function ShipmentHistory() {
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <section className="summary-container" style={{ marginTop: '1rem' }}>
        <header
          className="consumption-header"
          style={{ display: 'flex', alignItems: 'center', gap: '20px', flexWrap: 'wrap' }}
        >
          <h3 className="settlement-title" style={{ margin: 0 }}>
            Delivery History
          </h3>
          <button
            type="button"
            className="btn-primary"
            aria-expanded={false}
            onClick={() => setOpen(true)}
          >
            Show shipment history
          </button>
          <InfoTooltip label="About delivery history" glyph="i">
            Every delivery completed, in and out, with what each nation has sent you. It is kept out
            of the way until you ask for it because loading it fetches your nation&rsquo;s whole
            event feed.
          </InfoTooltip>
        </header>
      </section>
    );
  }

  return <ShipmentHistoryBody onHide={() => setOpen(false)} />;
}

function ShipmentHistoryBody({ onHide }: { onHide: () => void }) {
  // Declares the feed. Nothing above this component reads it, so the fetch starts here and stops
  // when this unmounts — which is the whole point of the button.
  useLiveFeed();
  const { gameFeed, feedHasMore, feedLoadingMore, loadMoreFeed } = useGameData();

  const records = shipmentHistory(gameFeed ?? []);
  const received = receivedByNation(records);
  const sentTo = tradePartners(records);

  return (
    <section className="summary-container" style={{ marginTop: '1rem' }}>
      <header
        className="consumption-header"
        style={{ display: 'flex', alignItems: 'center', gap: '20px', flexWrap: 'wrap' }}
      >
        <h3 className="settlement-title" style={{ margin: 0 }}>
          Delivery History
        </h3>
        <span className="sub-text">
          {records.length}
          {feedHasMore ? '+' : ''} deliveries
        </span>
        <button type="button" className="btn-secondary" aria-expanded onClick={onHide}>
          Hide shipment history
        </button>
        <InfoTooltip label="About delivery history" glyph="i">
          Every delivery completed, newest first. The shipment itself is cleared once the cargo is
          unloaded, so this is drawn from your nation&rsquo;s game feed.
        </InfoTooltip>
      </header>

      {/* The reason this panel exists: what arrived, from whom, in what — so you know what to pay. */}
      {received.length > 0 && (
        <div style={{ marginTop: '0.8rem' }}>
          <h4 style={{ margin: '0 0 0.4rem' }}>Received from other nations</h4>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            {received.map((r) => (
              <span key={r.nation} className="resource-item" style={{ padding: '0.5rem 0.9rem' }}>
                <strong>Nation {r.nation}</strong>
                <span className="sub-text" style={{ marginLeft: 8 }}>
                  {r.resources.map((x) => `${x.amount} ${x.resource}`).join(' · ')}
                  {' in '}
                  {r.shipments} {r.shipments === 1 ? 'delivery' : 'deliveries'}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {sentTo.length > 0 && (
        <div style={{ marginTop: '0.8rem' }}>
          <h4 style={{ margin: '0 0 0.4rem' }}>Nations you have shipped to</h4>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            {sentTo.map((p) => (
              <span key={p.nation} className="resource-item" style={{ padding: '0.4rem 0.8rem' }}>
                <strong>Nation {p.nation}</strong>
                <span className="sub-text" style={{ marginLeft: 8 }}>
                  {p.shipments} {p.shipments === 1 ? 'delivery' : 'deliveries'} · {p.units} units
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="facility-grid" style={{ marginTop: '1rem' }}>
        {records.length === 0 ? (
          <div className="admin-notification-empty">No completed deliveries yet.</div>
        ) : (
          records.map((r) => (
            <div key={r.id} className="resource-item" style={{ display: 'block', padding: '0.7rem 1rem' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' }}>
                <span
                  className="cost-label"
                  style={{
                    color: r.direction === 'received' ? '#9fe0a8' : r.kind === 'external' ? '#8fc7ff' : '#cfcfcf',
                    fontWeight: 'bold',
                  }}
                >
                  {r.direction === 'received'
                    ? `Received from ${r.sender ?? 'another nation'}`
                    : r.kind === 'external'
                      ? 'Sent abroad'
                      : 'Internal'}
                </span>
                <span>{describeShipment(r)}</span>
              </div>
              <div className="sub-text">
                Cycle {r.cycle}
                {r.points !== 0 ? ` · ${r.points > 0 ? '+' : ''}${r.points} points` : ''}
              </div>
            </div>
          ))
        )}
      </div>

      {/* The feed arrives one page at a time, so an old delivery can sit several pages back. Paging
          uses the provider's own loader rather than a bigger first fetch nobody else needs.
          `aria-live` because the new rows land above what a screen-reader user is reading. */}
      <div aria-live="polite" aria-busy={feedLoadingMore} style={{ marginTop: '0.6rem' }}>
        {feedHasMore && (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void loadMoreFeed('nation')}
            disabled={feedLoadingMore}
          >
            {feedLoadingMore ? 'Loading older deliveries…' : 'Load older deliveries'}
          </button>
        )}
        {!feedHasMore && records.length > 0 && (
          <div className="admin-notification-empty">Start of this nation&rsquo;s history.</div>
        )}
      </div>
    </section>
  );
}
