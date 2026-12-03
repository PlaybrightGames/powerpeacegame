import { useGameData } from '../../GameContext';
import { useIntervalCountdown } from '../../hooks/useIntervalCountdown';

/**
 * The game's own state: the interval countdown, whether the clock is running, and where we are.
 *
 * One of four surfaces carrying the pause-freeze logic (admin, here, the main nav, the board).
 * The countdown comes straight from `useIntervalCountdown`, which reads the FROZEN
 * `paused_remaining_ms` while the game is paused rather than counting down to a stale
 * `next_interval_time` — the regression tests live beside this file.
 *
 * Kept whole, clock included, when World and Nation merged into Standings: the nav's countdown
 * duplicates the timer, but Status, Cycle and Interval appear nowhere else (founder, 2026-12-03).
 */
export function GameStatus() {
  const { gameState } = useGameData();
  const timerString = useIntervalCountdown();

  if (!gameState) {
    return <div style={{ color: '#fff', padding: '20px', textAlign: 'center' }}>Loading game state...</div>;
  }

  const isQueuedToPause = gameState.is_active && gameState.queue_action === 'pause';
  const statusText = isQueuedToPause
    ? 'GAME WILL PAUSE AT THE END OF THIS INTERVAL'
    : (gameState.is_active ? 'ACTIVE' : 'PAUSED');

  const timerColor = timerString === '00:00' ? '#ff4d4d' : '#00ff66';
  const statusColor = isQueuedToPause ? '#ffcc00' : (gameState.is_active ? '#00ff66' : '#ff4d4d');

  return (
    /*
     * ONE row: clock, status, cycle, interval, all the same size (founder, 2026-12-03 — "make the
     * clock/status portion smaller... they could all share the same row"). It used to be a 6rem
     * clock banner with three cards beneath, which took most of the screen for four numbers.
     *
     * `auto-fit` + `minmax(min(190px, 100%), 1fr)` is what makes one rule cover every width: four
     * across on a laptop, two on a tablet, one on a phone, with no breakpoint to maintain.
     */
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(190px, 100%), 1fr))', gap: '12px', textAlign: 'center' }}>
      <StatCard label="NEXT INTERVAL">
        <span style={{ fontSize: 'clamp(1.8rem, 4vw, 2.6rem)', fontWeight: 900, fontFamily: 'monospace', color: timerColor, lineHeight: 1 }}>
          {timerString}
        </span>
      </StatCard>
      <StatCard label="STATUS">
        {/* The queued-pause warning is a sentence, not a word, so it gets its own smaller size
            rather than forcing every card to be tall enough to hold it at 1.8rem. */}
        <span style={{ fontSize: isQueuedToPause ? '0.95rem' : '1.8rem', fontWeight: 'bold', color: statusColor, lineHeight: 1.2 }}>
          {statusText}
        </span>
      </StatCard>
      <StatCard label="CURRENT CYCLE">
        <span style={{ fontSize: 'clamp(1.8rem, 4vw, 2.6rem)', fontWeight: 'bold', color: '#fff', lineHeight: 1 }}>{gameState.cycle}</span>
      </StatCard>
      <StatCard label="INTERVAL">
        <span style={{ fontSize: 'clamp(1.8rem, 4vw, 2.6rem)', fontWeight: 'bold', color: '#fff', lineHeight: 1 }}>#{gameState.interval}</span>
      </StatCard>
    </div>
  );
}

/** One readout: a small grey label over a big value. `minHeight` keeps the four cards level. */
function StatCard({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ backgroundColor: '#111', padding: '14px 12px', borderRadius: '8px', border: '1px solid #222', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', gap: '8px', minHeight: '92px' }}>
      <span style={{ fontSize: '0.7rem', fontWeight: 'bold', letterSpacing: '1.5px', color: '#aaa' }}>{label}</span>
      {children}
    </div>
  );
}
