import { describe, it, expect } from 'vitest';
import {
  arrivalIntervalLabel,
  formatIntervals,
  gameTime,
  intervalFraction,
  isPaused,
  PAUSED_NOTICE,
  type GameClock,
} from './gameClock';

const T = Date.parse('2026-11-29T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const running = (over: Partial<GameClock> = {}): GameClock => ({
  interval: 12,
  nextIntervalTime: iso(T + 30_000),
  intervalMs: 60_000,
  isActive: true,
  pausedRemainingMs: null,
  ...over,
});

describe('gameTime — the interval counter, not the time of day', () => {
  it('is the interval plus how far through it the game is', () => {
    expect(gameTime(running(), T)).toBeCloseTo(12.5);
    expect(gameTime(running({ nextIntervalTime: iso(T + 60_000) }), T)).toBeCloseTo(12);
    expect(gameTime(running({ nextIntervalTime: iso(T + 15_000) }), T)).toBeCloseTo(12.75);
  });

  it('waits at the interval boundary when the server tick is late', () => {
    // Never past the end of the interval: the board must not draw a state the rules have not reached.
    expect(gameTime(running({ nextIntervalTime: iso(T - 10 * 60_000) }), T)).toBeCloseTo(13);
  });

  it('freezes while paused, whatever the wall clock does', () => {
    const paused = running({ isActive: false, pausedRemainingMs: 30_000 });
    expect(gameTime(paused, T)).toBeCloseTo(12.5);
    expect(gameTime(paused, T + 60 * 60 * 1000)).toBeCloseTo(12.5); // an hour later, same moment
  });

  it('does not depend on the interval LENGTH for where a journey is', () => {
    // The founder's complaint: a trip quoted in intervals must stay that many intervals when the
    // host changes the pace. Game time moves at the same counter whatever a minute is worth.
    const short = gameTime(running({ intervalMs: 60_000, nextIntervalTime: iso(T + 30_000) }), T);
    const long = gameTime(running({ intervalMs: 600_000, nextIntervalTime: iso(T + 300_000) }), T);
    expect(short).toBeCloseTo(long); // both half way through interval 12
  });

  it('survives a clock that has not loaded yet', () => {
    expect(gameTime({ interval: null, nextIntervalTime: null, intervalMs: 60_000, isActive: null, pausedRemainingMs: null }, T)).toBe(0);
    expect(intervalFraction(running({ intervalMs: 0 }), T)).toBe(0);
    // A null counter is 0 whatever else the row says — game_time() sums to null and coalesces to 0.
    expect(gameTime(running({ interval: null }), T)).toBe(0);
  });

  // MILITARY_GEOMETRY.md C6: the board and the server's geometry must agree on where the game is,
  // or a piece is hit somewhere other than where it is drawn.
  it('stops the clock whenever is_active is not true — null included, as game_time() reads it', () => {
    const nullActive = running({ isActive: null, pausedRemainingMs: 30_000 });
    expect(gameTime(nullActive, T)).toBeCloseTo(12.5);
    expect(gameTime(nullActive, T + 60 * 60 * 1000)).toBeCloseTo(12.5); // frozen, like a pause
  });

  it('reads a pause with no remaining time recorded as the END of the interval, as game_time() does', () => {
    // coalesce(paused_remaining_ms, 0): nothing left, so the fraction is 1.
    expect(gameTime(running({ isActive: false, pausedRemainingMs: null }), T)).toBe(13);
    expect(gameTime(running({ isActive: null, pausedRemainingMs: null }), T)).toBe(13);
  });
});

describe('isPaused', () => {
  it('is true only when the game explicitly says so', () => {
    expect(isPaused({ isActive: false })).toBe(true);
    expect(isPaused({ isActive: true })).toBe(false);
    expect(isPaused({ isActive: null })).toBe(false); // not loaded is not paused
  });
  it('has a notice that says what you can still do', () => {
    expect(PAUSED_NOTICE).toMatch(/look/i);
  });
});

describe('telling the player when it lands', () => {
  it('names the interval a journey arrives in', () => {
    expect(arrivalIntervalLabel(14.2)).toBe('interval 15'); // part way through 14 means it lands in 15
    expect(arrivalIntervalLabel(15)).toBe('interval 15');
    expect(arrivalIntervalLabel(null)).toBe('—');
  });

  it('says how long a trip takes in intervals', () => {
    expect(formatIntervals(2)).toBe('2 intervals');
    expect(formatIntervals(1)).toBe('1 interval');
    expect(formatIntervals(0.4)).toBe('under an interval');
    expect(formatIntervals(0)).toBe('no time');
    expect(formatIntervals(-1)).toBe('—');
  });
});
