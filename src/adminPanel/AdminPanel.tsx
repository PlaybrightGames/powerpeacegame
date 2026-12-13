import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { GameProvider, useGameData, useLiveFeed } from '../GameContext';
import { supabase } from '../supabaseClient';
import { classifyRpcMessage } from '../lib/rpcStatus';
import { resolveIntervalMs, clockStalledBy } from '../lib/interval';
import { resolveSpinDirection, type SpinDirection } from '../lib/rotation';
import { useIntervalCountdown } from '../hooks/useIntervalCountdown';
import '../styles/adminStyles.css';

function AdminNotificationView() {
  const { notifications } = useGameData();
  const filtered = notifications
    .filter(n => !n.is_resolved && n.is_admin === true)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  const handleResolve = async (id: number) => {
    try {
      const { error } = await supabase.from('Notifications').update({ is_resolved: true }).eq('id', id);
      if (error) throw error;
    } catch (err) { console.error(err); }
  };

  return (
    <div className="admin-notification-container">
      <div className="admin-notification-header">
        <span className="admin-notification-title">Admin Alerts ({filtered.length})</span>
      </div>
      <div className="admin-notification-body">
        {filtered.length === 0 ? (
          <div className="admin-notification-empty">No pending admin alerts</div>
        ) : (
          filtered.map(n => (
            <div key={n.id} className="admin-notification-item">
              <div className="admin-notification-item-header">{n.header}</div>
              <div className="admin-notification-item-body">{n.body}</div>
              <div className="admin-notification-actions">
                <button className="admin-notification-dismiss" onClick={() => handleResolve(n.id)}>Dismiss</button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/**
 * The host's cross-nation feed — EVERY nation's events, newest first.
 *
 * Reads `adminFeed`, not `gameFeed`. They are different lists on purpose: `gameFeed` is scoped to
 * the signed-in nation (so an Admin's own dashboard feed is their nation's, like everyone else's),
 * and this one is the whole game. They used to be the same array, which is what made the Admin's
 * dashboard feed show only the handful of the newest global rows that happened to be their own.
 *
 * Paged rather than fetched whole: the feed is 26k rows and growing, so "all of it" is not a
 * sensible default even for the host.
 */
function GameFeedView() {
  // The host's cross-nation feed is on screen whenever the admin panel is — see the matching note
  // in the dashboard's own GameFeedView.
  useLiveFeed();
  const { adminFeed, adminFeedHasMore, feedLoadingMore, loadMoreFeed } = useGameData();
  const filtered = [...adminFeed]
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  return (
    <div className="admin-notification-container">
      <div className="admin-notification-header">
        <span className="admin-notification-title">
          Game Feed ({filtered.length}
          {adminFeedHasMore ? '+' : ''})
        </span>
      </div>
      <div className="admin-notification-body">
        {filtered.length === 0 ? (
          <div className="admin-notification-empty">No game events</div>
        ) : (
          filtered.map(n => {
            const isPositive = n.point_value > 0;
            return (
              <div key={n.id} className="admin-notification-item display-block">
                <div className="admin-notification-item-body">{n.body}</div>
                <span>Interval: {n.interval} | Cycle: {n.cycle} | </span>
                <span className={isPositive ? "points-positive" : "points-negative"}>
                    {' Points: '} 
                    {isPositive && '+'} 
                    {n.point_value}
                </span>
              </div>
            );
          })
        )}
        <div aria-live="polite" aria-busy={feedLoadingMore}>
          {adminFeedHasMore && (
            <button
              type="button"
              onClick={() => void loadMoreFeed('all')}
              disabled={feedLoadingMore}
            >
              {feedLoadingMore ? 'Loading older events…' : 'Load older events'}
            </button>
          )}
          {!adminFeedHasMore && filtered.length > 0 && (
            <div className="admin-notification-empty">Start of the game&rsquo;s history.</div>
          )}
        </div>
      </div>
    </div>
  );
}

function AdminPanelContent() {
  const { gameState, notifications, unitTypes, facilityTypes, planets, refresh } = useGameData(); 
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [detectedRole, setDetectedRole] = useState<string>('Unknown');
  
  // Modal Visibility States
  const [showAddModal, setShowAddModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showTreasuryModal, setShowTreasuryModal] = useState(false);
  const [showPointsModal, setShowPointsModal] = useState(false);
  const [showHealthModal, setShowHealthModal] = useState(false);
  const [showResourceModal, setShowResourceModal] = useState(false);
  
  // Shared Form Parameters
  const [pieceType, setPieceType] = useState('');
  const [numPieces, setNumPieces] = useState('1');
  const [nationId, setNationId] = useState('');
  const [typeId, setTypeId] = useState('');
  const [pointAmount, setPointAmount] = useState('');
  const [customPointMessage, setCustomPointMessage] = useState('');
  const [treasuryAmount, setTreasuryAmount] = useState('');
  const [healthAmount, setHealthAmount] = useState('');
  const [destinationId, setDestinationId] = useState('');

  // Resource Adjuster Form States
  const [resourceAmount, setResourceAmount] = useState('');
  const [resourceType, setResourceType] = useState('');

  const adminNotifCount = notifications.filter(n => !n.is_resolved && n.is_admin === true).length;

  const timerString = useIntervalCountdown();

  // A ticking "now" for clock-health checks. The countdown hook only returns a label,
  // and a stall has to be detected against the wall clock, not against the label.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const getBackendKey = (resourceName: string): string => {
    const compoundWords: Record<string, string> = {
      'Copper Ore': 'copper_ore',
      'Gold Ore': 'gold_ore',
      'Iron Ore': 'iron_ore',
      'Aluminum Ore': 'aluminum_ore',
      'Titanium Ore': 'titanium_ore',
      'Platinum Ore': 'platinum_ore',
      'Uranium Ore': 'uranium_ore',
      'Diamond Ore': 'diamond_ore'
    };

    if (compoundWords[resourceName]) {
      return compoundWords[resourceName];
    }

    // Single word columns are now lowercase
    return resourceName.toLowerCase();
  };

  useEffect(() => {
    const checkAdminRole = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) { setIsAdmin(false); return; }
        const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single();
        const role = profile?.role || 'No Role Found';
        setDetectedRole(role);
        setIsAdmin(role.toLowerCase() === 'admin');
      } catch { setIsAdmin(false); }
    };
    checkAdminRole();
  }, []);

  // Determine status display logic
  const isQueuedToPause = gameState?.is_active && gameState.queue_action === 'pause';
  const statusText = isQueuedToPause
    ? "GAME WILL PAUSE AT THE END OF THIS INTERVAL"
    : (gameState?.is_active ? 'ACTIVE' : 'PAUSED');

  // Clock health. The game only moves when the once-a-minute pg_cron heartbeat fires;
  // if that job is disabled or erroring, the countdown just sits at 00:00, which looks
  // exactly like a normal moment before a tick. Re-evaluated on the same tick as the
  // countdown so the host sees a stall within a minute of it starting.
  const stalledByMs = clockStalledBy(
    gameState?.next_interval_time,
    nowMs,
    gameState?.is_active,
  );
  const stalledMinutes = Math.floor(stalledByMs / 60000);

  const handleQueueAction = async (action: 'pause' | 'resume' | 'restart') => {
    if (!gameState) return;
    if (action === 'restart' && !window.confirm("Are you sure?")) return;
    setLoading(true);
    try {
      if (action === 'restart') {
        // Restart still runs through interval_update (full reset of state).
        await supabase.from('game_state').update({ queue_action: 'restart' }).eq('id', gameState.id);
        await handleAdvance();
      } else {
        // Pause/Resume are dedicated clock RPCs: pause records the remaining time,
        // resume continues from it — neither advances an interval.
        const { data, error: rpcError } = await supabase.rpc(action === 'pause' ? 'pause_game' : 'resume_game');
        if (rpcError) throw new Error(rpcError.message);
        if (classifyRpcMessage(data) === 'error') setError(data);
      }
    } catch (err: any) { setError(err.message); } finally { setLoading(false); }
  };

  /**
   * Set the interval length (host setting). Takes effect at the NEXT boundary, not
   * immediately: the current interval keeps the target it was already stamped with,
   * so a mid-game change never yanks time away from players who are mid-decision.
   */
  const handleSetIntervalLength = async (minutes: number) => {
    if (!gameState) return;
    const ms = Math.round(minutes * 60 * 1000);
    // Mirrors the DB check constraint, so a bad value is refused here with a clear
    // message instead of surfacing as a raw constraint violation.
    if (!Number.isFinite(ms) || ms < 30_000) {
      setError('Interval length must be at least 0.5 minutes.');
      return;
    }
    setLoading(true);
    try {
      const { error: updateError } = await supabase
        .from('game_state')
        .update({ interval_length_ms: ms })
        .eq('id', gameState.id);
      if (updateError) throw new Error(updateError.message);
    } catch (err: any) { setError(err.message); } finally { setLoading(false); }
  };

  /**
   * Set which way one planet spins (host setting; the rate is fixed at one turn per cycle).
   * Applies immediately. Mid-cycle the planet jumps to its mirrored position; at a cycle boundary
   * every planet is at its start angle, so the change is seamless.
   */
  const handleSetSpinDirection = async (planetId: string, direction: SpinDirection) => {
    setLoading(true);
    try {
      const { data, error: rpcError } = await supabase.rpc('set_planet_spin_direction', {
        p_planet_id: planetId,
        p_direction: direction,
      });
      if (rpcError) throw new Error(rpcError.message);
      if (classifyRpcMessage(data) === 'error') setError(data);
      // Refetch rather than wait on realtime, which is not reliably delivering changes.
      else await refresh();
    } catch (err: any) { setError(err.message); } finally { setLoading(false); }
  };

  const handleAdvance = async () => {
    setLoading(true);
    try {
      // admin_advance_interval(), not interval_update(): the raw advance is no longer
      // callable by clients at all (it was executable by `anon`, so anyone holding the
      // publishable key could advance the game). The wrapper verifies the Admin role
      // server-side and returns a refusal string if the caller is not one.
      const { data, error: rpcError } = await supabase.rpc('admin_advance_interval');
      if (rpcError) throw new Error(rpcError.message);
      // The RPC returns a severity-prefixed string ("SUCCESS"/"SUCCESS: ..."/
      // "NOTICE: ..."/"CRITICAL ERROR: ..."). Only genuine failures belong in the
      // error banner — a decorated success like "SUCCESS: Game Paused" must not.
      if (classifyRpcMessage(data) === 'error') setError(data);
    } catch (err: any) { setError(err.message); } finally { setLoading(false); }
  };

  const handleAddPiece = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const count = parseInt(numPieces, 10);
      if (isNaN(count) || count < 1) throw new Error('Number of pieces must be at least 1');
      const { data, error: rpcError } = await supabase.rpc('admin_add_piece', { p_piece_type: pieceType, p_num_pieces: count, p_nation_id: nationId });
      if (rpcError) throw new Error(rpcError.message);
      setShowAddModal(false);
      setPieceType('');
      setNumPieces('');
      setNationId('');
    } catch (err: any) { setError(err.message); } finally { setLoading(false); }
    setNumPieces('1');
  };

  const handleDeletePiece = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.confirm(`Are you sure you want to permanently delete this ${pieceType}?`)) return;
    setLoading(true);
    try {
      const { error: rpcError } = await supabase.rpc('delete_piece', { 
        p_type: pieceType, 
        p_type_id: parseInt(typeId, 10), 
        p_nation_id: nationId 
      });
      if (rpcError) throw new Error(rpcError.message);
      setShowDeleteModal(false);
      setPieceType('');
      setTypeId('');
      setNationId('');
    } catch (err: any) { setError(err.message); } finally { setLoading(false); }
  };

  const handleAdjustTreasury = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const { error: rpcError } = await supabase.rpc('adjust_treasury', {
        p_nation_id: nationId,
        p_amount: parseInt(treasuryAmount, 10)
      });
      if (rpcError) throw new Error(rpcError.message);
      setShowTreasuryModal(false);
      setNationId('');
      setTreasuryAmount('');
    } catch (err: any) { setError(err.message); } finally { setLoading(false); }
  };

  const handleAdjustPoints = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const { error: rpcError } = await supabase.rpc('admin_add_game_event', { 
        p_event_type: 'admin_decision',
        p_body: 'An admin awarded ' + pointAmount + ' points to nation ' + nationId + '. Reason: "' + customPointMessage + '"',
        p_custom_pv: true,
        p_point_value: pointAmount,
        p_nation: nationId
      });
      if (rpcError) throw new Error(rpcError.message);
      setShowPointsModal(false);
      setPointAmount('');
      setNationId('');
      setCustomPointMessage('');
    } catch (err: any) { setError(err.message); } finally { setLoading(false); }
  };

  const handleAdjustHealth = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const { error: rpcError } = await supabase.rpc('adjust_piece_health', {
        p_amount: parseInt(healthAmount, 10) > 0 ? parseInt(healthAmount, 10) : 1,
        p_destination_id: parseInt(destinationId, 10),
        p_destination_type: pieceType,
        p_destination_nation: nationId
      });
      if (rpcError) throw new Error(rpcError.message);
      setShowHealthModal(false);
      setHealthAmount('');
      setDestinationId('');
      setPieceType('');
      setNationId('');
    } catch (err: any) { setError(err.message); } finally { setLoading(false); }
  };

  const handleAdjustResources = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const { error: rpcError } = await supabase.rpc('adjust_resources', {
        p_amount: parseInt(resourceAmount, 10),
        p_resource: getBackendKey(resourceType),
        p_destination_id: parseInt(destinationId, 10),
        p_destination_type: pieceType,
        p_destination_nation: nationId
      });
      if (rpcError) throw new Error(rpcError.message);
      setShowResourceModal(false);
      setResourceAmount('');
      setResourceType('');
      setDestinationId('');
      setPieceType('');
      setNationId('');
    } catch (err: any) { setError(err.message); } finally { setLoading(false); }
  };

  if (isAdmin === null) return <div className="admin-loading">Verifying Admin Credentials...</div>; 

  if (isAdmin === false) {
    return (
      <div className="admin-access-denied">
        <div>⚠️ ACCESS DENIED</div>
        <div>Authorized Role Required: <strong>Admin</strong></div>
        <button onClick={() => navigate('/dashboard')}>Return to Dashboard</button>
      </div>
    );
  }

  if (!gameState) return null;

  return (
    <div className="admin-panel-layout-root">

      {error && (
        <div className="admin-error-banner-global">
          <strong>Error:</strong> {error}
          <button onClick={() => setError(null)} className="admin-error-dismiss-btn">Dismiss</button>
        </div>
      )}

      <div className="admin-panel-bar">
        <div className="admin-controls-title">Admin Controls</div>
        <button className="admin-btn" style={{ background: '#2836d4' }} onClick={() => navigate('/dashboard')}>Nation View</button>
        <button className="admin-btn" style={{ background: gameState.is_active ? '#4a3728' : '#2e4d2e' }} onClick={() => handleQueueAction(gameState.is_active ? 'pause' : 'resume')}>
          {loading ? '...' : gameState.is_active ? 'Pause' : 'Resume'}
        </button>
        <button className="admin-btn" style={{ background: '#b30000' }} onClick={() => handleQueueAction('restart')}>Restart</button>
        <button className="admin-btn" style={{ background: '#333' }} onClick={handleAdvance}>Advance Interval</button>
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#ccc', fontSize: '13px' }}>
          Interval (min)
          <input
            type="number"
            min={0.5}
            step={0.5}
            defaultValue={(resolveIntervalMs(gameState.interval_length_ms) / 60000).toString()}
            aria-label="Interval length in minutes"
            title="Applies from the next interval boundary"
            onBlur={(e) => {
              const next = Number(e.target.value);
              if (next !== resolveIntervalMs(gameState.interval_length_ms) / 60000) {
                handleSetIntervalLength(next);
              }
            }}
            style={{ width: '64px', background: '#222', color: '#fff', border: '1px solid #555', borderRadius: '4px', padding: '4px' }}
          />
        </label>
        {/* STACKED — name above dropdown, one planet per block. This bar is a single narrow column
            (`.admin-panel-bar`) whose items all stretch to the widest one, so anything laid out
            side by side here widens every button in it; a row of four dropdowns pushed the
            buttons (Resume included) underneath the panels beside the bar. */}
        <div role="group" aria-label="Planet spin direction" style={{ display: 'flex', flexDirection: 'column', gap: '6px', color: '#ccc', fontSize: '13px', textAlign: 'left' }}>
          <span>Spin</span>
          {planets.map((p) => (
            <label key={p.planet_id} style={{ display: 'flex', flexDirection: 'column', gap: '2px', whiteSpace: 'nowrap' }}>
              {p.name ?? p.planet_id}
              <select
                aria-label={`${p.name ?? p.planet_id} spin direction`}
                title="One full turn per cycle. Changing it mid-cycle makes the planet jump to its mirrored position; at a cycle boundary it is seamless."
                value={resolveSpinDirection(p.spin_direction)}
                onChange={(e) => handleSetSpinDirection(p.planet_id, e.target.value as SpinDirection)}
                style={{ background: '#222', color: '#fff', border: '1px solid #555', borderRadius: '4px', padding: '4px', fontSize: '12px', width: '100%' }}
              >
                <option value="clockwise">Clockwise</option>
                <option value="counterclockwise">Counter-clockwise</option>
              </select>
            </label>
          ))}
        </div>
        <button className="admin-btn" style={{ background: '#2e4d2e' }} onClick={() => setShowAddModal(true)}>+ Add Piece</button>
        <button className="admin-btn" style={{ background: '#b30000' }} onClick={() => setShowDeleteModal(true)}>- Delete Piece</button>
        <button className="admin-btn" style={{ background: '#bda118', color: '#000', fontWeight: 'bold' }} onClick={() => setShowTreasuryModal(true)}>Adjust Treasury</button>
        <button className="admin-btn" style={{ background: '#38d989', color: '#000', fontWeight: 'bold' }} onClick={() => setShowPointsModal(true)}>Adjust Points</button>
        <button className="admin-btn" style={{ background: '#d93838', color: '#fff', fontWeight: 'bold' }} onClick={() => setShowHealthModal(true)}>Adjust Health</button>
        <button className="admin-btn" style={{ background: '#ff7700', color: '#fff', fontWeight: 'bold' }} onClick={() => setShowResourceModal(true)}>Adjust Resources</button>

        {showAddModal && (
          <div className="admin-modal-overlay">
            <form onSubmit={handleAddPiece} className="admin-modal-form">
              <h3>Add Piece</h3>
              <span>Piece Type</span>
              <select aria-label="Piece Type" value={pieceType} onChange={(e) => setPieceType(e.target.value)} required>
                <option value="" disabled>Select a piece type</option>
                <optgroup label="Units">
                  {unitTypes.map((u) => ( <option key={`unit-${u.unit_type}`} value={u.unit_type}>{u.unit_type}</option>))}
                </optgroup>
                <optgroup label="Facilities">
                  {facilityTypes.map((f) => ( <option key={`fac-${f.facility_type}`} value={f.facility_type}>{f.facility_type}</option>))}
                </optgroup>
              </select>
              <span>Number of Pieces</span>
              <input aria-label="Number of Pieces" type="number" min="1" value={numPieces} onChange={(e) => setNumPieces(e.target.value)}  placeholder="1,2,3..." required />
              <span>Nation ID</span>
              <input aria-label="Nation ID" value={nationId} onChange={(e) => setNationId(e.target.value)}  placeholder="A-Z" required />
              <button type="submit" className="admin-btn-modal" disabled={loading}>Confirm</button>
              <button type="button" onClick={() => setShowAddModal(false)}>Cancel</button>
            </form>
          </div>
        )}

        {showDeleteModal && (
          <div className="admin-modal-overlay">
            <form onSubmit={handleDeletePiece} className="admin-modal-form">
              <h3>Delete Piece</h3>
              <span>Piece Type (e.g. Worker, Factory)</span>
              <input aria-label="Piece Type (e.g. Worker, Factory)" value={pieceType} onChange={(e) => setPieceType(e.target.value)} required />
              <span>Type ID (Integer)</span>
              <input aria-label="Type ID (Integer)" type="number" value={typeId} onChange={(e) => setTypeId(e.target.value)} required />
              <span>Nation ID / Owner Nation</span>
              <input aria-label="Nation ID / Owner Nation" value={nationId} onChange={(e) => setNationId(e.target.value)} required />
              <button type="submit" className="admin-btn-modal" style={{ background: '#b30000' }} disabled={loading}>
                {loading ? 'Deleting...' : 'Delete Piece'}
              </button>
              <button type="button" onClick={() => setShowDeleteModal(false)}>Cancel</button>
            </form>
          </div>
        )}

        {showTreasuryModal && (
          <div className="admin-modal-overlay">
            <form onSubmit={handleAdjustTreasury} className="admin-modal-form">
              <h3>Adjust Nation Treasury</h3>
              <span>Nation ID</span>
              <input aria-label="Nation ID" value={nationId} onChange={(e) => setNationId(e.target.value)}  placeholder="A-Z" required />
              <span>Adjustment Amount (Accepts negative values to deduct)</span>
              <input aria-label="Adjustment Amount (Accepts negative values to deduct)" type="number" value={treasuryAmount} onChange={(e) => setTreasuryAmount(e.target.value)} placeholder="e.g. 5000 or -2500" required />
              <button type="submit" className="admin-btn-modal" style={{ background: '#bda118', color: '#000' }} disabled={loading}>
                {loading ? 'Processing...' : 'Apply Adjustment'}
              </button>
              <button type="button" onClick={() => setShowTreasuryModal(false)}>Cancel</button>
            </form>
          </div>
        )}

        {showPointsModal && (
          <div className="admin-modal-overlay">
            <form onSubmit={handleAdjustPoints} className="admin-modal-form">
              <h3>Adjust Nation Points</h3>
              <span>Nation ID</span>
              <input aria-label="Nation ID" value={nationId} onChange={(e) => setNationId(e.target.value)}  placeholder="A-Z" required />
              <span>Adjustment Amount (Accepts negative values to deduct)</span>
              <input aria-label="Adjustment Amount (Accepts negative values to deduct)" type="number" value={pointAmount} onChange={(e) => setPointAmount(e.target.value)} placeholder="e.g. 5 or -3" required />
              <span>Message</span>
              <input aria-label="Message" type="text" value={customPointMessage} onChange={(e) => setCustomPointMessage(e.target.value)} placeholder="e.g: 'Ongoing oil crisis'" required />
              <button type="submit" className="admin-btn-modal" style={{ background: '#38d989', color: '#000' }} disabled={loading}>
                {loading ? 'Processing...' : 'Apply Adjustment'}
              </button>
              <button type="button" onClick={() => setShowPointsModal(false)}>Cancel</button>
            </form>
          </div>
        )}  

        {showHealthModal && (
          <div className="admin-modal-overlay">
            <form onSubmit={handleAdjustHealth} className="admin-modal-form">
              <h3>Adjust Piece Health</h3>
              <span>Piece Type</span>
              <input aria-label="Piece Type" value={pieceType} onChange={(e) => setPieceType(e.target.value)} placeholder="Tank, Troops, etc" required />
              <span>Type ID (Integer)</span>
              <input aria-label="Type ID (Integer)" type="number" value={destinationId} onChange={(e) => setDestinationId(e.target.value)} placeholder="Type ID" required />
              <span>Nation ID</span>
              <input aria-label="Nation ID" value={nationId} onChange={(e) => setNationId(e.target.value)} placeholder="A-Z" required />
              <span>New Health Value (Overwites)</span>
              <input aria-label="New Health Value (Overwrites)" type="number" value={healthAmount} onChange={(e) => setHealthAmount(e.target.value)} placeholder="e.g. 20 or 3" required />
              <button type="submit" className="admin-btn-modal" style={{ background: '#d93838', color: '#fff' }} disabled={loading}>
                {loading ? 'Processing...' : 'Apply Adjustment'}
              </button>
              <button type="button" onClick={() => setShowHealthModal(false)}>Cancel</button>
            </form>
          </div>
        )}

        {showResourceModal && (
          <div className="admin-modal-overlay">
            <form onSubmit={handleAdjustResources} className="admin-modal-form">
              <h3>Adjust Destination Resources</h3>
              <span>Target Type</span>
              <input aria-label="Target Type" value={pieceType} onChange={(e) => setPieceType(e.target.value)} placeholder="e.g., Settlement, Facility" required />
              <span>Target Type ID (Integer)</span>
              <input aria-label="Target Type ID (Integer)" type="number" value={destinationId} onChange={(e) => setDestinationId(e.target.value)} placeholder="e.g., 4" required />
              <span>Owner Nation ID</span>
              <input aria-label="Owner Nation ID" value={nationId} onChange={(e) => setNationId(e.target.value)} placeholder="A-Z" required />
              <span>Resource Name</span>
              <input aria-label="Resource Name" value={resourceType} onChange={(e) => setResourceType(e.target.value)} placeholder="e.g., wood, iron" required />
              <span>New Value (Overwrite)</span>
              <input aria-label="New Value (Overwrite)" type="number" value={resourceAmount} onChange={(e) => setResourceAmount(e.target.value)} placeholder="e.g., 500" required />
              <button type="submit" className="admin-btn-modal" style={{ background: '#ff7700', color: '#fff' }} disabled={loading}>
                {loading ? 'Processing...' : 'Apply Adjustment'}
              </button>
              <button type="button" onClick={() => setShowResourceModal(false)}>Cancel</button>
            </form>
          </div>
        )}
      </div>
      
      <AdminNotificationView />
      <GameFeedView />
      
      <div className="admin-status-grid-container">
        <div className="admin-timer-section">
          <div className="admin-timer-label">TIME UNTIL NEXT INTERVAL</div>
          <div className={`admin-timer-value ${timerString === '00:00' ? 'timer-zero' : 'timer-running'}`}>
            {timerString}
          </div>
        </div>

        <div className="admin-big-card">
          <span className="admin-card-label">STATUS</span>
          <span className={`admin-card-value status-text ${
            isQueuedToPause ? 'status-gold-warning' : (gameState.is_active ? 'status-green-active' : 'status-red-paused')
          }`}>
            {statusText}
          </span>
          {stalledByMs > 0 && (
            // role="alert" so it is announced, not just coloured — and the text says
            // what to do, because the host cannot fix what they cannot diagnose.
            <span role="alert" style={{ display: 'block', marginTop: '6px', color: '#ff6b6b', fontWeight: 'bold', fontSize: '12px' }}>
              ⚠ CLOCK STALLED — {stalledMinutes < 1 ? 'under a minute' : `${stalledMinutes} min`} past due.
              The interval heartbeat is not firing; check the pg_cron job “Main Interval Timer”.
            </span>
          )}
        </div>

        <div className="admin-big-card">
          <span className="admin-card-label">CURRENT CYCLE</span>
          <span className="admin-card-value standard-value">{gameState.cycle}</span>
        </div>

        <div className="admin-big-card">
          <span className="admin-card-label">INTERVAL</span>
          <span className="admin-card-value standard-value">#{gameState.interval}</span>
        </div>
      </div>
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