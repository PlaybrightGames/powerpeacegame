import React, { useMemo, useState } from 'react';
import { useGameData, useLiveBoard } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import { classifyRpcMessage } from '../../lib/rpcStatus';
import { energySources, energyTargets } from '../../lib/energyTransfer';
import '../../styles/economyStyles.css';

/**
 * Send Energy (founder, 2026-12-26): move energy instantly from one of your own pieces on the board
 * to any settlement or facility on the same planet — yours or another nation's. Energy from a Snow
 * Cell Power Plant may go to any planet. `send_energy` (20261227051956) checks every rule again.
 *
 * Mounted only while open: it declares the board (`useLiveBoard`) to list other nations' pieces,
 * and the board is one of the gated fetches that must not run unless something shows it.
 */
export function SendEnergyDialog({ onClose }: { onClose: () => void }) {
  useLiveBoard();
  const { profile, settlements, facilities, boardPieces, planets, facilityTypes, refresh } = useGameData();
  const nationId = profile?.nation_id ?? null;

  const [fromKey, setFromKey] = useState('');
  const [toKey, setToKey] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const sources = useMemo(
    () => energySources(nationId, settlements ?? [], facilities ?? []),
    [nationId, settlements, facilities],
  );
  const source = sources.find((s) => `${s.kind}:${s.id}` === fromKey) ?? null;

  const noResourceTypes = useMemo(
    () => new Set((facilityTypes ?? []).filter((t) => t.holds_resources === false).map((t) => t.facility_type)),
    [facilityTypes],
  );
  const targets = useMemo(() => {
    const name = (id: string) => planets?.find((p) => p.planet_id === id)?.name ?? id;
    return energyTargets(source, boardPieces ?? [], nationId, noResourceTypes, name);
  }, [source, boardPieces, nationId, noResourceTypes, planets]);
  const target = targets.find((t) => `${t.kind}:${t.id}` === toKey) ?? null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const n = Number(amount);
    if (!source || !target) return setError('Pick where the energy comes from and where it goes.');
    if (!Number.isInteger(n) || n < 1) return setError('Send a whole amount of energy, 1 or more.');
    if (n > source.energy) return setError(`${source.label} has only ${source.energy.toLocaleString()} energy.`);
    setBusy(true);
    const { data, error: rpcError } = await supabase.rpc('send_energy', {
      p_from_kind: source.kind,
      p_from_id: source.id,
      p_to_kind: target.kind,
      p_to_id: target.id,
      p_amount: n,
    });
    setBusy(false);
    if (rpcError) return setError(rpcError.message);
    if (classifyRpcMessage(data) !== 'success') return setError(String(data ?? 'The energy was not sent.'));
    await refresh();
    onClose();
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby="send-energy-title">
        <h4 id="send-energy-title">Send Energy</h4>
        <p style={{ fontSize: 'small', marginTop: 0 }}>
          Energy moves at once to any settlement or facility on the same planet — yours or another
          nation's. Only energy from a Snow Cell Power Plant can go to another planet.
        </p>
        {sources.length === 0 ? (
          <p>None of your pieces on the board has any energy to send.</p>
        ) : (
          <form onSubmit={submit}>
            <div className="input-group">
              <label htmlFor="energy-from">From</label>
              <select
                id="energy-from"
                className="modal-select"
                required
                value={fromKey}
                onChange={(e) => {
                  setFromKey(e.target.value);
                  setToKey('');
                }}
              >
                <option value="" disabled>
                  Pick one of your pieces...
                </option>
                {sources.map((s) => (
                  <option key={`${s.kind}:${s.id}`} value={`${s.kind}:${s.id}`}>
                    {s.label} — {s.energy.toLocaleString()} energy{s.crossPlanet ? ' (any planet)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="input-group">
              <label htmlFor="energy-to">To</label>
              <select
                id="energy-to"
                className="modal-select"
                required
                disabled={!source}
                value={toKey}
                onChange={(e) => setToKey(e.target.value)}
              >
                <option value="" disabled>
                  {source && targets.length === 0 ? 'Nothing on the board can receive it' : 'Pick where it goes...'}
                </option>
                {targets.map((t) => (
                  <option key={`${t.kind}:${t.id}`} value={`${t.kind}:${t.id}`}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="input-group">
              <label htmlFor="energy-amount">Amount</label>
              <input
                id="energy-amount"
                type="number"
                min={1}
                step={1}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </div>

            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}

            <div className="modal-actions">
              <button type="button" onClick={onClose} className="btn-secondary">
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={busy}>
                {busy ? 'Sending…' : 'Send'}
              </button>
            </div>
          </form>
        )}
        {sources.length === 0 && (
          <div className="modal-actions">
            <button type="button" onClick={onClose} className="btn-secondary">
              Close
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
