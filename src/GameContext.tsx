import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { supabase } from './supabaseClient';
import { coalesce } from './lib/coalesce';
import { Unit, Facility, Settlement, Shipment, gameStateData, FacilityType, UnitType, Nation, Order, Profile, CombatExchange, Notification, GameFeed, EventType, ScoreObject, Planet, Contract, ContractClause, ContractDue, ContractFulfillment, AutoTransfer, ShipmentItem } from './types';
import { RealtimeChannel } from '@supabase/supabase-js';
import { boardRowsFromOwnTables, type BoardPieceRow, type WorldShipmentRow } from './board/livePieces';

interface GameContextType {
  units: Unit[];
  facilities: Facility[];
  facilityTypes: FacilityType[];
  unitTypes: UnitType[];
  gameState: gameStateData | null;
  settlements: Settlement[];
  shipments: Shipment[];
  /**
   * Cargo manifests for `shipments`, flat. One row per (shipment, resource); group by
   * `shipment_id` to read a shipment's cargo. Kept flat rather than nested on Shipment
   * because it arrives as its own realtime table, exactly like every other list here.
   */
  shipmentItems: ShipmentItem[];
  orders: Order[]; 
  combat: CombatExchange[];
  notifications: Notification[];
  gameFeed: GameFeed[];    
  eventTypes: EventType[]; 
  scoreBreakdown: Record<string, number>; // Added tracking type for breakdown
  nationScores: ScoreObject[];
  nation: Nation | null;
  nationId: string | null;
  profile: Profile | null;
  loading: boolean;
  /**
   * Every PLACED piece on the board, for EVERY nation — the shared world state the 3D board draws.
   *
   * Deliberately not `units`/`facilities`/`settlements`, which are scoped to the signed-in nation
   * by both an `.eq()` here and the tables' own RLS. That scoping is right for the dashboards and
   * wrong for the board: a planet is a table everyone is sitting around, so who has built what and
   * where is public. `board_pieces` is the narrow projection that carries only those columns.
   *
   * Falls back to this nation's own rows when the view is unavailable, so a board that has lost
   * the view shows less rather than nothing.
   */
  boardPieces: BoardPieceRow[];
  /**
   * Every shipment in flight, for EVERY nation — the shared trade ledger.
   *
   * `shipments` above is scoped to rows this nation SENT (its RLS returns only `origin_nation` =
   * you, so today not even the receiver sees one coming). A convoy crossing the world is not a
   * private fact, so the board and any world view read this projection instead. Private `notes`
   * are not in it.
   *
   * Empty, with a console warning, when the view is unavailable — never a reason to blank a screen.
   */
  worldShipments: WorldShipmentRow[];
  /**
   * Re-read every table for the signed-in nation, now.
   *
   * Realtime is the normal path — a change lands, the subscription fires, everything refetches.
   * This is for the case realtime cannot cover: THIS client just made a write and must show the
   * result immediately. Waiting on the round-trip through the WAL means a placed piece takes an
   * indeterminate moment to appear, or (when a realtime message is filtered or dropped) never
   * does until the surface is remounted — which is exactly the bug this was added for.
   */
  refresh: () => Promise<void>;

  // --- Board geometry -----------------------------------------------------
  /** All planets on the board. World data — every nation sees the same list. */
  planets: Planet[];

  // --- Contract layer -----------------------------------------------------
  // Scoped by RLS to contracts this nation is a party to (either side), so no
  // client-side filtering by nation is needed on any of these four.
  contracts: Contract[];
  contractClauses: ContractClause[];
  contractDues: ContractDue[];
  contractFulfillments: ContractFulfillment[];
  /** This nation's standing auto-transfer instructions. Private to the owner. */
  autoTransfers: AutoTransfer[];
}

const GameContext = createContext<GameContextType | undefined>(undefined);

/**
 * Game data provider — RE-ENTRANT.
 *
 * If a GameProvider is already above this one in the tree, this renders its children and
 * nothing else, so the inner mount reuses the outer provider's data.
 *
 * Why that matters: several top-level surfaces wrap themselves in a provider so they work
 * standalone (the dashboard, the admin panel, and `Board.tsx`, which is served on its own
 * at `/board`). The moment the board is ALSO mounted inside the dashboard — which it now
 * is, as a tab — a naive provider would spin up a second copy of itself: a duplicate full
 * `fetchData()` on every change, and a second realtime subscription using the same channel
 * name `game-room-${id}`. That is double the query load per player, and two subscribers on
 * one channel topic. With 10–100 concurrent players on a free-tier instance, that is not a
 * rounding error.
 *
 * Making the provider re-entrant fixes it in ONE place, for every current and future
 * nesting, rather than requiring each surface to know whether it happens to be embedded.
 * It also keeps each surface independently mountable, which is what let them be developed
 * and tested in isolation in the first place.
 */
export const GameProvider = ({ children }: { children: ReactNode }) => {
  const existing = useContext(GameContext);
  // Already provided higher up: reuse it. `useContext` above is unconditional, so this
  // early return does not violate the rules of hooks — all the state lives in the inner
  // component below, which simply is not mounted in that case.
  if (existing) return <>{children}</>;
  return <GameProviderRoot>{children}</GameProviderRoot>;
};

const GameProviderRoot = ({ children }: { children: ReactNode }) => {
  const [units, setUnits] = useState<Unit[]>([]);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [facilityTypes, setFacilityTypes] = useState<FacilityType[]>([]);
  const [unitTypes, setUnitTypes] = useState<UnitType[]>([]);
  const [gameState, setGameState] = useState<gameStateData | null>(null);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [shipmentItems, setShipmentItems] = useState<ShipmentItem[]>([]);
  const [orders, setOrders] = useState<Order[]>([]); 
  const [combat, setCombat] = useState<CombatExchange[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [gameFeed, setGameFeed] = useState<GameFeed[]>([]);    
  const [eventTypes, setEventTypes] = useState<EventType[]>([]); 
  const [scoreBreakdown, setScoreBreakdown] = useState<Record<string, number>>({}); // Added state
  const [nation, setNation] = useState<Nation | null>(null);
  const [nationId, setNationId] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [nationScores, setNationScores] = useState<ScoreObject[]>([]);
  const [planets, setPlanets] = useState<Planet[]>([]);
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [contractClauses, setContractClauses] = useState<ContractClause[]>([]);
  const [contractDues, setContractDues] = useState<ContractDue[]>([]);
  const [contractFulfillments, setContractFulfillments] = useState<ContractFulfillment[]>([]);
  const [autoTransfers, setAutoTransfers] = useState<AutoTransfer[]>([]);
  const [boardPieces, setBoardPieces] = useState<BoardPieceRow[]>([]);
  const [worldShipments, setWorldShipments] = useState<WorldShipmentRow[]>([]);

  const fetchData = async (id: string, role: string) => {
    const notificationQuery = role === 'Admin' 
      ? supabase.from('notifications').select('*')
      : supabase.from('notifications').select('*').eq('receiving_nation', id);

    // NOTE on the contract/planet queries below: they are deliberately unfiltered.
    // RLS scopes them server-side (planets are world data; contracts and their children
    // are visible only to the two party nations; auto_transfers only to their owner), so
    // adding an .eq() here would duplicate the rule in a second place and let the two
    // drift apart. See migration 20260817190000_rls_realtime_spatial_contract_tables.sql.
    const [u, f, ft, ut, g, set, ship, n, ord, comb, notifs, feed, et, breakdownResult, nationScores,
           plan, con, clauses, dues, fulfills, autos, shipItems, board, world] = await Promise.all([
      supabase.from('units').select('*').eq('nation_id', id),
      supabase.from('facilities').select('*').eq('owner_nation', id),
      supabase.from('facility_types').select('*'),
      supabase.from('unit_types').select('*'),
      supabase.from('game_state').select('*').maybeSingle(),
      supabase.from('settlements').select('*').eq('owner_nation', id),
      supabase.from('shipments').select('*').eq('origin_nation', id),
      supabase.from('nation').select('*').eq('id', id).maybeSingle(),
      supabase.from('factory_orders').select('*').eq('nation_id', id),
      supabase.from('combat_exchanges').select('*').or(`aggressor_nation.eq.${id},victim_nation.eq.${id}`),
      notificationQuery,
      supabase.from('game_feed').select('*').order('created_at', { ascending: false }).limit(999),
      supabase.from('event_types').select('*'), 
      supabase.rpc('get_nation_score_breakdown', { target_nation_id: id }),
      supabase.from('nation_scores').select('*'),
      supabase.from('planets').select('*').order('slot'),
      supabase.from('contracts').select('*').order('id', { ascending: false }),
      supabase.from('contract_clauses').select('*'),
      supabase.from('contract_dues').select('*'),
      supabase.from('contract_fulfillments').select('*'),
      supabase.from('auto_transfers').select('*'),
      supabase.from('shipment_items').select('*'),
      // UNFILTERED on purpose — see `boardPieces` on the context type. This is the one read that
      // is meant to cross nation lines, and the view is what makes that safe.
      supabase.from('board_pieces').select('*'),
      // Also unfiltered, and for the same reason — see `worldShipments` on the context type.
      supabase.from('world_shipments').select('*'),
    ]);

    // Map the RPC row returns into a dynamic key-value lookup map
    const breakdownObj: Record<string, number> = {};
    let grandTotal = 0;
    
    if (breakdownResult.data) {
      breakdownResult.data.forEach((row: { event_type: string; total_points: number | string }) => {
        const points = Number(row.total_points) || 0;
        breakdownObj[row.event_type] = points;
        grandTotal += points;
      });
    }
    breakdownObj['grand_total'] = grandTotal;

    setUnits(u.data || []);
    setFacilities(f.data || []);
    setFacilityTypes(ft.data || []);
    setUnitTypes(ut.data || []);
    setGameState(g.data || null);
    setSettlements(set.data || []);
    setShipments(ship.data || []);
    setNation(n.data || null);
    setOrders(ord.data || []); 
    setCombat(comb.data || []);
    setNotifications(notifs.data || []);
    setGameFeed(feed.data || []);
    setEventTypes(et.data || []);
    setScoreBreakdown(breakdownObj);
    setNationScores(nationScores.data || []);
    setPlanets(plan.data || []);
    setContracts(con.data || []);
    setContractClauses(clauses.data || []);
    setContractDues(dues.data || []);
    setContractFulfillments(fulfills.data || []);
    setAutoTransfers(autos.data || []);
    setShipmentItems(shipItems.data || []);

    // The board view is the only query here that is allowed to be absent: it arrives with its own
    // migration, and until that is applied every player still gets a working (own-nation) board
    // rather than an empty one.
    if (board.error) {
      console.warn('[GameContext] board_pieces unavailable — board shows this nation only:', board.error.message);
      setBoardPieces(
        boardRowsFromOwnTables({
          planets: plan.data || [],
          units: u.data || [],
          facilities: f.data || [],
          settlements: set.data || [],
        }),
      );
    } else {
      setBoardPieces((board.data as BoardPieceRow[]) || []);
    }

    if (world.error) {
      console.warn('[GameContext] world_shipments unavailable — no cross-nation trade view:', world.error.message);
      setWorldShipments([]);
    } else {
      // `cargo` arrives only once the manifest view (20260910150000) is applied; default it so
      // every consumer can treat a shipment as having a manifest, empty or not.
      setWorldShipments(
        ((world.data as WorldShipmentRow[]) || []).map((row) => ({ ...row, cargo: row.cargo ?? [] })),
      );
    }
  };
  
  /**
   * Re-read ONLY the shared board — what the database's "board changed" broadcast asks for. Two
   * views instead of fetchData's twenty-odd queries, because it fires whenever ANY nation moves a
   * piece. A failed read keeps what the board already has rather than blanking it.
   */
  const fetchBoard = async () => {
    const [board, world] = await Promise.all([
      supabase.from('board_pieces').select('*'),
      supabase.from('world_shipments').select('*'),
    ]);
    if (!board.error) setBoardPieces((board.data as BoardPieceRow[]) || []);
    if (!world.error) {
      setWorldShipments(
        ((world.data as WorldShipmentRow[]) || []).map((row) => ({ ...row, cargo: row.cargo ?? [] })),
      );
    }
  };

  /**
   * Refetch on demand — see `refresh` on the context type. Reads the nation/role out of state
   * rather than taking them as arguments so a caller never has to know them, and no-ops before
   * sign-in rather than firing a query with a null nation.
   */
  const refresh = async (): Promise<void> => {
    if (!nationId) return;
    await fetchData(nationId, profile?.role ?? '');
  };

  useEffect(() => {
    let channel: RealtimeChannel;
    let boardChannel: RealtimeChannel | undefined;
    let isMounted = true;
    // One board refetch per burst of broadcasts (an interval advance sends several).
    const boardRefetch = coalesce(() => void fetchBoard(), 300);
  
    const init = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || !isMounted) return;
  
      const { data: profileData } = await supabase.from('profiles').select('*').eq('id', user.id).single();
  
      if (!isMounted || !profileData?.nation_id) {
        setLoading(false);
        return;
      }

      const id = profileData.nation_id;
      const role = profileData.role;
      setProfile(profileData as Profile);
      setNationId(id);
      await fetchData(id, role);
      setLoading(false);
  
      if (isMounted) {
        channel = supabase.channel(`game-room-${id}`);
  
        channel
          .on('postgres_changes', { event: '*', schema: 'public', table: 'units', filter: `nation_id=eq.${id}` }, () => fetchData(id, role))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'facilities', filter: `owner_nation=eq.${id}` }, () => fetchData(id, role))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'settlements', filter: `owner_nation=eq.${id}` }, () => fetchData(id, role))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'shipments', filter: `origin_nation=eq.${id}` }, () => fetchData(id, role))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'nation', filter: `id=eq.${id}` }, () => fetchData(id, role))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'factory_orders', filter: `nation_id=eq.${id}` }, () => fetchData(id, role)) 
          .on('postgres_changes', { event: '*', schema: 'public', table: 'game_state' }, () => fetchData(id, role))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'combat_exchanges' }, () => fetchData(id, role))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, () => fetchData(id, role))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'game_feed' }, () => fetchData(id, role))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'event_types' }, () => fetchData(id, role))
          // Contract layer + board geometry. No `filter` on these: realtime applies the
          // same RLS policies as the initial fetch, so a nation is only notified about
          // contracts it is a party to and auto-transfers it owns.
          .on('postgres_changes', { event: '*', schema: 'public', table: 'contracts' }, () => fetchData(id, role))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_clauses' }, () => fetchData(id, role))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_dues' }, () => fetchData(id, role))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_fulfillments' }, () => fetchData(id, role))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'auto_transfers' }, () => fetchData(id, role))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'planets' }, () => fetchData(id, role))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'shipment_items' }, () => fetchData(id, role))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles', filter: `id=eq.${user.id}` }, (payload) => {
             setProfile(payload.new as Profile);
          })
          
          channel.subscribe((status, err) => {
            if (status === 'SUBSCRIBED') {
              console.log('%c⚡ Supabase Realtime: Successfully connected!', 'color: #00ff00; font-weight: bold;');
            }
            if (status === 'TIMED_OUT') {
              console.error('❌ Supabase Realtime: Connection timed out. Check network or table filters.');
            }
            if (status === 'CHANNEL_ERROR') {
              console.error('❌ Supabase Realtime: Channel error occurred:', err?.message || 'Unknown error');
            }
          });

          // ── Every nation's board, live ────────────────────────────────────────────────────
          // The subscriptions above only hear THIS nation's rows. Whenever any nation places,
          // moves, loads or unloads a piece, the database broadcasts "board_changed" on the
          // private topic `board` (migration 20260911160000), and this re-reads the shared views.
          // The message carries no game data; the refetch goes through the same views and grants
          // as always. Private, so the player's session has to be handed to Realtime first.
          await supabase.realtime.setAuth();
          if (!isMounted) return;
          boardChannel = supabase
            .channel('board', { config: { private: true } })
            .on('broadcast', { event: 'board_changed' }, () => boardRefetch.call())
            .subscribe((status, err) => {
              if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
                console.error('❌ Board broadcast:', status, err?.message || '');
              }
            });
      }
    };
  
    init();
    return () => {
      isMounted = false;
      boardRefetch.cancel();
      if (channel) supabase.removeChannel(channel);
      if (boardChannel) supabase.removeChannel(boardChannel);
    };
  }, []);

  return (
    <GameContext.Provider value={{ 
        units, facilities, facilityTypes, unitTypes, settlements, shipments, 
        orders, combat, notifications, gameFeed, eventTypes, scoreBreakdown, nationScores, nation,
        nationId, profile, gameState, loading, refresh, boardPieces, worldShipments,
        planets, contracts, contractClauses, contractDues, contractFulfillments, autoTransfers,
        shipmentItems
    }}>
      {children}
    </GameContext.Provider>
  );
};

export const useGameData = () => {
  const context = useContext(GameContext);
  if (!context) throw new Error("useGameData must be used within GameProvider");
  return context;
};