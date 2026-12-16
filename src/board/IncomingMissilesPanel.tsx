/**
 * IncomingMissilesPanel — missiles your radar sees coming (founder's rule 7, Q1, 2026-12-15).
 *
 * Shown only while at least one is in the air toward a cell your radar watches (a radar on a placed
 * host watches its planet; one on a Missile Satellite watches everywhere). Each lists what it is
 * aimed at, a lands-in countdown, and a **Shoot down** button for every Cruise Missile you have
 * attached to a host on the board — only a Cruise Missile shoots one down, and it spends one of
 * its host's attacks (founder, 2026-12-16: "any combat even if 'defensive' still counts as
 * attack"). Whether yours can catch it before it lands is the server's to solve — the board never
 * re-solves it — and a refusal ("Too late: …") is shown as the server worded it. An ICBM cannot be
 * shot down (D14); the panel says so instead of offering a button.
 *
 * **Fire a pair** (R2-3): a host carrying two ready Cruise Missiles can fire both at once, at two
 * DIFFERENT incoming missiles, for ONE of its attacks. Each missile of the pair gets a list of the
 * incoming missiles it can reach (numbered as the list above numbers them). One interceptor stops
 * one incoming missile — "a 1 to 1 trade for missiles" (founder, 2026-12-16): the pair is offered
 * only when it can reach two, both picked at one is refused here before the server refuses it, and
 * no shot is offered at an incoming missile one of yours is already on its way to.
 *
 * Accessibility: a labelled region; one alert line that changes only when the NUMBER of incoming
 * missiles changes (so a screen reader hears "1 incoming missile" once, not a countdown every
 * second); the countdowns themselves are plain text. Collapsible, with the toggle's state exposed.
 *
 * Presentation only: every word comes from `combatBoard.ts` (`incomingView`). Top-left, clear of
 * the clock (top-right) and the bottom-band panels, opted back into pointer events.
 */
import { useState } from 'react';
import type { PlacementStatus } from './placementModel';
import { PAIR_SAME_TARGET, pairBusyKey, type IncomingView, type InterceptPairView } from './combatBoard';
import {
  BUTTON_ROW,
  CLOSE,
  CONFIRM,
  FIELDSET,
  FONT,
  LEGEND,
  LINE,
  NOTE,
  TEXT,
  TEXT_DIM,
  TEXT_ERROR,
  TEXT_WARN,
} from './combatPanelStyles';

export interface IncomingMissilesPanelProps {
  incoming: readonly IncomingView[];
  /** Fire `missileId` at incoming strike `strikeId`. */
  onShootDown: (strikeId: number, missileId: number) => void;
  /** The server's answer to the last shot at each strike, by strike id. */
  statusByStrike: Readonly<Record<number, PlacementStatus>>;
  /** `${strikeId}:${missileId}` of the shot in flight — or `pair:${hostKey}` for a pair — or null. */
  busyKey: string | null;
  paused?: boolean;
  pausedNotice?: string;
  /** Hosts that can fire both their Cruise Missiles at once (R2-3). */
  pairs?: readonly InterceptPairView[];
  /** Fire both of `hostKey`'s missiles: each at the incoming strike picked for it. */
  onFirePair?: (hostKey: string, shots: { missileId: number; strikeId: number }[]) => void;
  /** The server's answer to the last pair fired from each host, by host key. */
  statusByPair?: Readonly<Record<string, PlacementStatus>>;
}

const REGION_ID = 'incoming-missiles-list';

export function IncomingMissilesPanel({
  incoming,
  onShootDown,
  statusByStrike,
  busyKey,
  paused = false,
  pausedNotice,
  pairs = [],
  onFirePair,
  statusByPair = {},
}: IncomingMissilesPanelProps) {
  const [open, setOpen] = useState(true);
  /** The incoming strike picked for each missile of a pair, by missile id — until then, the pair's default. */
  const [pairPicks, setPairPicks] = useState<Record<number, number>>({});
  if (incoming.length === 0) return null;
  const count = incoming.length;
  const alertText = `${count} incoming ${count === 1 ? 'missile' : 'missiles'}`;

  return (
    <section style={WRAP} aria-label="Incoming missiles">
      <header style={HEADER}>
        <h2 style={TITLE}>Incoming missiles</h2>
        <button
          type="button"
          style={TOGGLE}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={REGION_ID}
        >
          {open ? 'Hide' : 'Show'}
        </button>
      </header>

      <p role="alert" style={ALERT}>
        {alertText}
      </p>

      <div id={REGION_ID} hidden={!open} style={BODY}>
        {paused && pausedNotice && (
          <p style={NOTE} role="status">
            {pausedNotice}
          </p>
        )}
        <ul style={LIST}>
          {incoming.map((item) => {
            const status = statusByStrike[item.strikeId];
            return (
              <li key={item.strikeId} style={ITEM}>
                <h3 style={ITEM_TITLE}>
                  {item.number}. {item.heading}
                </h3>
                <p style={LINE}>{item.target}</p>
                <p style={LINE}>
                  Lands in <span style={COUNTDOWN}>{item.landsIn}</span>
                  {item.interceptable && ` · ${item.cellsToGo} ${item.cellsToGo === 1 ? 'cell' : 'cells'} to go`}
                </p>
                {item.note && <p style={NOTE}>{item.note}</p>}
                {item.none && <p style={NOTE}>{item.none}</p>}
                {item.interceptors.length > 0 && (
                  <ul style={LIST} aria-label={`Your missiles that could shoot down the ${item.heading}`}>
                    {item.interceptors.map((it) => {
                      const key = `${item.strikeId}:${it.missileId}`;
                      const firing = busyKey === key;
                      const enabled = it.canFire && busyKey === null && !paused;
                      return (
                        <li key={it.missileId} style={INTERCEPTOR}>
                          <div>
                            <p style={LINE}>{it.label}</p>
                            <p style={NOTE}>{it.detail}</p>
                          </div>
                          <div style={BUTTON_ROW}>
                            <button
                              type="button"
                              style={{ ...CONFIRM, flex: '0 0 auto', opacity: enabled ? 1 : 0.5 }}
                              disabled={!enabled}
                              onClick={() => onShootDown(item.strikeId, it.missileId)}
                              aria-label={`Shoot down the ${item.heading} with ${it.label}`}
                            >
                              {firing ? 'Firing…' : 'Shoot down'}
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {status && (
                  <p
                    style={{ ...NOTE, color: status.tone === 'error' ? TEXT_ERROR : TEXT_DIM }}
                    role={status.tone === 'error' ? 'alert' : 'status'}
                    aria-live={status.tone === 'error' ? 'assertive' : 'polite'}
                  >
                    {status.message}
                  </p>
                )}
              </li>
            );
          })}
        </ul>

        {pairs.length > 0 && onFirePair && (
          <section aria-labelledby="incoming-pairs-title" style={PAIRS}>
            <h3 id="incoming-pairs-title" style={ITEM_TITLE}>
              Fire a pair
            </h3>
            <p style={NOTE}>
              A host carrying two Cruise Missiles can fire both at once, for one of its attacks. Each one stops one incoming
              missile.
            </p>
            {pairs.map((pair) => {
              const picked = pair.missiles.map((m, i) => {
                const choice = pairPicks[m.missileId];
                return m.targets.some((t) => t.strikeId === choice) ? (choice as number) : pair.defaults[i];
              });
              const key = pairBusyKey(pair.hostKey);
              const firing = busyKey === key;
              const sameTarget = picked[0] === picked[1];
              const enabled = busyKey === null && !paused && !sameTarget;
              const status = statusByPair[pair.hostKey];
              const noteId = `incoming-pair-${pair.hostKey.replace(':', '-')}-same`;
              return (
                <fieldset key={pair.hostKey} style={FIELDSET}>
                  <legend style={LEGEND}>Both from {pair.hostLabel}</legend>
                  {pair.missiles.map((m, i) => {
                    const id = `incoming-pair-${pair.hostKey.replace(':', '-')}-${m.missileId}`;
                    return (
                      <div key={m.missileId} style={PAIR_ROW}>
                        <label htmlFor={id} style={LINE}>
                          {m.label} at
                        </label>
                        <select
                          id={id}
                          style={SELECT}
                          value={picked[i]}
                          disabled={busyKey !== null}
                          onChange={(e) => setPairPicks((prev) => ({ ...prev, [m.missileId]: Number(e.target.value) }))}
                        >
                          {m.targets.map((t) => (
                            <option key={t.strikeId} value={t.strikeId}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                  {sameTarget && (
                    <p id={noteId} style={{ ...NOTE, color: TEXT_WARN }} role="status">
                      {PAIR_SAME_TARGET}
                    </p>
                  )}
                  <div style={BUTTON_ROW}>
                    <button
                      type="button"
                      style={{ ...CONFIRM, flex: '0 0 auto', opacity: enabled ? 1 : 0.5 }}
                      disabled={!enabled}
                      onClick={() =>
                        onFirePair(
                          pair.hostKey,
                          pair.missiles.map((m, i) => ({ missileId: m.missileId, strikeId: picked[i] })),
                        )
                      }
                      aria-label={`Fire both Cruise Missiles from ${pair.hostLabel}`}
                      aria-describedby={sameTarget ? noteId : undefined}
                    >
                      {firing ? 'Firing…' : 'Fire both'}
                    </button>
                  </div>
                  {status && (
                    <p
                      style={{ ...NOTE, color: status.tone === 'error' ? TEXT_ERROR : TEXT_DIM }}
                      role={status.tone === 'error' ? 'alert' : 'status'}
                      aria-live={status.tone === 'error' ? 'assertive' : 'polite'}
                    >
                      {status.message}
                    </p>
                  )}
                </fieldset>
              );
            })}
          </section>
        )}
      </div>
    </section>
  );
}

// ── Styles ───────────────────────────────────────────────────────────────────

const WRAP: React.CSSProperties = {
  position: 'absolute',
  // Inset past whatever chrome is painted over the board (the nav bar sets this in the dashboard).
  top: 'calc(14px + var(--pnp-board-inset-top, 0px))',
  left: 18,
  width: 320,
  maxHeight: 'max(200px, calc(50vh - var(--pnp-board-inset-top, 0px)))',
  overflowY: 'auto',
  borderRadius: 10,
  background: 'rgba(10,14,20,0.94)',
  border: `1px solid ${TEXT_WARN}`,
  backdropFilter: 'blur(6px)',
  fontFamily: FONT,
  color: TEXT,
  pointerEvents: 'auto',
};

const HEADER: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  padding: '8px 12px',
  borderBottom: '1px solid rgba(255,255,255,0.09)',
};

const TITLE: React.CSSProperties = { margin: 0, fontSize: 12.5, fontWeight: 600 };

const TOGGLE: React.CSSProperties = {
  ...CLOSE,
  width: 'auto',
  minWidth: 48,
  fontSize: 12,
  fontFamily: FONT,
  color: TEXT,
  border: '1px solid rgba(255,255,255,0.18)',
  borderRadius: 6,
  padding: '0 8px',
};

const ALERT: React.CSSProperties = {
  margin: 0,
  padding: '8px 12px 0',
  fontSize: 12.5,
  fontWeight: 600,
  color: TEXT_WARN,
};

const BODY: React.CSSProperties = { padding: '8px 12px 12px', display: 'grid', gap: 8 };

const LIST: React.CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 };

const ITEM: React.CSSProperties = {
  display: 'grid',
  gap: 4,
  padding: '8px 10px',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.1)',
};

const ITEM_TITLE: React.CSSProperties = { margin: 0, fontSize: 12.5, fontWeight: 600, color: TEXT };

const COUNTDOWN: React.CSSProperties = { fontVariantNumeric: 'tabular-nums', fontWeight: 600 };

const PAIRS: React.CSSProperties = { display: 'grid', gap: 8 };

const PAIR_ROW: React.CSSProperties = { display: 'grid', gap: 4 };

/** At least 28px tall (WCAG 2.5.8), the panel's text on a dark field (TEXT on it: 15:1). */
const SELECT: React.CSSProperties = {
  minHeight: 28,
  padding: '4px 6px',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.25)',
  background: '#0a0e14',
  color: TEXT,
  fontFamily: FONT,
  fontSize: 12.5,
};

const INTERCEPTOR: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
};
