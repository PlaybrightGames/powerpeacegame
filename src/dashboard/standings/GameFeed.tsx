import { useGameData, useLiveFeed } from '../../GameContext';
import { InfoTooltip } from '../InfoTooltip';
import '../../styles/adminStyles.css';

/**
 * Your nation's own event history — what the points above were actually earned on, and the record
 * a player appeals to when they dispute something that happened intervals ago.
 *
 * Because it is a dispute record, "how far back can you see" is a correctness property, not a nicety.
 * Two things that used to break it:
 *
 *   • The rows arrived as the newest N events across ALL nations and were filtered to this nation
 *     here, in JS. With 26 nations writing events concurrently, that left roughly N/26 of your own
 *     — eleven rows out of fifty. `gameFeed` is now scoped per nation in the query, so the filter
 *     that used to live here is gone and N means N of YOUR events.
 *   • There was no way to see anything past the first N at all. `loadMoreFeed` pages back through
 *     the rest on demand, so the ceiling is the whole history rather than one page.
 *
 * Deliberately lazy: a player who never asks for older events costs one page, and the whole feed
 * is read by every player on every refresh, so that default matters at a hundred players. A player
 * settling an argument pays for the pages they actually ask for, and nobody else does.
 */
export function GameFeedView() {
  // Declares that the feed is on screen. The provider does not fetch the feed page at all unless
  // something says this — it is 10.1 kB of an 18 kB refetch, and on every other panel nobody is
  // reading it. Mounting fetches it; what was last held shows meanwhile, so nothing flashes empty.
  useLiveFeed();
  const { gameFeed, nation, feedHasMore, feedLoadingMore, loadMoreFeed } = useGameData();

  // Newest first. No nation filter: `gameFeed` is this nation's feed by construction now.
  const events = [...gameFeed].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );

  return (
    <div className="admin-notification-container" style={{ backgroundColor: '#111', width: '100%' }}>
      <div className="admin-notification-header">
        <span className="admin-notification-title">
          Nation {nation?.id} Game Feed ({events.length}
          {feedHasMore ? '+' : ''} events)
        </span>
        <InfoTooltip label="About the game feed">
          The game feed shows all recent game events associated with your nation. This is useful
          for resolving disputes over past events. Older events load when you ask for them — none
          of your history is ever deleted.
        </InfoTooltip>
      </div>
      <div className="admin-notification-body">
        {events.length === 0 ? (
          <div className="admin-notification-empty">No game events</div>
        ) : (
          events.map((n) => (
            <div key={n.id} style={{ display: 'block' }} className="admin-notification-item">
              <div className="admin-notification-item-body">{n.body}</div>
              <div>
                Interval: {n.interval} | Cycle: {n.cycle} |
                <span style={{ color: n.point_value > 0 ? 'green' : 'red' }}>
                  {' Points: '}
                  {n.point_value > 0 && '+'}
                  {n.point_value}
                </span>
              </div>
            </div>
          ))
        )}
        {/* `aria-live` so a screen-reader user hears that more arrived — without it the button
            appears to do nothing, because the new rows land above the fold they are reading. */}
        <div aria-live="polite" aria-busy={feedLoadingMore}>
          {feedHasMore && (
            <button
              type="button"
              onClick={() => void loadMoreFeed('nation')}
              disabled={feedLoadingMore}
            >
              {feedLoadingMore ? 'Loading older events…' : 'Load older events'}
            </button>
          )}
          {!feedHasMore && events.length > 0 && (
            <div className="admin-notification-empty">Start of this nation&rsquo;s history.</div>
          )}
        </div>
      </div>
    </div>
  );
}
