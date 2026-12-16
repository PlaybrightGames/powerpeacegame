import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { GameProvider, useGameData } from '../GameContext';
import { supabase } from '../supabaseClient';
import { classifyRpcMessage } from '../lib/rpcStatus';
import { clockStalledBy } from '../lib/interval';
import { chosenColorsFrom } from '../lib/nationPalette';
import type { HostChange } from '../lib/adminAdjust';
import { GameStatus } from '../dashboard/standings/GameStatus';
import { fetchChangeLog, fetchNationOverview, type AdminPiece, type NationOverview } from './adminApi';
import { StatusLine, type AdminStatus } from './adminUi';
import type { PieceRef } from './disputes';
import { useDisputes } from './useDisputes';
import { useMeasuredWidth } from './useMeasuredWidth';
import { DisputedAttacks } from './sections/DisputedAttacks';
import { GameSection } from './sections/GameSection';
import { MakeChange } from './sections/MakeChange';
import { NationWindow, type NationWindowTab } from './sections/NationWindow';
import { NationsPanel } from './sections/NationsPanel';
import { RunSheet } from './sections/RunSheet';
import './adminPanel.css';

/**
 * The host's page — the "interval run-sheet" (founder's pick, 2026-12-13, mockup C revised).
 *
 * Built around what the host does every interval: read the clock, rule on alerts, make changes,
 * advance. In the SAME visual language as the rest of the app (the first rebuild "looks completely
 * separate from anything else we have done"): the dashboard's banner and tabs, the Standings clock
 * tiles (the GameStatus component itself), the economy page's cards, inputs and pop-ups.
 *
 *   Game      — the game's run state (green playing / red paused), Advance, the clock, Make a change,
 *               alerts, what changed, disputed attacks; nations on the right
 *   Settings  — interval length, planet spin, restart
 *   a nation  — click its row: a window with everything about it (incl. switching it on/off)
 *
 * Founder, 2026-12-14: no purple, no pill tabs, "This interval" renamed, the pause button first and
 * red/green, the playing switch moved out of the table into the nation's window.
 */

type Tab = 'interval' | 'nations' | 'game';

/** Below this, the nations column becomes its own tab instead of a squeezed column. */
const TWO_COLUMN_MIN_PX = 960;

/** Before the disputes are read: no nation's pieces. */
const NO_PIECES: ReadonlyMap<string, readonly AdminPiece[]> = new Map();

/** The nation window that is open: which nation, and where it opens (a dispute opens the piece hit). */
interface OpenNation {
  id: string;
  tab?: NationWindowTab;
  piece?: PieceRef | null;
}

function AdminPanelContent() {
  const { gameState, notifications, unitTypes, facilityTypes, hostingCompat, planets, refresh } = useGameData();
  const navigate = useNavigate();
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [tab, setTab] = useState<Tab>('interval');
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [nations, setNations] = useState<NationOverview[] | null>(null);
  const [changes, setChanges] = useState<HostChange[] | null>(null);
  const [changesError, setChangesError] = useState<string | null>(null);
  const [openNation, setOpenNation] = useState<OpenNation | null>(null);
  // Where focus was when the nation window opened, so closing it puts the host back there.
  const openerRef = useRef<HTMLElement | null>(null);
  const [width, rootRef] = useMeasuredWidth();

  // A ticking "now" for the clock-health check: a stall has to be measured against the wall clock.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const checkRole = async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) return setIsAdmin(false);
        const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single();
        setIsAdmin(String(profile?.role ?? '').toLowerCase() === 'admin');
      } catch {
        setIsAdmin(false);
      }
    };
    void checkRole();
  }, []);

  const report = useCallback((s: AdminStatus) => setStatus(s), []);

  // ── Nations ──
  const applyNations = useCallback(
    (result: Awaited<ReturnType<typeof fetchNationOverview>>) => {
      if (result.ok) setNations(result.value ?? []);
      else report({ tone: 'error', message: result.error });
    },
    [report],
  );
  const reloadNations = useCallback(async () => applyNations(await fetchNationOverview()), [applyNations]);
  useEffect(() => {
    if (!isAdmin) return;
    let current = true;
    void fetchNationOverview().then((r) => {
      if (current) applyNations(r);
    });
    return () => {
      current = false;
    };
  }, [isAdmin, applyNations]);

  // ── This interval's change log (host-only; the host is its only writer) ──
  const cycle = gameState?.cycle ?? null;
  const interval = gameState?.interval ?? null;
  const applyChanges = useCallback((result: Awaited<ReturnType<typeof fetchChangeLog>>) => {
    // Shown where the list goes, not in the status line: a missing list is not something the
    // host just did, and a status-line error would hide the result of their last change.
    if (result.ok) {
      setChanges(result.value ?? []);
      setChangesError(null);
    } else setChangesError(result.error);
  }, []);
  const reloadChanges = useCallback(async () => {
    if (cycle !== null && interval !== null) applyChanges(await fetchChangeLog(cycle, interval));
  }, [cycle, interval, applyChanges]);
  useEffect(() => {
    if (!isAdmin || cycle === null || interval === null) return;
    let current = true;
    void fetchChangeLog(cycle, interval).then((r) => {
      if (current) applyChanges(r);
    });
    return () => {
      current = false;
    };
  }, [isAdmin, cycle, interval, applyChanges]);

  // ── Disputed attacks (founder, Q2: damage lands at once; the victim may dispute it) ──
  // Re-read when a host alert arrives (a dispute alerts the host) — keyed on the alerts' ids, so a
  // refetch that brings nothing new does not re-read them.
  const alertKey = useMemo(
    () =>
      notifications
        .filter((n) => n.is_admin === true)
        .map((n) => n.id)
        .join(','),
    [notifications],
  );
  const { view: disputes, error: disputesError, reload: reloadDisputes } = useDisputes(isAdmin === true, alertKey);

  /**
   * After any change: nations (treasury, points, playing, colour), the log, the game's data, and the
   * disputes (a piece hit may just have had its health put back).
   */
  const afterChange = useCallback(async () => {
    await Promise.all([reloadNations(), reloadChanges(), refresh(), reloadDisputes()]);
  }, [reloadNations, reloadChanges, refresh, reloadDisputes]);

  /** Open a nation's window, remembering where focus was so closing it puts the host back there. */
  const openNationWindow = useCallback((next: OpenNation) => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpenNation(next);
  }, []);

  const chosen = useMemo(
    () => chosenColorsFrom((nations ?? []).map((n) => ({ id: n.id, piece_color: n.piece_color }))),
    [nations],
  );

  /**
   * One RPC call for the clock controls; only a genuine failure is shown as an error.
   * `success: null` = say nothing when it works — Pause/Resume (founder, 2026-12-14: the button
   * itself changing to Resume game / Pause game is the confirmation).
   */
  const clockCall = useCallback(
    async (fn: 'pause_game' | 'resume_game' | 'admin_advance_interval', success: string | null) => {
      setBusy(true);
      try {
        const { data, error } = await supabase.rpc(fn);
        const kind = classifyRpcMessage(data);
        if (error) report({ tone: 'error', message: error.message });
        // "SUCCESS: …" and "NOTICE: …" are not failures — only "CRITICAL ERROR: …" is.
        else if (kind === 'error') report({ tone: 'error', message: String(data) });
        else if (success !== null) {
          const text = typeof data === 'string' && data.includes(':') ? data.slice(data.indexOf(':') + 1).trim() : success;
          report({ tone: kind === 'notice' ? 'notice' : 'success', message: text });
        }
      } catch (err) {
        report({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
      } finally {
        setBusy(false);
      }
    },
    [report],
  );
  // `admin_advance_interval`, never `interval_update`: the raw advance is callable by no client.
  const advance = useCallback(() => clockCall('admin_advance_interval', 'Advanced one interval.'), [clockCall]);

  if (isAdmin === null)
    return (
      <div className="ap-root" style={{ padding: 24 }}>
        Checking you are the host…
      </div>
    );
  if (!isAdmin) {
    return (
      <div className="ap-root" style={{ padding: 24 }}>
        <h1 style={{ fontSize: '1.1rem' }}>Access denied</h1>
        <p>This page is for the game&rsquo;s host (the Admin role).</p>
        <button type="button" className="ap-btn" onClick={() => navigate('/dashboard')}>
          Back to your dashboard
        </button>
      </div>
    );
  }
  if (!gameState) return null;

  const twoColumn = width === 0 || width >= TWO_COLUMN_MIN_PX;
  const activeTab: Tab = tab === 'nations' && twoColumn ? 'interval' : tab;
  const stalledMs = clockStalledBy(gameState.next_interval_time, nowMs, gameState.is_active);
  const stalledMin = Math.floor(stalledMs / 60000);
  const alerts = notifications
    .filter((n) => !n.is_resolved && n.is_admin === true)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const windowNation = openNation ? (nations?.find((n) => n.id === openNation.id) ?? null) : null;

  const tabs: { id: Tab; label: string }[] = [
    { id: 'interval', label: 'Game' },
    ...(twoColumn ? [] : [{ id: 'nations' as const, label: 'Nations' }]),
    { id: 'game', label: 'Settings' },
  ];

  const nationsPanel = (
    <NationsPanel
      nations={nations}
      chosen={chosen}
      onOpen={(nationId) => openNationWindow({ id: nationId })}
    />
  );

  return (
    <div className={`ap-root ${twoColumn ? '' : 'ap-narrow'}`} ref={rootRef}>
      {/* Behind the nation window everything is inert, so keyboard focus cannot wander behind it. */}
      <div inert={windowNation ? true : undefined}>
        <nav className="ap-banner" aria-label="Host">
          <h1 className="ap-title">Host controls</h1>
          <div className="ap-tabs">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                className="ap-tab"
                aria-current={activeTab === t.id ? 'page' : undefined}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="ap-spacer" />
          <button type="button" className="ap-host-btn" onClick={() => navigate('/dashboard')}>
            NATION VIEW
          </button>
        </nav>

        {stalledMs > 0 && (
          // Announced, not just coloured — and it says what to check, because the host cannot fix
          // what they cannot diagnose.
          <p role="alert" className="ap-stalled">
            <strong>Clock stalled</strong> — {stalledMin < 1 ? 'under a minute' : `${stalledMin} min`} past due. The interval
            heartbeat is not firing; check the pg_cron job &ldquo;Main Interval Timer&rdquo;.
          </p>
        )}

        <div className="ap-body">
          <main className="ap-main">
            <StatusLine status={status} onDismiss={() => setStatus(null)} />

            {activeTab === 'interval' && (
              <>
                <div className="ap-clock-actions">
                  {/* Green while the game plays, red while it is paused; the words say the action. */}
                  <button
                    type="button"
                    className={`ap-btn ap-run ${gameState.is_active ? 'ap-run-on' : 'ap-run-off'}`}
                    disabled={busy}
                    onClick={() =>
                      void clockCall(
                        gameState.is_active ? 'pause_game' : 'resume_game',
                        null,
                      )
                    }
                  >
                    {gameState.is_active ? 'Pause game' : 'Resume game'}
                  </button>
                  <button type="button" className="ap-btn" disabled={busy} onClick={() => void advance()}>
                    Advance interval
                  </button>
                </div>
                <GameStatus />
                <MakeChange
                  nations={nations}
                  unitTypes={unitTypes}
                  facilityTypes={facilityTypes}
                  hostingCompat={hostingCompat}
                  report={report}
                  onChanged={afterChange}
                />
                <RunSheet alerts={alerts} changes={changes} changesError={changesError} report={report} onDismissed={refresh} />
                <DisputedAttacks
                  disputes={disputes?.disputes ?? null}
                  piecesByNation={disputes?.piecesByNation ?? NO_PIECES}
                  error={disputesError}
                  onOpenNation={(nationId, piece) =>
                    openNationWindow(piece ? { id: nationId, tab: 'pieces', piece } : { id: nationId })
                  }
                />
              </>
            )}

            {activeTab === 'nations' && nationsPanel}

            {activeTab === 'game' && (
              <GameSection gameState={gameState} planets={planets} refresh={refresh} report={report} advance={advance} />
            )}
          </main>

          {twoColumn && activeTab === 'interval' && <aside className="ap-side">{nationsPanel}</aside>}
        </div>
      </div>

      {windowNation && (
        <NationWindow
          nation={windowNation}
          initialTab={openNation?.tab}
          focusPiece={openNation?.piece ?? null}
          chosen={chosen}
          unitTypes={unitTypes}
          facilityTypes={facilityTypes}
          report={report}
          onChanged={afterChange}
          onClose={() => {
            setOpenNation(null);
            // After React lifts `inert` from the page behind the window.
            const opener = openerRef.current;
            setTimeout(() => opener?.focus(), 0);
          }}
        />
      )}
    </div>
  );
}

export default function AdminPanel() {
  return (
    <GameProvider>
      <AdminPanelContent />
    </GameProvider>
  );
}
