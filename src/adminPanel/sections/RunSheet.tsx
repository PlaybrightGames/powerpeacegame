import { useEffect, useState } from 'react';
import { describeHostChange, timeAgo, type HostChange } from '../../lib/adminAdjust';
import type { Notification } from '../../types';
import { dismissAlert } from '../adminApi';
import type { AdminStatus } from '../adminUi';

/**
 * Under "Make a change": the host's alerts, then what the host has changed this interval
 * (host_changes — host-only, never shown to players).
 *
 * "Alerts", not "Needs a ruling" (founder, 2026-12-14): most alerts are information, not a request.
 */
export interface RunSheetProps {
  alerts: readonly Notification[];
  /** null while the first read is in flight. */
  changes: readonly HostChange[] | null;
  /** Set when the change list could not be read; shown in place of the list. */
  changesError: string | null;
  report: (status: AdminStatus) => void;
  /** After a dismissal, re-read so the alert leaves the list. */
  onDismissed: () => Promise<void> | void;
}

export function RunSheet({ alerts, changes, changesError, report, onDismissed }: RunSheetProps) {
  // "4 min ago" has to keep moving.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  return (
    <section className="ap-panel" aria-label="This interval">
      <div className="ap-panel-body">
        <h2 className="ap-section-title">Alerts · {alerts.length}</h2>
        {alerts.length === 0 ? (
          <p className="ap-empty">No alerts.</p>
        ) : (
          alerts.map((a) => (
            <div key={a.id} className="ap-item ap-item-alert">
              <div className="ap-item-head">{a.header}</div>
              <div className="ap-item-meta">{a.body}</div>
              <button
                type="button"
                className="ap-link"
                style={{ marginTop: 6 }}
                onClick={async () => {
                  const r = await dismissAlert(a.id);
                  if (!r.ok) report({ tone: 'error', message: r.error });
                  else await onDismissed();
                }}
              >
                Dismiss
              </button>
            </div>
          ))
        )}

        <h2 className="ap-section-title" style={{ marginTop: 10 }}>
          Changed this interval
        </h2>
        {changesError ? (
          <p className="ap-empty">{changesError}</p>
        ) : changes === null ? (
          <p className="ap-empty">Loading…</p>
        ) : changes.length === 0 ? (
          <p className="ap-empty">Nothing has changed.</p>
        ) : (
          changes.map((c) => (
            <div key={c.id} className="ap-item ap-item-done">
              <div>{describeHostChange(c)}</div>
              <div className="ap-item-meta">
                {c.reason ? `Reason: “${c.reason}” · ` : ''}
                {timeAgo(c.created_at, nowMs)}
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
