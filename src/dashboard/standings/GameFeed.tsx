import { useGameData } from '../../GameContext';
import type { GameFeed as GameFeedEvent } from '../../types';
import { InfoTooltip } from '../InfoTooltip';
import '../../styles/adminStyles.css';

/** Your nation's own event history — what the points above were actually earned on. */
export function GameFeedView() {
  const { gameFeed, nation } = useGameData();
  const filtered = gameFeed
    .filter((event: GameFeedEvent) => event.nation === nation?.id)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  return (
    <div className="admin-notification-container" style={{ backgroundColor: '#111', width: '100%' }}>
      <div className="admin-notification-header">
        <span className="admin-notification-title">Nation {nation?.id} Game Feed ({filtered.length} events)</span>
        <InfoTooltip label="About the game feed">
          The game feed shows all recent game events associated with your nation. This is useful for resolving disputes over past events.
        </InfoTooltip>
      </div>
      <div className="admin-notification-body">
        {filtered.length === 0 ? (
          <div className="admin-notification-empty">No game events</div>
        ) : (
          filtered.map(n => (
            <div key={n.id} style={{ display: 'block' }} className="admin-notification-item">
              <div className="admin-notification-item-body">{n.body}</div>
              <div>
                Interval: {n.interval} | Cycle: {n.cycle} |
                <span style={{ color: n.point_value > 0 ? 'green' : 'red' }}>
                  {' Points: '}
                  {(n.point_value) > 0 && '+'}
                  {(n.point_value)}
                </span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
