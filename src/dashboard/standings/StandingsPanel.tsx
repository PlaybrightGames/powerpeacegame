import React from 'react';
import { GameStatus } from './GameStatus';
import { Leaderboard } from './Leaderboard';
import { PointsBreakdown } from './PointsBreakdown';
import { GameFeedView } from './GameFeed';

/**
 * Standings — who is winning, how you earned your own score, and what the game clock is doing.
 *
 * This is the old World and Nation tabs merged (founder, 2026-12-03: "both are points/leaderboard
 * and the interval clock there is somewhat redundant now"). They were two tabs showing the same
 * subject from two distances: World ranked every nation, Nation itemised yours. Splitting them
 * meant comparing your score to the leaderboard cost a tab change.
 *
 * The clock section came over whole. The nav's countdown does duplicate the timer, but STATUS,
 * CURRENT CYCLE and INTERVAL appear nowhere else in the game, so dropping the section would have
 * lost them.
 *
 * Layout: the status band across the top, then three columns that WRAP — side by side while there
 * is room, one under another on a phone. Columns rather than sub-tabs because the whole point of
 * merging was to see your score and the leaderboard at the same time.
 */
const ROOT_STYLE: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '20px',
  padding: 'clamp(8px, 2vw, 20px)',
  boxSizing: 'border-box',
  minHeight: '95vh',
  backgroundColor: '#121212',
  color: '#fff',
};
const COLUMNS_STYLE: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'flex-start',
  gap: '20px',
};
/** `minWidth: 0` is what lets a column shrink below its content — without it the row never wraps. */
const COLUMN_STYLE: React.CSSProperties = { flex: '1 1 320px', minWidth: 0 };

export default function StandingsPanel() {
  return (
    <div style={ROOT_STYLE}>
      <GameStatus />

      <div style={COLUMNS_STYLE}>
        <div style={COLUMN_STYLE}><Leaderboard /></div>
        <div style={COLUMN_STYLE}><PointsBreakdown /></div>
        <div style={COLUMN_STYLE}><GameFeedView /></div>
      </div>
    </div>
  );
}
