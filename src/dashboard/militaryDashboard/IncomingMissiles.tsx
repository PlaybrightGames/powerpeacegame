import React, { useEffect, useId, useMemo, useState } from 'react';
import { useGameData, useLiveBoard } from '../../GameContext';
import { radarCoverage, type RadarCoverage } from '../../lib/combat';
import { gameTime } from '../../lib/gameClock';
import { clockFromGameState } from './combatClock';
import { coverageLabel, coversAnything, incomingRows, landsInLabel, shootDownNote } from './incomingList';

/** How often "lands in" is re-read while the game runs. */
const TICK_MS = 1000;

/**
 * Incoming missiles, on the Military screen (`MILITARY_DESIGN.md` §5.2 E2).
 *
 * A nation sees a missile coming only through a radar: a Defense Radar attached to a host on the
 * board watches the whole planet that host stands on; one on a Missile Satellite watches everywhere
 * (rule 7; D13). Which missiles those are comes from the same helpers the board's Incoming missiles
 * panel uses (`incomingStrikes` / `radarCoverage`), so the two screens always list the same ones.
 * Shooting one down is done on the board, where the interceptors and their reach are drawn: only a
 * Cruise Missile can be shot down, only by a Cruise Missile, and it uses one of the interceptor's
 * host's attacks (founder, 2026-12-16 — R2-1, R2-2).
 *
 * Missiles in the air are board data (scaling invariant 1). The list therefore declares the board
 * (`useLiveBoard`) — but only once the nation has a radar that watches something: without one it
 * cannot see any missile, so there is nothing to fetch, and the panel says how to get a radar
 * instead. That keeps the Military screen off the board's reads for every nation without radar.
 */
export function IncomingMissiles() {
  const { units, facilities } = useGameData();
  const headingId = useId();
  const coverage = useMemo(() => radarCoverage(units ?? [], facilities ?? []), [units, facilities]);

  return (
    <section style={s.container} aria-labelledby={headingId}>
      <h2 id={headingId} style={s.title}>Incoming missiles</h2>
      {coversAnything(coverage) ? (
        <IncomingMissilesLive coverage={coverage} />
      ) : (
        <p style={s.note}>
          You have no radar on the board, so you cannot see missiles coming. Attach a Defense Radar to a piece on the
          board — or to a Military Base — to watch the planet it stands on; on a Missile Satellite it watches everywhere.
        </p>
      )}
    </section>
  );
}

function IncomingMissilesLive({ coverage }: { coverage: RadarCoverage }) {
  useLiveBoard();
  const { missileStrikes, nationId, gameState, planets, units, facilities, settlements } = useGameData();
  const clock = clockFromGameState(gameState);
  const running = clock.isActive === true;
  const [now, setNow] = useState(() => Date.now());

  // "Lands in" counts down with the game clock. Only while it runs: a paused game is frozen, and so
  // is every missile in it.
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [running]);

  const t = gameTime(clock, now);
  const rows = incomingRows(missileStrikes ?? [], nationId, coverage, t, planets ?? [], {
    units: units ?? [],
    facilities: facilities ?? [],
    settlements: settlements ?? [],
  });

  return (
    <>
      <p style={s.note}>Your radar watches {coverageLabel(coverage, planets ?? [])}.</p>
      {rows.length === 0 ? (
        <p style={s.calm}>No missiles are headed anywhere your radar watches.</p>
      ) : (
        <ul style={s.list}>
          {rows.map((row) => (
            <li key={row.id} style={s.item}>
              <div style={s.headline}>
                <strong>{row.missile}</strong> from {row.from} → {row.target}
              </div>
              <div style={s.line}>{landsInLabel(row.landsIn, clock.intervalMs, running)} · {row.effect}</div>
              {row.yoursThere.length > 0 && (
                <div style={s.danger}>Your pieces there: {row.yoursThere.join(', ')}</div>
              )}
              <div style={s.line}>{shootDownNote(row.interceptable, row.missile)}</div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// Text colours chosen for at least 4.5:1 on the panel's #121212 (WCAG 1.4.3).
const s: Record<string, React.CSSProperties> = {
  // Full width, like the rosters below it (founder, 2026-12-03: the panels are the same size).
  container: { backgroundColor: '#121212', color: '#e0e0e0', padding: '1.25rem', borderRadius: '8px', border: '1px solid #333', width: '100%', boxSizing: 'border-box' },
  title: { margin: '0 0 0.75rem', fontSize: '0.9rem', fontWeight: 700, textTransform: 'uppercase', color: '#bbb', letterSpacing: '0.05em' },
  note: { margin: '0 0 8px', fontSize: '0.85rem', color: '#bbb', lineHeight: 1.45 },
  calm: { margin: 0, fontSize: '0.85rem', color: '#a5e8bd' },
  list: { listStyle: 'none', margin: 0, padding: 0 },
  item: { borderLeft: '4px solid #e57373', background: 'rgba(198,40,40,0.10)', borderRadius: '4px', padding: '8px 10px', marginBottom: '8px' },
  headline: { fontSize: '0.9rem', color: '#fff' },
  line: { fontSize: '0.8rem', color: '#ccc', marginTop: '4px', lineHeight: 1.4 },
  danger: { fontSize: '0.8rem', color: '#ffcdd2', marginTop: '4px', fontWeight: 600 },
};
