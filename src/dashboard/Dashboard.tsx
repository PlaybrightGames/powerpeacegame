import React, { useState, useEffect, useCallback, useRef } from 'react';
import { switchableNations } from '../lib/switchableNations';
import { Navigate, useNavigate } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { GameProvider, useGameData } from '../GameContext';
import { useIntervalCountdown } from '../hooks/useIntervalCountdown';
import PanelHost from './shell/PanelHost';
import BoardLayer from './shell/BoardLayer';
import OperationsSidebar from './shell/OperationsSidebar';
import {
  BOARD_VIEW,
  DEFAULT_SHELL_MODE,
  DEFAULT_VIEW,
  SHELL_VIEWS,
  type PanelSectionRequest,
  isBoardMounted,
  type ShellView,
} from './shell/shellModel';



// Changed: Added curly braces for the named export import
import { NotificationWindow } from './NotificationWindow'; 
import { inNationPanel } from '../lib/notificationScope';
import { subscribePlacementRequest } from '../lib/placeRequest';
import { ChimeToggle } from '../chime/ChimeToggle';

const LOADING_STYLE: React.CSSProperties = { textAlign: 'center', fontFamily: 'sans-serif', marginTop: '1rem', color: 'white' };
/** Chrome that really is drawn, and so really should take the clicks over it. */
const CHROME_SOLID: React.CSSProperties = { pointerEvents: 'auto' };
/**
 * The top bar WRAPS, and its spacing is fluid.
 *
 * It used to be one flex row that could not wrap, with fixed 30px gaps and 18px type. Laid out
 * end to end that needs roughly 1,220px (1,340px with the admin button), so at half a laptop
 * screen the right-hand end — Store, Contracts, Board, the notification bell — ran off the edge;
 * and because <body> hid sideways overflow, it could not even be scrolled to. A nav the player
 * cannot reach is a nav that is not there ("the user needs to access those to properly navigate
 * the game", founder 2026-12-03).
 *
 * Two deliberate choices:
 *
 *   • `clamp()` rather than a breakpoint. The bar tightens CONTINUOUSLY as the window narrows and
 *     only wraps once it genuinely cannot fit, so a wide window is left exactly as it was ("when I
 *     make the window wide enough, the banners spread to fill which is good") and there is no
 *     width at which the layout jumps.
 *   • gap rather than margins. Margins on the children survived a wrap as dead space on the end of
 *     a row; a gap only appears between things that are actually side by side.
 *
 * The board measures this bar's height itself (`navRef` below), so growing to a second row
 * re-frames the board automatically — nothing here needs to tell it.
 */
const BANNER_STYLE: React.CSSProperties = { ...CHROME_SOLID, display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 'clamp(8px, 1.5vw, 20px)', rowGap: '8px', backgroundColor: '#1a1a1a', padding: '6px clamp(8px, 1.5vw, 14px)', color: 'white', fontFamily: 'sans-serif' };
/** `marginRight: auto` is what still throws the tabs to the right edge on a wide window. */
const COUNTDOWN_STYLE: React.CSSProperties = { borderRadius: '15px', backgroundColor: '#262626', padding: '6px clamp(10px, 1.2vw, 15px)', display: 'flex', alignItems: 'center', gap: '8px', fontSize: 'clamp(14px, 1.4vw, 18px)', fontWeight: 'bold', marginRight: 'auto', whiteSpace: 'nowrap' };
const NATION_CARD_STYLE: React.CSSProperties = { borderRadius: '15px', backgroundColor: '#262626', padding: '6px clamp(10px, 1.2vw, 15px)', display: 'flex', alignItems: 'center', gap: '8px', fontSize: 'clamp(14px, 1.4vw, 18px)', fontWeight: 'bold', whiteSpace: 'nowrap' };
const TAB_CONTAINER_STYLE: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 'clamp(4px, 1.2vw, 30px)', alignItems: 'center', justifyContent: 'flex-end' };
// NOTE: both styles must use the SAME background property. Previously the inactive
// style set the shorthand `background` while the active style set the longhand
// `backgroundColor`. Switching tabs then asked React to remove `backgroundColor` while
// `background` was still declared — a shorthand/longhand conflict React warns about,
// where the removal does not reliably repaint. The result: the previously-active tab
// kept its grey highlight until a full page reload. Keep both on `backgroundColor`.
// `minHeight` keeps every tab a 32px target once the padding shrinks — WCAG 2.2's 24x24 minimum
// with room to spare, because these are tapped on a phone. `whiteSpace` stops CONTRACTS breaking
// across two lines when the row is tight.
const TAB_STYLE: React.CSSProperties = { cursor: 'pointer', fontWeight: 'bold', fontSize: 'clamp(13px, 1.1vw, 16px)', textTransform: 'uppercase', color: '#ffffff', padding: '6px clamp(6px, 0.9vw, 10px)', minHeight: '32px', whiteSpace: 'nowrap', border: 'none', backgroundColor: 'transparent', fontFamily: 'inherit', borderRadius: '10px' };
const ACTIVE_TAB_STYLE: React.CSSProperties = { ...TAB_STYLE, backgroundColor: '#333333' };
const CHIME_BTN_STYLE: React.CSSProperties = { cursor: 'pointer', fontSize: '20px', border: 'none', background: 'transparent', padding: '0 4px', minHeight: '32px', minWidth: '32px', color: 'inherit' };
const DASHBOARD_CONTAINER: React.CSSProperties = { width: '100%', padding: '0px', boxSizing: 'border-box', height: '100%' };
// The shell body: panel on the left, permanent operations rail on the right. `minWidth: 0`
// on the panel is what stops a wide table from shoving the rail off-screen at laptop width.
const SHELL_BODY_STYLE: React.CSSProperties = { display: 'flex', alignItems: 'stretch', width: '100%', pointerEvents: 'none' };
const PANEL_COLUMN_STYLE: React.CSSProperties = { ...DASHBOARD_CONTAINER, ...CHROME_SOLID, flex: '1 1 auto', minWidth: 0 };
// Everything that is NOT the board sits in this layer, above the board's fixed backdrop
// layer. It has no background of its own, so in board view (and later in backdrop mode) the
// board shows through the gaps between the nav, the panel, and the rail.
/**
 * The chrome sits above the board's fixed layer — but only where it actually DRAWS something.
 *
 * This wrapper is a full-width block with no background of its own, so in board view it covers a
 * wide band of the board with nothing visible. With pointer events on, that invisible band ate
 * every click over it: the board below went dead, and the piece card's close button — which the
 * board renders into that band — could not be clicked at all ("the x button doesn't seem to
 * respond", founder 2026-11-29). The layer therefore lets clicks through, and each real piece of
 * chrome below takes them back with `pointerEvents: 'auto'`.
 */
const CHROME_LAYER_STYLE: React.CSSProperties = { position: 'relative', zIndex: 1, pointerEvents: 'none' };
const ADMIN_BTN_STYLE: React.CSSProperties = { backgroundColor: '#d97706', color: 'white', border: 'none', padding: '8px 12px', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold', whiteSpace: 'nowrap' };
// #6b3fd4: the guide's own purple; white on it is 6.9:1 (WCAG AA).
const GUIDE_LINK_STYLE: React.CSSProperties = { ...ADMIN_BTN_STYLE, backgroundColor: '#6b3fd4', textDecoration: 'none', display: 'inline-flex', alignItems: 'center' };
const SELECT_STYLE: React.CSSProperties = { backgroundColor: '#333', color: 'white', border: '1px solid #555', borderRadius: '4px', padding: '2px 5px', fontSize: '14px', marginLeft: '10px' };

function DashboardContent() {
  // ── The shell seam (full explanation in ./shell/shellModel.ts) ─────────────────────
  // `activeView` is ONE piece of state, but it feeds two INDEPENDENT decisions:
  //   • which panel renders  → <PanelHost view={...} mode={...} />
  //   • is the board mounted → isBoardMounted(view, mode) → <BoardLayer/>
  // `shellMode` is the switch between today's tabbed layout and the founder's persistent
  // backdrop model (board always rendered, panels floating over it). Moving to it means
  // changing this one constant plus the flex layout below — no other call site knows.
  const shellMode = DEFAULT_SHELL_MODE;
  const [activeView, setActiveView] = useState<ShellView>(DEFAULT_VIEW);
  // Which sub-tab to open a panel at, when something linked straight to one. A fresh object per
  // request so a repeat click re-applies; cleared when a nav tab is chosen, which means "the whole
  // panel", not any tab within it.
  const [sectionRequest, setSectionRequest] = useState<PanelSectionRequest | null>(null);
  const openView = useCallback((view: ShellView, section?: string) => {
    setActiveView(view);
    setSectionRequest(section ? { section } : null);
  }, []);
  // "Place on the board" on the Military page: show the board, which takes the request and starts
  // placing the piece (src/lib/placeRequest.ts). The shell only switches tabs; it never reads it.
  useEffect(() => subscribePlacementRequest(() => openView(BOARD_VIEW)), [openView]);
  const boardMounted = isBoardMounted(activeView, shellMode);
  const { loading, nationId, notifications, profile, nationScores } = useGameData();
  const timerString = useIntervalCountdown();
  const [showNotifications, setShowNotifications] = useState(false);
  const navigate = useNavigate();

  // The board is drawn full-window BEHIND this chrome (BoardLayer), so the nav bar and the
  // Operations rail sit over its edges. They report how much they cover and the board's corner
  // instruments keep clear through two CSS variables — the board never learns it is in a tab.
  const [chromeInsetTop, setChromeInsetTop] = useState(0);
  const [chromeInsetRight, setChromeInsetRight] = useState(0);
  const navObserver = useRef<ResizeObserver | null>(null);
  const navCleanup = useRef<(() => void) | null>(null);
  const navRef = useCallback((el: HTMLElement | null) => {
    navCleanup.current?.();
    navCleanup.current = null;
    navObserver.current?.disconnect();
    navObserver.current = null;
    if (!el) return;
    // Where the nav IS on screen, re-read on scroll and resize: the dashboard scrolls while the
    // board layer is `position: fixed` and does not, so a stale inset lets the chrome cover the
    // board's own controls (see OperationsSidebar.onWidthChange).
    const measure = () => setChromeInsetTop(Math.max(0, Math.round(el.getBoundingClientRect().bottom)));
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      navObserver.current = new ResizeObserver(measure);
      navObserver.current.observe(el);
    }
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    navCleanup.current = () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, []);

  const isAdmin = profile?.role === 'Admin';
  // Only the playing nations (founder, 2026-12-26), plus the one the host is on now.
  const switchable = switchableNations(nationScores, nationId);

  // UNREAD, not undismissed. Before `is_read` existed this counted everything not
  // dismissed, so the badge only cleared by making a notification disappear — reading
  // one did nothing. Dismissed notifications are excluded too: they are off the list.
  // Only this nation's: host notices are counted in the admin panel (`notificationScope.ts`).
  const unreadCount = notifications.filter(n => !n.is_read && inNationPanel(n, nationId)).length;

  const handleNationChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newNation = e.target.value;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    await supabase.from('profiles').update({ nation_id: newNation }).eq('id', user.id);
    window.location.reload();
  };

  if (loading) return <div style={LOADING_STYLE}><h1>Loading Game Data...</h1></div>;

  return (
    <div
      style={
        {
          backgroundColor: '#121212',
          minHeight: '100vh',
          color: 'white',
          position: 'relative',
          '--pnp-board-inset-top': `${chromeInsetTop}px`,
          '--pnp-board-inset-right': `${chromeInsetRight}px`,
        } as React.CSSProperties
      }
    >
      {/* The board is a fixed, viewport-sized layer BEHIND the chrome — the same geometry the
          persistent-backdrop model needs, so switching `shellMode` changes when this mounts
          and nothing about how. */}
      {boardMounted && <BoardLayer presentation="tab" />}

      <div style={CHROME_LAYER_STYLE}>
        {/* No full-screen combat gate: an attack's damage lands at once and the victim disputes it,
            if they want to, from the notification window (founder, 2026-12-15, Q2). The old
            Accept/Dispute overlay (`CombatAlert`) that held every attack until answered is gone. */}

        <nav ref={navRef} style={BANNER_STYLE}>
          <div style={NATION_CARD_STYLE}>
            <span>Nation: {nationId}</span>
            {isAdmin && (
              <select aria-label="Switch nation" value={nationId || ''} onChange={handleNationChange} style={SELECT_STYLE}>
                {switchable.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.playing ? n.id : `${n.id} (not playing)`}
                  </option>
                ))}
              </select>
            )}
          </div>
        
          <div style={COUNTDOWN_STYLE}>
            <span style={{ color: '#888', fontSize: '12px' }}>NEXT INTERVAL:</span>
            <span style={{ color: timerString === '00:00' ? '#ff4d4d' : '#00ff88' }}>{timerString}</span>
          </div>

          <div style={TAB_CONTAINER_STYLE}>
            {/* Tabs come from SHELL_VIEWS so the board is a peer of the panels in the nav
                without the nav knowing the board is special. */}
            {SHELL_VIEWS.map(tab => (
              <button
                key={tab}
                type="button"
                className="tab-button"
                onClick={() => openView(tab)}
                aria-current={activeView === tab ? 'page' : undefined}
                style={activeView === tab ? ACTIVE_TAB_STYLE : TAB_STYLE}
              >
                {tab}
              </button>
            ))}

            {/* Notification Trigger */}
            <button
              type="button"
              aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
              aria-expanded={showNotifications}
              style={{ position: 'relative', cursor: 'pointer', fontSize: '20px', border: 'none', background: 'transparent', padding: '0 4px', minHeight: '32px', color: 'inherit' }}
              onClick={() => setShowNotifications(!showNotifications)}
            >
              🔔
              {unreadCount > 0 && (
                <span style={{
                  position: 'absolute', top: '-5px', right: '-10px', backgroundColor: '#ff4d4d',
                  color: 'white', borderRadius: '50%', padding: '2px 6px', fontSize: '10px', fontWeight: 'bold'
                }}>
                  {unreadCount}
                </span>
              )}
            </button>

            {/* Mute / unmute the end-of-interval chime on this device (founder, 2026-12-27). */}
            <ChimeToggle style={CHIME_BTN_STYLE} />

            {/* Founder, 2026-12-26: players get the how-to-play guide where the host's ADMIN VIEW sits.
                The guide is a static page in public/guide/, opened in its own tab. */}
            {isAdmin ? (
              <button onClick={() => navigate('/admin')} style={ADMIN_BTN_STYLE}>ADMIN VIEW</button>
            ) : (
              <a href={`${import.meta.env.BASE_URL}guide/index.html`} target="_blank" rel="noopener noreferrer" style={GUIDE_LINK_STYLE}
                aria-label="How to play (opens in a new tab)">
                HOW TO PLAY
              </a>
            )}
          </div>
        </nav>

        {/* Overlays take their own clicks back from the click-through chrome layer. The wrapper is
            zero-height in flow — the window positions itself — so it covers nothing. */}
        {showNotifications && (
          <div style={CHROME_SOLID}>
            <NotificationWindow onClose={() => setShowNotifications(false)} />
          </div>
        )}

        <div style={SHELL_BODY_STYLE}>
          <main style={PANEL_COLUMN_STYLE}>
            {/* No `view === 'X' && <X/>` here on purpose — see the seam note above. */}
            <PanelHost view={activeView} mode={shellMode} sectionRequest={sectionRequest} />
          </main>

          {/* Permanent across every view, including the board: shipments and construction
              orders are what players lose track of, so they never get tabbed away. */}
          <OperationsSidebar onOpenView={openView} onWidthChange={setChromeInsetRight} />
        </div>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const [authChecked, setAuthChecked] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  useEffect(() => {
    const checkUser = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      setIsAuthenticated(!!session);
      setAuthChecked(true);
    };
    checkUser();
  }, []);

  if (!authChecked) return <div style={LOADING_STYLE}><h1>Verifying Identity...</h1></div>;
  if (!isAuthenticated) return <Navigate to="/login" replace />;

  return (
    <GameProvider>
      <DashboardContent />
    </GameProvider>
  );
}