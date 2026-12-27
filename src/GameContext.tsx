import React, { createContext, useContext, useState, useEffect, useRef, useCallback, ReactNode } from 'react';
import { supabase } from './supabaseClient';
import { coalesce } from './lib/coalesce';
import { spreadRefetchDelay } from './lib/refetchSpread';
import { applyOrKeep } from './lib/applyFetch';
import { scoreBreakdownFrom } from './lib/scoreBreakdown';
import type { WastelandCell } from './lib/wasteland';
import { Unit, Facility, Settlement, Shipment, gameStateData, FacilityType, UnitType, Nation, Order, Profile, CombatExchange, Notification, GameFeed, EventType, ScoreObject, Planet, Contract, ContractClause, ContractDue, ContractFulfillment, AutoTransfer, ShipmentItem, HostingCompat, MissileStrike, BoardHit } from './types';
import { RealtimeChannel } from '@supabase/supabase-js';
import { boardRowsFromOwnTables, type BoardPieceRow, type WorldShipmentRow } from './board/livePieces';
import { ATTACK_RECORDS_READ } from './dashboard/attackRecords';
import { IntervalChime } from './chime/IntervalChime';

interface GameContextType {
  units: Unit[];
  facilities: Facility[];
  facilityTypes: FacilityType[];
  unitTypes: UnitType[];
  /**
   * Which rider types (missiles, ICBMs, radars) each host type may carry, and how many — the
   * `hosting_compat` table. Reference data like `unitTypes`: read once per session. Read it
   * through `src/lib/militaryState.ts` (`isRiderType`, `attachRefusal`, `canAttachLocally`).
   */
  hostingCompat: HostingCompat[];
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
   * Every missile IN THE AIR, for every nation (rule 12: in-flight missiles are public) — the
   * `missile_strikes` rows whose status is `'flying'`, strikes and intercepts alike.
   *
   * Board data: fetched only while a surface that shows it calls `useLiveBoard()`, and re-read on
   * the database's `board` broadcast with the rest of the board (scaling invariant 1). Only the
   * flying set is read — a landed or intercepted missile is history, which lives in the feed — so
   * the read stays a handful of rows however long the war goes on.
   *
   * Empty, with a console warning, when the table is unavailable; a failed read keeps what is held.
   */
  missileStrikes: MissileStrike[];
  /**
   * The cells HIT in the last half-minute, for every nation (rule 12; `board_hits`, R2-9): an
   * attack's cell, a missile's, and every cell an ICBM's blast touched — what the board flashes red.
   *
   * Board data, like `missileStrikes`: fetched only while a surface that shows it calls
   * `useLiveBoard()`, and re-read on the database's `board` broadcast. Only the last
   * {@link BOARD_HITS_WINDOW_MS} are read, newest first and capped at {@link BOARD_HITS_READ}: a
   * flash lasts a few seconds, so anything older is history that lives in the feed, and the read
   * stays a handful of rows however long the war goes on (free tier — SCALING_AUDIT.md).
   *
   * Empty, with a console warning, when the table is unavailable; a failed read keeps what is held.
   */
  boardHits: BoardHit[];
  /**
   * Every cell of nuclear wasteland, every planet's (`nuclear_wasteland`, Nuclear Warhead
   * 2026-12-25): the ground a warhead struck, unusable for the rest of the game. The board draws it
   * charred and keeps every route, placement and landing off it (src/lib/wasteland.ts).
   *
   * Board data, like `boardHits`: fetched only while a surface that shows it calls `useLiveBoard()`,
   * and re-read on the database's `board` broadcast (a new cell announces itself). Seven rows per
   * warhead ever landed, so the read stays tiny for the whole game.
   *
   * A failed read keeps what is held.
   */
  wastelandCells: WastelandCell[];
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

  // --- Demand-driven reads ------------------------------------------------
  /**
   * Declare that this surface is SHOWING the feed (or the board), and get back its unmount.
   *
   * Call these through `useLiveFeed` / `useLiveBoard` rather than directly. While nothing has
   * registered, the refetch skips those reads entirely — see `feedDemand` in the provider for the
   * egress arithmetic that made this necessary.
   */
  registerFeedDemand: () => () => void;
  registerBoardDemand: () => () => void;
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
/**
 * The signed-in nation's own newest page of feed events.
 *
 * Defined once because TWO paths read it — the full refetch and the narrow feed refetch — and a
 * second copy of this query is a second place for the `.eq('nation', …)` to be forgotten. That
 * filter changes nothing about WHAT may be read (RLS decides that); it is there so the planner can
 * see a predicate and use `game_feed_nation_created_idx` instead of a sequential scan with a
 * top-N sort. Measured on the 26k-row production feed: 382 ms unfiltered, 0.09 ms filtered.
 */
const ownFeedPage = (id: string) =>
  supabase
    .from('game_feed')
    .select('*')
    .eq('nation', id)
    .order('created_at', { ascending: false })
    .limit(GAME_FEED_PAGE);

/**
 * The host's cross-nation feed page, or nothing at all for a player.
 *
 * A player is not merely filtered out of this read, they never make it: RLS would return them an
 * empty set anyway, so issuing it would be a round trip spent to learn nothing. Resolving to an
 * empty page keeps the shape identical for both roles so the caller needs no branch.
 */
const adminFeedPage = (role: string) =>
  role === 'Admin'
    ? supabase.from('game_feed').select('*').order('created_at', { ascending: false }).limit(GAME_FEED_PAGE)
    : Promise.resolve({ data: [] as GameFeed[], error: null });

/**
 * Every missile in the air, for every nation.
 *
 * Defined once because TWO paths read it — the full refetch and the board's narrow refetch on the
 * `board` broadcast. Filtered to `'flying'` so the read is the handful of missiles up right now,
 * never the whole history of a war (the free tier's egress is the limit that binds — see
 * SCALING_AUDIT.md); the index on `status` (migration B3) keeps it cheap on the server too.
 */
const flyingStrikes = () => supabase.from('missile_strikes').select('*').eq('status', 'flying');

/** How far back the board reads hit cells: a flash lasts ~3 s, so this is ample slack for a slow read. */
const BOARD_HITS_WINDOW_MS = 30_000;
/** The most hit cells one read returns — an ICBM salvo marks 14 cells, so this is several of them. */
const BOARD_HITS_READ = 40;

/**
 * The cells hit in the last {@link BOARD_HITS_WINDOW_MS}, every nation's, newest first and capped.
 *
 * Defined once because TWO paths read it — the full refetch and the board's narrow refetch on the
 * `board` broadcast — exactly like {@link flyingStrikes}. The window is measured on this device's
 * clock, which the game clock already trusts; a few seconds of drift only widens or narrows it.
 * Only the columns the flash draws are selected.
 */
const recentHits = () =>
  supabase
    .from('board_hits')
    .select('id, created_at, planet_id, q, r, cause, pieces, level')
    .gte('created_at', new Date(Date.now() - BOARD_HITS_WINDOW_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(BOARD_HITS_READ);

/**
 * Every wasteland cell (see `wastelandCells` on the context type). Defined once because, like
 * {@link recentHits}, both the full refetch and the board's narrow refetch read it.
 */
const wastelandRead = () => supabase.from('nuclear_wasteland').select('planet_id, q, r');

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
  const [hostingCompat, setHostingCompat] = useState<HostingCompat[]>([]);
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
  const [missileStrikes, setMissileStrikes] = useState<MissileStrike[]>([]);
  const [boardHits, setBoardHits] = useState<BoardHit[]>([]);
  const [wastelandCells, setWastelandCells] = useState<WastelandCell[]>([]);

  /**
   * HOW MANY SURFACES ARE CURRENTLY SHOWING the feed, and the board.
   *
   * The feed page is 10.1 kB of an 18 kB refetch and the two board views are another 3.2 kB, so on
   * a dashboard screen roughly three quarters of every refetch was data nobody was looking at.
   * Measured at 100 players on 5-minute intervals that is 14.8 GB of egress a month against a 5 GB
   * free-tier allowance; fetching them only while something displays them brings it to 4.0 GB.
   *
   * Refs rather than state, deliberately: registering interest must not re-render the provider
   * (it would re-render all 36 consumers), and the count is read when a fetch runs rather than
   * rendered. A COUNT rather than a boolean because two surfaces can want the same data at once —
   * the admin panel and the standings feed — and the first to unmount must not cancel the second.
   */
  const feedDemand = useRef(0);
  const boardDemand = useRef(0);

  /**
   * Who we are fetching for, readable from a stable callback.
   *
   * `refresh` can close over `nationId`/`profile` because it is rebuilt every render, but the
   * register functions below must keep ONE identity for the lifetime of the provider or the
   * effect that calls them would unregister and re-register on every render.
   */
  const subjectRef = useRef<{ id: string; role: string } | null>(null);
  useEffect(() => {
    subjectRef.current = nationId ? { id: nationId, role: profile?.role ?? '' } : null;
  }, [nationId, profile?.role]);

  /**
   * The lookup tables, read ONCE per session rather than on every refetch.
   *
   * `facility_types`, `unit_types` and `event_types` are reference data: the rules of the game,
   * not its state. Nothing in the schema or the app writes them — no policy permits it
   * (`event_types` has a SELECT policy and nothing else), no migration or RPC touches them, and
   * the client only ever `select`s. They were nonetheless re-read by every single refetch.
   *
   * Measured on production: facility_types 6,006 B + unit_types 3,755 B + event_types 605 B =
   * 10,366 B, which is 39% of a refetch's entire 26.4 kB payload, re-downloaded every time the
   * clock ticked or a truck moved. Taking them out removes three of a player's twenty-four
   * requests and that 39%, for free. (`planets` is NOT in here: it looks equally static but the
   * host's `set_planet_spin_direction` RPC writes it mid-game, so it stays in `fetchData`.)
   *
   * IF ONE EVER BECOMES EDITABLE — a host tuning `event_types.point_value`, say — this is the
   * thing to revisit: it would need either a subscription that calls `fetchStatic` or a refresh
   * at the point of the edit. Being read-only is the reason this is safe, not an assumption about
   * how often they change.
   *
   * `hosting_compat` (which host carries which missile/radar, and how many) joined them for the
   * military rules (2026-12-15): thirteen rows, written only by migrations, readable by every
   * signed-in player. Same reasoning, same once-per-session read.
   */
  const fetchStatic = async () => {
    const [ft, ut, et, hc] = await Promise.all([
      supabase.from('facility_types').select('*'),
      supabase.from('unit_types').select('*'),
      supabase.from('event_types').select('*'),
      supabase.from('hosting_compat').select('*'),
    ]);
    applyOrKeep('facility_types', ft, [] as FacilityType[], setFacilityTypes);
    applyOrKeep('unit_types', ut, [] as UnitType[], setUnitTypes);
    applyOrKeep('event_types', et, [] as EventType[], setEventTypes);
    applyOrKeep('hosting_compat', hc, [] as HostingCompat[], setHostingCompat);
  };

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
    //
    // Both feed reads are skipped entirely unless something is showing the feed. `null` rather
    // than an empty page on purpose: an empty page would be APPLIED, blanking a feed the player
    // can still see on screen. `null` means "not asked for", and the apply step below leaves the
    // held rows alone. `Promise.all` passes a non-promise through untouched, so a skipped read
    // costs nothing and keeps the destructuring positions identical.
    const wantFeed = feedDemand.current > 0;
    const wantBoard = boardDemand.current > 0;
    const feedQuery = wantFeed ? ownFeedPage(id) : null;

    // The host's cross-nation view, for the admin panel only. A player must not pay for a query
    // whose rows RLS would refuse them anyway, so this is skipped entirely rather than filtered.
    const adminFeedQuery = wantFeed ? adminFeedPage(role) : null;

    // NOTE on the contract/planet queries below: they are deliberately unfiltered.
    // RLS scopes them server-side (planets are world data; contracts and their children
    // are visible only to the two party nations; auto_transfers only to their owner), so
    // adding an .eq() here would duplicate the rule in a second place and let the two
    // drift apart. See migration 20260817190000_rls_realtime_spatial_contract_tables.sql.
    const [u, f, g, set, ship, n, ord, comb, notifs, feed, adminFeedResult, breakdownResult, nationScores,
           plan, con, clauses, dues, fulfills, autos, shipItems, board, world, strikes, hits, waste] = await Promise.all([
      supabase.from('units').select('*').eq('nation_id', id),
      supabase.from('facilities').select('*').eq('owner_nation', id),
      supabase.from('game_state').select('*').maybeSingle(),
      supabase.from('settlements').select('*').eq('owner_nation', id),
      supabase.from('shipments').select('*').eq('origin_nation', id),
      supabase.from('nation').select('*').eq('id', id).maybeSingle(),
      supabase.from('factory_orders').select('*').eq('nation_id', id),
      // The attacks ON this nation, newest first and bounded. Its one reader, the "Attacks on your
      // pieces" block with its Dispute button, was removed 2026-12-17 (every hit already sends a
      // Combat Report notification), so nothing reads this now. Every hit is a record, so unbounded this read
      // grew with every interval of a war — and it re-runs on every tick (review 2026-12-15, F8).
      supabase.from('combat_exchanges').select('*').eq('victim_nation', id)
        .order('id', { ascending: false }).limit(ATTACK_RECORDS_READ),
      notificationQuery,
      feedQuery,
      adminFeedQuery,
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
      wantBoard ? supabase.from('board_pieces').select('*') : null,
      // Also unfiltered, and for the same reason — see `worldShipments` on the context type.
      wantBoard ? supabase.from('world_shipments').select('*') : null,
      // Every nation's missiles in the air — see `missileStrikes` on the context type.
      wantBoard ? flyingStrikes() : null,
      // Every nation's recently hit cells, for the red flash — see `boardHits` on the context type.
      wantBoard ? recentHits() : null,
      // Every nation's nuclear wasteland — see `wastelandCells` on the context type.
      wantBoard ? wastelandRead() : null,
    ]);

    // Shared with the feed slice — see src/lib/scoreBreakdown.ts.
    const breakdownObj = scoreBreakdownFrom(breakdownResult.data);

    // Every read goes through `applyOrKeep`, so a failed one leaves what is on screen alone
    // instead of replacing a nation with an empty one. See src/lib/applyFetch.ts for why `|| []`
    // was the wrong default. `.maybeSingle()` reads pass `null` as their fallback, because for
    // them "no row" is a real answer rather than a failure.
    applyOrKeep('units', u, [] as Unit[], setUnits);
    applyOrKeep('facilities', f, [] as Facility[], setFacilities);
    applyOrKeep('game_state', g, null as gameStateData | null, setGameState);
    applyOrKeep('settlements', set, [] as Settlement[], setSettlements);
    applyOrKeep('shipments', ship, [] as Shipment[], setShipments);
    applyOrKeep('nation', n, null as Nation | null, setNation);
    applyOrKeep('factory_orders', ord, [] as Order[], setOrders);
    applyOrKeep('combat_exchanges', comb, [] as CombatExchange[], setCombat);
    applyOrKeep('notifications', notifs, [] as Notification[], setNotifications);
    applyOrKeep('nation_scores', nationScores, [] as ScoreObject[], setNationScores);
    applyOrKeep('planets', plan, [] as Planet[], setPlanets);
    applyOrKeep('contracts', con, [] as Contract[], setContracts);
    applyOrKeep('contract_clauses', clauses, [] as ContractClause[], setContractClauses);
    applyOrKeep('contract_dues', dues, [] as ContractDue[], setContractDues);
    applyOrKeep('contract_fulfillments', fulfills, [] as ContractFulfillment[], setContractFulfillments);
    applyOrKeep('auto_transfers', autos, [] as AutoTransfer[], setAutoTransfers);
    applyOrKeep('shipment_items', shipItems, [] as ShipmentItem[], setShipmentItems);

    // The feed pages carry their own has-more flag, so they cannot go through `applyOrKeep`
    // directly — but the rule is the same: a failed read must not empty the dispute record.
    if (feed) {
      applyOrKeep('game_feed', feed, [] as GameFeed[], (rows) =>
        applyFeedPage(rows, setGameFeed, setFeedHasMore),
      );
    }
    if (adminFeedResult) {
      applyOrKeep('game_feed (admin)', adminFeedResult, [] as GameFeed[], (rows) =>
        applyFeedPage(rows, setAdminFeed, setAdminFeedHasMore),
      );
    }

    // Likewise the breakdown: a failed RPC would otherwise publish `{ grand_total: 0 }` and show
    // the player a score of zero.
    if (!breakdownResult.error) setScoreBreakdown(breakdownObj);
    else console.warn('[GameContext] score breakdown failed; keeping previous:', breakdownResult.error.message);

    // The board view is the only query here that is allowed to be absent: it arrives with its own
    // migration, and until that is applied every player still gets a working (own-nation) board
    // rather than an empty one.
    if (board && world) {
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
    }
    // `null` = not asked for (nothing is showing the board): leave what is held alone.
    if (strikes) applyOrKeep('missile_strikes', strikes, [] as MissileStrike[], setMissileStrikes);
    if (hits) applyOrKeep('board_hits', hits, [] as BoardHit[], setBoardHits);
    if (waste) applyOrKeep('nuclear_wasteland', waste, [] as WastelandCell[], setWastelandCells);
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
  const fetchBoard = useCallback(async () => {
    const [board, world, strikes, hits, waste] = await Promise.all([
      supabase.from('board_pieces').select('*'),
      supabase.from('world_shipments').select('*'),
      flyingStrikes(),
      recentHits(),
      wastelandRead(),
    ]);
    if (!board.error) setBoardPieces((board.data as BoardPieceRow[]) || []);
    if (!world.error) {
      setWorldShipments(
        ((world.data as WorldShipmentRow[]) || []).map((row) => ({ ...row, cargo: row.cargo ?? [] })),
      );
    }
    applyOrKeep('missile_strikes', strikes, [] as MissileStrike[], setMissileStrikes);
    applyOrKeep('board_hits', hits, [] as BoardHit[], setBoardHits);
    applyOrKeep('nuclear_wasteland', waste, [] as WastelandCell[], setWastelandCells);
  }, []);

  /**
   * Re-read ONLY the two feed pages — the board's opposite number, for when a surface that shows
   * the feed first appears and the held page may be an interval or more old.
   *
   * Two reads instead of fetchData's twenty-odd, because the only thing that just changed is that
   * somebody is now looking. A failed read keeps what is held rather than blanking the dispute
   * record, exactly as the full refetch does.
   *
   * Stable identity (`useCallback` with no deps) because `registerFeedDemand` depends on it and
   * must not change between renders; it touches only state setters, which React guarantees are
   * stable, and reads the nation through `subjectRef`.
   */
  const fetchFeedPages = useCallback(async () => {
    const subject = subjectRef.current;
    // Before sign-in there is nothing to fetch, and `fetchData` will bring the feed in anyway as
    // soon as there is — demand is already registered by then.
    if (!subject) return;
    const [feed, adminFeedResult] = await Promise.all([
      ownFeedPage(subject.id),
      adminFeedPage(subject.role),
    ]);
    applyOrKeep('game_feed', feed, [] as GameFeed[], (rows) =>
      applyFeedPage(rows, setGameFeed, setFeedHasMore),
    );
    applyOrKeep('game_feed (admin)', adminFeedResult, [] as GameFeed[], (rows) =>
      applyFeedPage(rows, setAdminFeed, setAdminFeedHasMore),
    );
  }, []);

  /**
   * Called by `useLiveFeed` / `useLiveBoard` when a surface that displays this data mounts; the
   * returned function is its unmount.
   *
   * Fetching on the 0 -> 1 edge only: the second surface to ask is already covered by the first,
   * and what is held is current. The held rows are never cleared on the way down, so returning to
   * a surface shows the last known state immediately and updates when the read lands — about
   * 80 ms for the board, against the 5-10 seconds its planets take to generate.
   */
  const registerFeedDemand = useCallback(() => {
    feedDemand.current += 1;
    if (feedDemand.current === 1) void fetchFeedPages();
    return () => { feedDemand.current -= 1; };
  }, [fetchFeedPages]);

  const registerBoardDemand = useCallback(() => {
    boardDemand.current += 1;
    // `subjectRef` check for the same reason `fetchFeedPages` makes one internally: the board can
    // mount before sign-in resolves, and an unauthenticated read would return an empty set that
    // then BLANKS the board until the next refetch. Demand is still registered, so the sign-in
    // refetch brings the board in.
    if (boardDemand.current === 1 && subjectRef.current) void fetchBoard();
    return () => { boardDemand.current -= 1; };
  }, [fetchBoard]);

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
    // Declared out here, not beside the subscribe, so it survives the callback being invoked
    // again on every reconnect. See the note at that callback.
    let boardHasSubscribed = false;
    let isMounted = true;
    // This browser's place in the spread (see refetchSpread.ts): one fixed delay for the session,
    // so 25 players' refreshes after a tick reach the server over a few seconds, not all at once.
    const liveRefetchMs = spreadRefetchDelay(REFETCH_WINDOW_MS);
    // One board refetch per burst of broadcasts (an interval advance sends several).
    const boardRefetch = coalesce(() => void fetchBoard(), liveRefetchMs);
    // ...and one FULL refetch per burst too. Created here rather than inside `init` so the
    // cleanup below can always cancel it, even if the component unmounts mid-sign-in.
    // `fetchData` needs the nation and role, which only exist once `init` has the profile, so
    // the effect holds them and the coalesced callback reads them when the timer fires.
    let subject: { id: string; role: string } | null = null;

    const fullRefetch = coalesce(() => {
      if (subject) void fetchData(subject.id, subject.role);
    }, liveRefetchMs);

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
      // The lookup tables load alongside the first refetch, not inside it — see `fetchStatic`.
      await Promise.all([fetchStatic(), fetchData(id, role)]);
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
          // A player reads only the attacks on its own pieces (see the read above), so it is woken
          // only by those. The host keeps the unfiltered subscription (see the war-log note below).
          .on('postgres_changes', {
            event: '*', schema: 'public', table: 'combat_exchanges',
            ...(role === 'Admin' ? {} : { filter: `victim_nation=eq.${id}` }),
          }, () => fullRefetch.call())
          // A player is only shown its own notifications (see notificationQuery), so it is only woken
          // by those — unfiltered, the server checked every nation's notification against every
          // player's access rules. The host keeps the unfiltered one (it reads them all).
          .on('postgres_changes', {
            event: '*', schema: 'public', table: 'notifications',
            ...(role === 'Admin' ? {} : { filter: `receiving_nation=eq.${id}` }),
          }, () => fullRefetch.call())
          // NOT subscribed: `game_feed`. Measured on production: an ordinary interval writes 2
          // feed rows in total, but a CYCLE boundary writes 1,078 at once — 41 per client on
          // average and 163 for the busiest nation, all inside one second. Every one of those
          // messages was redundant: `interval_update` writes the feed rows and bumps
          // `game_state` in the SAME transaction, and the `game_state` subscription above is
          // unfiltered, so every client already refetches on the tick and picks the new rows up.
          // At 100 players that burst alone is ~4,000 realtime messages/second against the free
          // tier's limit of 100/s. Dropping it costs no freshness at all: interval-driven events
          // arrive with the tick, and a player's own actions already call `refresh()`.
          // NOT subscribed: `event_types`. It is read once by `fetchStatic` and nothing can write
          // it — it is the only table here whose policy is a bare `true`, so unlike every other
          // subscription this one really would have woken every client in the game, for an event
          // that cannot happen. Restore it only alongside a writer.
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
          });

        // ── The host's war log — the one `game_feed` subscription that remains ──────────────
        // The host needs to know an attack happened as it happens, to arbitrate it. The rest of
        // the feed does not need pushing (see the note above), and an UNFILTERED admin
        // subscription would be worse than what was removed: admin RLS on `game_feed` is
        // `nation = my_nation() OR role = 'Admin'`, so the host would receive EVERY nation's
        // rows — all 1,078 of a cycle boundary — on one socket.
        //
        // So: admins only, and only the three destruction events. Those have fired 0 times in
        // 27,119 feed rows, because they fire on combat rather than on the clock; the burst is
        // entirely `industrial_index`/`population_index`/`in_debt`. Cost scales with the number
        // of hosts, not players. INSERT only — feed rows are never updated or deleted, and a
        // DELETE would not be delivered under replica identity DEFAULT anyway.
        //
        // This is a backstop, not the primary signal: `combat_exchanges` is subscribed
        // unfiltered above and its RLS admits the admin to every exchange, so the host already
        // learns of an attack when it is launched and when it is answered.
        if (role === 'Admin') {
          channel.on('postgres_changes', {
            event: 'INSERT',
            schema: 'public',
            table: 'game_feed',
            filter: 'event_type=in.(unit_lost,facility_lost,settlement_lost)',
          }, () => fullRefetch.call());
        }
          
          // `postgres_changes` has NO replay. A socket that drops and comes back delivers only
          // what happens AFTER it reconnects — everything missed in between is gone for good, and
          // the client sits on stale data until some unrelated row happens to change. A laptop lid
          // closed over one interval is enough. So the SECOND and every later SUBSCRIBED is
          // treated as "catch up": the first is just the initial connect, which `init` has already
          // fetched for. Both refetches are the coalesced ones, so a flapping connection asks once
          // rather than once per flap.
          let hasSubscribed = false;
          channel.subscribe((status, err) => {
            if (status === 'SUBSCRIBED') {
              if (hasSubscribed) {
                console.log('%c⚡ Supabase Realtime: reconnected — resyncing.', 'color: #00ff00;');
                fullRefetch.call();
                boardRefetch.call();
              }
              hasSubscribed = true;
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
              // Same gap as the postgres_changes channel above, and worse here: a broadcast is
              // fire-and-forget, so every "board_changed" sent while this was down is simply lost
              // and the 3D board would keep drawing pieces where they used to be.
              if (status === 'SUBSCRIBED') {
                if (boardHasSubscribed) boardRefetch.call();
                boardHasSubscribed = true;
              }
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
        units, facilities, facilityTypes, unitTypes, hostingCompat, settlements, shipments, 
        orders, combat, notifications, gameFeed, adminFeed, feedHasMore, adminFeedHasMore,
        feedLoadingMore, loadMoreFeed, eventTypes, scoreBreakdown, nationScores, nation,
        nationId, profile, gameState, loading, refresh, boardPieces, worldShipments, missileStrikes, boardHits,
        wastelandCells, planets, contracts, contractClauses, contractDues, contractFulfillments, autoTransfers,
        shipmentItems, registerFeedDemand, registerBoardDemand
    }}>
      {children}
      {/* The end-of-interval chime (founder, 2026-12-27): here, so it runs on every page with the game open. */}
      <IntervalChime />
    </GameContext.Provider>
  );
};

/**
 * Declare that this component is displaying the feed, for as long as it is mounted.
 *
 * Call it in any surface that renders `gameFeed` or `adminFeed`. Without it the feed is simply
 * not fetched, and whatever was last held is what you get.
 */
export const useLiveFeed = () => {
  const { registerFeedDemand } = useGameData();
  useEffect(() => registerFeedDemand(), [registerFeedDemand]);
};

/** The same, for a surface displaying `boardPieces` / `worldShipments` / `missileStrikes` / `boardHits` / `wastelandCells`. */
export const useLiveBoard = () => {
  const { registerBoardDemand } = useGameData();
  useEffect(() => registerBoardDemand(), [registerBoardDemand]);
};

export const useGameData = () => {
  const context = useContext(GameContext);
  if (!context) throw new Error("useGameData must be used within GameProvider");
  return context;
};