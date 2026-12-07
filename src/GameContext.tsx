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
  /**
   * THIS nation's own event history, newest first — the record a player disputes a past event
   * from, so it must be complete and reachable even though it is not all loaded at once.
   *
   * Scoped to the signed-in nation for EVERY role, Admin included. That is deliberate and it is
   * a fix: the read used to fetch the newest N rows across ALL nations and let the dashboard
   * filter by nation in JS, which meant a player's own feed was only "however many of the last N
   * global rows happened to be mine". With 26 active nations writing events that was 11 rows out
   * of 50 for an Admin — the surface claimed to be a dispute record and was silently dropping
   * almost everything. The limit now applies per nation, in the database, so N here means N of
   * YOUR events.
   *
   * Holds the first page; call `loadMoreFeed('nation')` for older ones. Nothing is deleted from
   * the database to make this work — see `loadMoreFeed`.
   */
  gameFeed: GameFeed[];
  /**
   * EVERY nation's events, newest first — the host's cross-nation oversight view, used by the
   * admin panel. Empty for a player, and the RLS policy on `game_feed` would return nothing for
   * one anyway.
   *
   * Separate from `gameFeed` rather than a mode of it because an Admin needs both at once: their
   * own nation's feed in the dashboard and the whole game's in the admin panel. One list cannot
   * be both without the filter-in-JS bug described above.
   */
  adminFeed: GameFeed[];
  /** False once `gameFeed` has reached the oldest event this nation has. */
  feedHasMore: boolean;
  /** False once `adminFeed` has reached the oldest event in the game. */
  adminFeedHasMore: boolean;
  /** True while a `loadMoreFeed` page is in flight, so a button can disable itself. */
  feedLoadingMore: boolean;
  /**
   * Append the next page of OLDER events to `gameFeed` (scope `'nation'`, the default) or to
   * `adminFeed` (scope `'all'`).
   *
   * Lazy on purpose: the feed is read on every refresh by every player, so the steady-state cost
   * is what matters and deep history is rarely looked at. A player who never scrolls pays for one
   * page; a player settling a dispute can page back as far as they like.
   *
   * Paged by KEYSET (`created_at < oldest row held`) rather than `OFFSET`. Measured on the real
   * 26k-row feed: keyset is a flat ~0.07 ms per page however deep you go, because it is an index
   * range scan that stops after one page; `OFFSET 4000` is ~1.6 ms and gets worse the further
   * back you go, because the database has to walk and discard everything it skips.
   */
  loadMoreFeed: (scope?: 'nation' | 'all') => Promise<void>;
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
 * How many `game_feed` rows one PAGE holds — the first page on load, and each `loadMoreFeed()`.
 *
 * Was a hard `999` with no way to see anything older, which is the worst of both: ~107 kB raw on
 * every refresh for every player, AND a ceiling on the history a dispute could reach.
 *
 * This number is now only the *page* size, so it trades first-paint cost against how often a
 * player has to press "Load older". It is NOT a cap on what is readable, and nothing is deleted
 * from `game_feed` to make it work — the whole history stays in the database and pages back on
 * demand. Scoring never came from these rows anyway: `get_nation_score_breakdown` aggregates
 * server-side over the entire table, so page size cannot change a score.
 *
 * Keep it small. The first page is paid by every player on every refresh (×100 players ×60
 * intervals/hour); later pages are paid only by the one player who asked for them.
 */
export const GAME_FEED_PAGE = 50;

/**
 * How long a burst of realtime notifications is allowed to settle before the provider refetches.
 *
 * One interval advance writes across seven subsystems, so a player receives a burst of
 * `postgres_changes` messages — their nation, their units, their facilities, their feed entries,
 * their notifications, plus the global `game_state` row — within a few hundred milliseconds of
 * each other. Every one of those used to call `fetchData()`, and `fetchData()` is ~25 queries.
 *
 * 300 ms matches the board channel's existing window (see `boardRefetch` below), which has been
 * running against this same burst pattern since the broadcast migration. `coalesce` also caps the
 * delay at 5x the window, so a continuous trickle of changes can postpone a refresh but never
 * starve one.
 */
const REFETCH_WINDOW_MS = 300;

/**
 * Fold a freshly-fetched NEWEST page of feed rows into whatever the surface already holds.
 *
 * A plain `setGameFeed(page)` would be wrong, because `fetchData` runs on every realtime burst —
 * roughly once per interval. A player who had paged back through five pages of history to settle
 * a dispute would be yanked back to the newest 50 the moment anything in the game changed. So the
 * page is MERGED by `id`, newest first, and the loaded history survives the refresh.
 *
 * The exception is a page that does not overlap what is held at all. That means more than a whole
 * page of events arrived since the last refresh, so there is a hole between the new rows and the
 * old ones; stitching them together would silently present a gap as continuous history. In that
 * case the fresh page REPLACES what was there, and `hasMore` goes back to being whatever the page
 * length implies — the player can page down again, through real rows.
 *
 * `hasMore` is otherwise left alone: discovering newer events says nothing about whether older
 * ones are still unread.
 */
function applyFeedPage(
  page: GameFeed[],
  setRows: React.Dispatch<React.SetStateAction<GameFeed[]>>,
  setHasMore: React.Dispatch<React.SetStateAction<boolean>>,
): void {
  const pageIsFull = page.length === GAME_FEED_PAGE;
  setRows((prev) => {
    if (prev.length === 0) {
      setHasMore(pageIsFull);
      return page;
    }
    const pageIds = new Set(page.map((row) => row.id));
    const overlaps = prev.some((row) => pageIds.has(row.id));
    if (!overlaps) {
      // Gap: the newest page and the held history are not contiguous.
      setHasMore(pageIsFull);
      return page;
    }
    const held = new Set(prev.map((row) => row.id));
    const fresh = page.filter((row) => !held.has(row.id));
    // Both sides are already newest-first, and every `fresh` row is newer than everything held.
    return [...fresh, ...prev];
  });
}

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
  const [adminFeed, setAdminFeed] = useState<GameFeed[]>([]);
  const [feedHasMore, setFeedHasMore] = useState(false);
  const [adminFeedHasMore, setAdminFeedHasMore] = useState(false);
  const [feedLoadingMore, setFeedLoadingMore] = useState(false);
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

    // The feed is the heaviest read on this provider by a wide margin, and it used to ask for the
    // last 999 entries UNFILTERED on every refresh. Two problems, both measured on real data:
    //
    //   • 999 rows is 107 kB raw per refresh, and nobody scrolls 999 feed entries. The dashboard
    //     shows a recent-activity list; GAME_FEED_PAGE is what that list can actually display.
    //   • Unfiltered, the only predicate is the RLS policy `nation = my_nation() OR is_admin()`,
    //     and because that OR is only resolved at execution time the planner cannot use any index
    //     for it. EXPLAIN as an `authenticated` role, on the 26k-row production feed:
    //         Sort (top-N) -> Seq Scan, Rows Removed by Filter: 21858
    //     The `.eq('nation', id)` below changes nothing about WHAT a player may read — RLS still
    //     decides that — but it is a predicate the planner can see when it picks a plan, so the
    //     same read becomes an index scan that stops after GAME_FEED_PAGE rows: 0.19 ms.
    //
    // Admin keeps the unscoped read (it is the host's cross-nation view, and it is one client,
    // not a hundred) and is served by `game_feed_created_at_idx`. See migration
    // 20261207103000_scaling_indexes_rls_cron_log.sql for the matching indexes.
    // A player's OWN feed, for every role including Admin — see `gameFeed` on the context type
    // for why the Admin is not special-cased here any more.
    const feedQuery = supabase
      .from('game_feed')
      .select('*')
      .eq('nation', id)
      .order('created_at', { ascending: false })
      .limit(GAME_FEED_PAGE);

    // The host's cross-nation view, for the admin panel only. A player must not pay for a query
    // whose rows RLS would refuse them anyway, so this is skipped entirely rather than filtered.
    const adminFeedQuery = role === 'Admin'
      ? supabase.from('game_feed').select('*').order('created_at', { ascending: false }).limit(GAME_FEED_PAGE)
      : Promise.resolve({ data: [] as GameFeed[], error: null });

    // NOTE on the contract/planet queries below: they are deliberately unfiltered.
    // RLS scopes them server-side (planets are world data; contracts and their children
    // are visible only to the two party nations; auto_transfers only to their owner), so
    // adding an .eq() here would duplicate the rule in a second place and let the two
    // drift apart. See migration 20260817190000_rls_realtime_spatial_contract_tables.sql.
    const [u, f, ft, ut, g, set, ship, n, ord, comb, notifs, feed, adminFeedResult, et, breakdownResult, nationScores,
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
      feedQuery,
      adminFeedQuery,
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
    applyFeedPage(feed.data || [], setGameFeed, setFeedHasMore);
    applyFeedPage((adminFeedResult.data as GameFeed[]) || [], setAdminFeed, setAdminFeedHasMore);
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
   * Append the next page of OLDER feed events — see `loadMoreFeed` on the context type.
   *
   * Keyset, not OFFSET: the cursor is the `created_at` of the oldest row already held, so the
   * database jumps straight into the index and reads one page. That is a flat cost no matter how
   * far back the player has scrolled, where OFFSET gets steadily slower because it walks and
   * discards every row it skips.
   *
   * Rows are merged by `id` rather than concatenated. A page boundary that falls between two
   * events sharing an identical `created_at` could otherwise re-deliver one; `created_at` is
   * microsecond-precision and these are separate INSERTs, so a collision is vanishingly unlikely,
   * but de-duplicating is a line of code and a duplicated dispute record is not worth the risk.
   */
  const loadMoreFeed = async (scope: 'nation' | 'all' = 'nation'): Promise<void> => {
    const isNationScope = scope === 'nation';
    const held = isNationScope ? gameFeed : adminFeed;
    // Nothing held yet means the first page has not landed; there is no cursor to page from, and
    // `fetchData` is about to supply it anyway.
    if (held.length === 0) return;
    if (isNationScope ? !feedHasMore : !adminFeedHasMore) return;
    if (isNationScope && !nationId) return;

    const oldest = held.reduce(
      (min, row) => (row.created_at < min ? row.created_at : min),
      held[0].created_at,
    );

    setFeedLoadingMore(true);
    try {
      let query = supabase
        .from('game_feed')
        .select('*')
        .lt('created_at', oldest)
        .order('created_at', { ascending: false })
        .limit(GAME_FEED_PAGE);
      // The nation filter is for the PLANNER, not for access control — RLS decides what is
      // readable either way. Without it the policy's `OR is_admin()` is the only predicate and
      // no index can serve it. See `fetchData`.
      if (isNationScope) query = query.eq('nation', nationId as string);

      const { data, error } = await query;
      if (error) {
        console.error('[GameContext] loadMoreFeed failed:', error.message);
        return;
      }
      const page = (data as GameFeed[]) || [];
      const merge = (prev: GameFeed[]): GameFeed[] => {
        const seen = new Set(prev.map((row) => row.id));
        return [...prev, ...page.filter((row) => !seen.has(row.id))];
      };
      if (isNationScope) {
        setGameFeed(merge);
        setFeedHasMore(page.length === GAME_FEED_PAGE);
      } else {
        setAdminFeed(merge);
        setAdminFeedHasMore(page.length === GAME_FEED_PAGE);
      }
    } finally {
      setFeedLoadingMore(false);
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
    const boardRefetch = coalesce(() => void fetchBoard(), REFETCH_WINDOW_MS);
    // ...and one FULL refetch per burst too. Created here rather than inside `init` so the
    // cleanup below can always cancel it, even if the component unmounts mid-sign-in.
    // `fetchData` needs the nation and role, which only exist once `init` has the profile, so
    // the effect holds them and the coalesced callback reads them when the timer fires.
    let subject: { id: string; role: string } | null = null;
    const fullRefetch = coalesce(() => {
      if (subject) void fetchData(subject.id, subject.role);
    }, REFETCH_WINDOW_MS);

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
      // Tell the coalesced refetch who it is fetching for, before any subscription can fire.
      subject = { id, role };
      await fetchData(id, role);
      setLoading(false);
  
      if (isMounted) {
        channel = supabase.channel(`game-room-${id}`);
  
        channel
          .on('postgres_changes', { event: '*', schema: 'public', table: 'units', filter: `nation_id=eq.${id}` }, () => fullRefetch.call())
          .on('postgres_changes', { event: '*', schema: 'public', table: 'facilities', filter: `owner_nation=eq.${id}` }, () => fullRefetch.call())
          .on('postgres_changes', { event: '*', schema: 'public', table: 'settlements', filter: `owner_nation=eq.${id}` }, () => fullRefetch.call())
          .on('postgres_changes', { event: '*', schema: 'public', table: 'shipments', filter: `origin_nation=eq.${id}` }, () => fullRefetch.call())
          .on('postgres_changes', { event: '*', schema: 'public', table: 'nation', filter: `id=eq.${id}` }, () => fullRefetch.call())
          .on('postgres_changes', { event: '*', schema: 'public', table: 'factory_orders', filter: `nation_id=eq.${id}` }, () => fullRefetch.call()) 
          .on('postgres_changes', { event: '*', schema: 'public', table: 'game_state' }, () => fullRefetch.call())
          .on('postgres_changes', { event: '*', schema: 'public', table: 'combat_exchanges' }, () => fullRefetch.call())
          .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, () => fullRefetch.call())
          .on('postgres_changes', { event: '*', schema: 'public', table: 'game_feed' }, () => fullRefetch.call())
          .on('postgres_changes', { event: '*', schema: 'public', table: 'event_types' }, () => fullRefetch.call())
          // Contract layer + board geometry. No `filter` on these: realtime applies the
          // same RLS policies as the initial fetch, so a nation is only notified about
          // contracts it is a party to and auto-transfers it owns.
          .on('postgres_changes', { event: '*', schema: 'public', table: 'contracts' }, () => fullRefetch.call())
          .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_clauses' }, () => fullRefetch.call())
          .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_dues' }, () => fullRefetch.call())
          .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_fulfillments' }, () => fullRefetch.call())
          .on('postgres_changes', { event: '*', schema: 'public', table: 'auto_transfers' }, () => fullRefetch.call())
          .on('postgres_changes', { event: '*', schema: 'public', table: 'planets' }, () => fullRefetch.call())
          .on('postgres_changes', { event: '*', schema: 'public', table: 'shipment_items' }, () => fullRefetch.call())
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
      fullRefetch.cancel();
      boardRefetch.cancel();
      if (channel) supabase.removeChannel(channel);
      if (boardChannel) supabase.removeChannel(boardChannel);
    };
  }, []);

  return (
    <GameContext.Provider value={{ 
        units, facilities, facilityTypes, unitTypes, settlements, shipments, 
        orders, combat, notifications, gameFeed, adminFeed, feedHasMore, adminFeedHasMore,
        feedLoadingMore, loadMoreFeed, eventTypes, scoreBreakdown, nationScores, nation,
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