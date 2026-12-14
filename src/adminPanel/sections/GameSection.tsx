import { useState } from 'react';
import { supabase } from '../../supabaseClient';
import { classifyRpcMessage } from '../../lib/rpcStatus';
import { resolveIntervalMs } from '../../lib/interval';
import { resolveSpinDirection, type SpinDirection } from '../../lib/rotation';
import type { gameStateData, Planet } from '../../types';
import type { AdminStatus } from '../adminUi';

export interface GameSectionProps {
  gameState: gameStateData;
  planets: readonly Planet[];
  refresh: () => Promise<void> | void;
  report: (status: AdminStatus) => void;
  /** Restart runs through the same advance the header's button uses. */
  advance: () => Promise<void>;
}

/** Game settings: how long an interval is, which way each planet turns, and restarting. */
export function GameSection({ gameState, planets, refresh, report, advance }: GameSectionProps) {
  const currentMinutes = resolveIntervalMs(gameState.interval_length_ms) / 60000;
  const [minutes, setMinutes] = useState(String(currentMinutes));
  const [busy, setBusy] = useState(false);
  const [confirmRestart, setConfirmRestart] = useState(false);

  const saveInterval = async () => {
    const value = Number(minutes);
    const ms = Math.round(value * 60_000);
    // Mirrors the database's own check, so a bad value gets a clear message instead of a raw
    // constraint violation.
    if (!Number.isFinite(ms) || ms < 30_000) {
      report({ tone: 'error', message: 'An interval must be at least 0.5 minutes.' });
      return;
    }
    setBusy(true);
    const { error } = await supabase.from('game_state').update({ interval_length_ms: ms }).eq('id', gameState.id);
    setBusy(false);
    if (error) report({ tone: 'error', message: error.message });
    else {
      report({ tone: 'success', message: `Intervals will be ${value} min long from the next one.` });
      await refresh();
    }
  };

  const setSpin = async (planet: Planet, direction: SpinDirection) => {
    const { data, error } = await supabase.rpc('set_planet_spin_direction', {
      p_planet_id: planet.planet_id,
      p_direction: direction,
    });
    if (error) report({ tone: 'error', message: error.message });
    else if (classifyRpcMessage(data) === 'error') report({ tone: 'error', message: String(data) });
    else {
      report({ tone: 'success', message: `${planet.name ?? planet.planet_id} now turns ${direction === 'clockwise' ? 'clockwise' : 'counter-clockwise'}.` });
      // Refetch rather than wait on realtime, which is not reliably delivering changes.
      await refresh();
    }
  };

  const restart = async () => {
    setConfirmRestart(false);
    setBusy(true);
    // Restart is a full reset inside interval_update(), queued and then run by one advance.
    const { error } = await supabase.from('game_state').update({ queue_action: 'restart' }).eq('id', gameState.id);
    if (error) report({ tone: 'error', message: error.message });
    else await advance();
    setBusy(false);
  };

  const changed = Number(minutes) !== currentMinutes;

  return (
    <section aria-labelledby="ap-game-title">
      <h2 id="ap-game-title" className="ap-section-title">
        Game settings
      </h2>

      <div className="ap-grid">
        <div className="ap-card">
          <h3>Interval length</h3>
          <form
            className="ap-row"
            onSubmit={(e) => {
              e.preventDefault();
              void saveInterval();
            }}
          >
            <label className="ap-row">
              <input
                type="number"
                min={0.5}
                step={0.5}
                className="ap-input ap-input-num"
                value={minutes}
                onChange={(e) => setMinutes(e.target.value)}
                aria-label="Interval length in minutes"
              />
              <span className="ap-muted">minutes</span>
            </label>
            <button type="submit" className="ap-btn ap-btn-primary" disabled={busy || !changed}>
              Save
            </button>
          </form>
          <p className="ap-hint">Takes effect from the next interval, so nobody loses time mid-decision.</p>
        </div>

        <div className="ap-card">
          <h3>Planet spin</h3>
          <p className="ap-hint">One full turn per cycle. Changing it mid-cycle makes the planet jump to its mirrored position; at a cycle boundary it is seamless.</p>
          {planets.map((p) => {
            const name = p.name ?? p.planet_id;
            return (
              <label key={p.planet_id} className="ap-row" style={{ justifyContent: 'space-between' }}>
                <span>{name}</span>
                <select
                  className="ap-select"
                  aria-label={`${name} spin direction`}
                  value={resolveSpinDirection(p.spin_direction)}
                  onChange={(e) => void setSpin(p, e.target.value as SpinDirection)}
                >
                  <option value="clockwise">Clockwise</option>
                  <option value="counterclockwise">Counter-clockwise</option>
                </select>
              </label>
            );
          })}
        </div>

        <div className="ap-card ap-card-danger">
          <h3>Restart the game</h3>
          <p className="ap-hint">Resets the whole game to its starting state at once. This cannot be undone.</p>
          {confirmRestart ? (
            <div className="ap-row" role="group" aria-label="Confirm restart">
              <span>Restart the game now?</span>
              <button type="button" className="ap-btn ap-btn-danger" onClick={() => void restart()} disabled={busy}>
                Yes, restart
              </button>
              <button type="button" className="ap-btn" onClick={() => setConfirmRestart(false)}>
                Cancel
              </button>
            </div>
          ) : (
            <div className="ap-row">
              <button type="button" className="ap-btn ap-btn-danger" onClick={() => setConfirmRestart(true)} disabled={busy}>
                Restart game…
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
