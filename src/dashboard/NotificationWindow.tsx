import React, { useMemo, useState } from 'react';
import { useGameData } from '../GameContext';
import { supabase } from '../supabaseClient';
import { inNationPanel } from '../lib/notificationScope';

// The table is `public.notifications` (lowercase) — see schema.sql. PostgREST is
// case-sensitive, so `from('Notifications')` resolved to a non-existent table and
// every "Mark as Read" click failed silently into console.error. That is why the
// button looked like it did nothing.
const NOTIFICATIONS_TABLE = 'notifications';

export function NotificationWindow({ onClose }: { onClose: () => void }) {
  const { notifications, nationId } = useGameData();

  // Two DIFFERENT actions, which is the whole point of this panel:
  //   Mark as read → the notification STAYS, loses its unread styling, stops
  //                  counting toward the badge. Reversible in effect (you can
  //                  still read it) and safe to click.
  //   Dismiss      → the notification LEAVES the list. This is what the old
  //                  single "Mark as Read" button actually did.
  // Optimistic sets for each: the realtime refetch is what ultimately settles
  // state, but the click has to feel instant. A failed write rolls back so
  // nothing is silently lost.
  const [dismissedIds, setDismissedIds] = useState<Set<number>>(new Set());
  const [readIds, setReadIds] = useState<Set<number>>(new Set());
  const [pendingIds, setPendingIds] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => (
    notifications
      // This nation's only — exactly what its player sees. Host notices are in the admin panel.
      .filter(n => !dismissedIds.has(n.id) && inNationPanel(n, nationId))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
  ), [notifications, dismissedIds, nationId]);

  // Optimistic read state wins over the server value so the row restyles instantly.
  const isRead = (n: { id: number; is_read?: boolean }) => readIds.has(n.id) || n.is_read === true;
  const unreadCount = filtered.filter(n => !isRead(n)).length;

  const withoutId = (set: Set<number>, id: number) => {
    const next = new Set(set);
    next.delete(id);
    return next;
  };

  // Supabase surfaces failures as plain PostgrestError objects, not Error instances,
  // so `instanceof Error` alone would hide the useful message.
  const messageOf = (err: unknown, fallback: string): string => {
    if (err instanceof Error) return err.message;
    if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') {
      return (err as { message: string }).message;
    }
    return fallback;
  };

  /**
   * Both actions are the same write shape — only the column and the optimistic
   * set differ — so they share one path. That keeps the two failure behaviours
   * (rollback + visible error, never a silent no-op) identical.
   */
  const applyUpdate = async (
    id: number,
    patch: { is_read: true } | { is_resolved: true },
    optimistic: React.Dispatch<React.SetStateAction<Set<number>>>,
    failureMessage: string,
  ) => {
    if (pendingIds.has(id)) return;

    setError(null);
    setPendingIds(prev => new Set(prev).add(id));
    optimistic(prev => new Set(prev).add(id));

    try {
      const { data, error: updateError } = await supabase
        .from(NOTIFICATIONS_TABLE)
        .update(patch)
        .eq('id', id)
        .select('id');

      if (updateError) throw updateError;
      // An RLS-blocked UPDATE matches zero rows and reports no error, so a silent
      // no-op has to be treated as a failure rather than a success.
      if (!data || data.length === 0) {
        throw new Error(failureMessage);
      }
    } catch (err) {
      optimistic(prev => withoutId(prev, id)); // roll back — the write did not land
      setError(messageOf(err, failureMessage));
      console.error('Notification update failed:', err);
    } finally {
      setPendingIds(prev => withoutId(prev, id));
    }
  };

  const handleMarkRead = (id: number) =>
    applyUpdate(id, { is_read: true }, setReadIds,
      'You do not have permission to mark this notification as read.');

  const handleDismiss = (id: number) =>
    applyUpdate(id, { is_resolved: true }, setDismissedIds,
      'You do not have permission to dismiss this notification.');

  const handleMarkAllRead = async () => {
    // Sequential rather than parallel: each call owns its own rollback, and a
    // partial failure should leave the successful ones marked.
    for (const n of filtered) {
      if (!isRead(n)) await handleMarkRead(n.id);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Notifications"
      style={{
        position: 'absolute', top: '60px', right: '20px', width: '350px', maxHeight: '500px',
        backgroundColor: '#262626', border: '1px solid #444', borderRadius: '8px',
        boxShadow: '0px 4px 15px rgba(0,0,0,0.5)', zIndex: 1000, display: 'flex', flexDirection: 'column',
        color: 'white'
      }}
    >
      <div style={{ padding: '12px', borderBottom: '1px solid #444', fontWeight: 'bold', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
        <span>Notifications ({unreadCount} unread of {filtered.length})</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              style={{
                background: 'none', border: '1px solid #555', color: '#bbb', borderRadius: '3px',
                padding: '3px 6px', cursor: 'pointer', fontSize: '11px', fontWeight: 'normal'
              }}
            >
              Mark all read
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close notifications"
            style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer', fontSize: '18px' }}
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          style={{ margin: '10px 10px 0', padding: '8px', borderRadius: '4px', background: 'rgba(255,82,82,0.12)', color: '#ff8a80', fontSize: '12px' }}
        >
          {error}
        </div>
      )}

      {/* ONE list, newest first, in the order things happened (founder, 2026-12-17: "always be in the
          order they came in, not grouped by military/combat notifications"). Every hit already
          sends its own Combat Report here, so attacks need no section of their own — the old
          "Attacks on your pieces" block only existed to carry the Dispute button, now removed. */}
      <div style={{ overflowY: 'auto', padding: '10px' }}>
        {filtered.length === 0 ? (
          <div style={{ textAlign: 'center', color: '#888', padding: '20px' }}>No new notifications</div>
        ) : (
          filtered.map(n => {
            const isPending = pendingIds.has(n.id);
            const read = isRead(n);
            return (
              <div key={n.id} style={{
                // Read notifications stay listed but recede: dimmer background and a
                // muted rule, so unread items are what draws the eye under time pressure.
                backgroundColor: read ? '#2a2a2a' : '#333',
                padding: '10px', borderRadius: '4px', marginBottom: '8px',
                opacity: read ? 0.75 : 1,
                borderLeft: `4px solid ${read ? '#555' : (n.is_admin ? '#d97706' : '#00ff88')}`
              }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }}>
                  {!read && (
                    // Not colour alone: an unread marker plus the text below, so the
                    // state survives greyscale and colour-blind viewing (WCAG 1.4.1).
                    <span aria-hidden="true" style={{ color: '#00ff88', fontSize: '10px' }}>●</span>
                  )}
                  <div style={{ fontWeight: read ? 'normal' : 'bold', fontSize: '14px' }}>{n.header}</div>
                </div>
                <div style={{ color: '#bbb', fontSize: '13px', margin: '4px 0' }}>{n.body}</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '10px', color: '#888' }}>{read ? 'Read' : 'Unread'}</span>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    {!read && (
                      <button
                        type="button"
                        onClick={() => handleMarkRead(n.id)}
                        disabled={isPending}
                        aria-label={`Mark as read: ${n.header}`}
                        style={{
                          backgroundColor: '#444', color: '#fff', border: '1px solid #555',
                          padding: '4px 8px', borderRadius: '3px', cursor: isPending ? 'wait' : 'pointer',
                          fontSize: '11px', opacity: isPending ? 0.6 : 1
                        }}
                      >
                        {isPending ? 'Marking…' : 'Mark as Read'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDismiss(n.id)}
                      disabled={isPending}
                      aria-label={`Dismiss: ${n.header}`}
                      style={{
                        backgroundColor: 'transparent', color: '#bbb', border: '1px solid #555',
                        padding: '4px 8px', borderRadius: '3px', cursor: isPending ? 'wait' : 'pointer',
                        fontSize: '11px', opacity: isPending ? 0.6 : 1
                      }}
                    >
                      {isPending ? 'Working…' : 'Dismiss'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
