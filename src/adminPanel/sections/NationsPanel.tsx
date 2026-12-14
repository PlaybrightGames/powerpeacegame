import { useState } from 'react';
import { useGameData, useLiveFeed } from '../../GameContext';
import { nationColor, type ChosenColors } from '../../lib/nationPalette';
import { hostNationOrder } from '../../lib/adminAdjust';
import type { NationOverview } from '../adminApi';

/**
 * The quick-reference column: every nation, and the cross-nation game feed as a second tab.
 *
 * Founder, 2026-12-14: no on/off switch in the table (too easy to hit by accident) — the WHOLE row
 * opens the nation's window, where "playing" is switched. Playing nations are listed first.
 */
export interface NationsPanelProps {
  nations: NationOverview[] | null;
  chosen: ChosenColors;
  onOpen: (nationId: string) => void;
}

export function NationsPanel({ nations, chosen, onOpen }: NationsPanelProps) {
  const [tab, setTab] = useState<'nations' | 'feed'>('nations');

  return (
    <section className="ap-panel" aria-label="Nations and game feed">
      <div className="ap-subtabs" role="tablist" aria-label="Nations and game feed">
        <button
          type="button"
          role="tab"
          id="ap-tab-nations"
          aria-controls="ap-side-panel"
          aria-selected={tab === 'nations'}
          className="ap-subtab"
          onClick={() => setTab('nations')}
        >
          Nations
        </button>
        <button
          type="button"
          role="tab"
          id="ap-tab-feed"
          aria-controls="ap-side-panel"
          aria-selected={tab === 'feed'}
          className="ap-subtab"
          onClick={() => setTab('feed')}
        >
          Game feed
        </button>
      </div>
      <div role="tabpanel" id="ap-side-panel" aria-labelledby={tab === 'nations' ? 'ap-tab-nations' : 'ap-tab-feed'}>
        {tab === 'nations' ? (
          nations === null ? (
            <p className="ap-empty" style={{ padding: 12 }}>
              Loading nations…
            </p>
          ) : (
            <NationsTable nations={nations} chosen={chosen} onOpen={onOpen} />
          )
        ) : (
          <AdminFeed />
        )}
      </div>
    </section>
  );
}

function NationsTable({
  nations,
  chosen,
  onOpen,
}: {
  nations: NationOverview[];
  chosen: ChosenColors;
  onOpen: (id: string) => void;
}) {
  const ordered = hostNationOrder(nations);
  const playing = ordered.filter((n) => n.is_active);
  const notPlaying = ordered.filter((n) => !n.is_active);

  // The row takes the click; the button inside it is what a keyboard reaches (its click bubbles up
  // to the row, so it needs no handler of its own).
  const row = (n: NationOverview) => {
    const color = n.is_active ? nationColor(n.id, chosen) : '#a0a0a0';
    return (
      <tr key={n.id} className="ap-row-click" onClick={() => onOpen(n.id)}>
        <td>
          <button type="button" className="ap-nation-btn" style={{ color }}>
            <span className="ap-dot" style={{ background: n.is_active ? color : '#555' }} aria-hidden="true" />
            Nation {n.id}
          </button>
        </td>
        <td className={`ap-num ${n.is_active ? 'ap-gold' : 'ap-off'}`}>${n.treasury.toLocaleString('en-US')}</td>
        <td className="ap-num">{n.points}</td>
      </tr>
    );
  };

  return (
    <>
      {playing.length === 0 && (
        <p className="ap-hint" style={{ padding: '8px 12px 0' }}>
          No nation is playing yet, so players see an empty leaderboard. Open a nation to switch it on.
        </p>
      )}
      <table className="ap-table">
        <caption className="ap-hint" style={{ textAlign: 'left', padding: '8px 12px', captionSide: 'top' }}>
          {playing.length} of {ordered.length} playing. Click a nation for everything about it.
        </caption>
        <thead>
          <tr>
            <th scope="col">Nation</th>
            <th scope="col" className="ap-num">
              Treasury
            </th>
            <th scope="col" className="ap-num">
              Pts
            </th>
          </tr>
        </thead>
        {playing.length > 0 && (
          <tbody>
            <tr className="ap-group-row">
              <td colSpan={3}>Playing</td>
            </tr>
            {playing.map(row)}
          </tbody>
        )}
        {notPlaying.length > 0 && (
          <tbody>
            <tr className="ap-group-row">
              <td colSpan={3}>Not playing</td>
            </tr>
            {notPlaying.map(row)}
          </tbody>
        )}
      </table>
    </>
  );
}

/**
 * Every nation's events, newest first, paged. Reads `adminFeed` (not the nation-scoped `gameFeed`)
 * and declares it with useLiveFeed ONLY while this tab is on screen (CLAUDE.md: displaying implies
 * declaring — the feed is a large share of every refetch).
 */
function AdminFeed() {
  useLiveFeed();
  const { adminFeed, adminFeedHasMore, feedLoadingMore, loadMoreFeed } = useGameData();
  const events = [...adminFeed].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  return (
    <div style={{ padding: 10, maxHeight: '70vh', overflowY: 'auto' }}>
      {events.length === 0 ? (
        <p className="ap-empty">No game events yet.</p>
      ) : (
        events.map((n) => (
          <div key={n.id} className="ap-item">
            <div>{n.body}</div>
            <div className="ap-item-meta">
              Interval {n.interval} · Cycle {n.cycle} ·{' '}
              <span className={n.point_value > 0 ? 'ap-pos' : n.point_value < 0 ? 'ap-neg' : ''}>
                {n.point_value > 0 ? '+' : ''}
                {n.point_value} pts
              </span>
            </div>
          </div>
        ))
      )}
      <div aria-live="polite" aria-busy={feedLoadingMore}>
        {adminFeedHasMore && (
          <button type="button" className="ap-btn" onClick={() => void loadMoreFeed('all')} disabled={feedLoadingMore}>
            {feedLoadingMore ? 'Loading older events…' : 'Load older events'}
          </button>
        )}
        {!adminFeedHasMore && events.length > 0 && <p className="ap-empty">Start of the game’s history.</p>}
      </div>
    </div>
  );
}
