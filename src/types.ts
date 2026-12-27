import type { RouteStep } from './board/livePieces';
// Define the Profile interface
export interface Profile {
    id: string;
    nation_id: string;
    role: string;
    // Add other profile fields here (e.g., username, avatar_url)
  }

export interface CombatExchange {
    id: number;
    aggressor_nation: string;
    victim_nation: string;
    aggressor_piece: number;
    victim_unit: number;
    victim_facility: number;
    victim_settlement: number;
    is_resolved: boolean;
    is_disputed: boolean;
    aggressor_label: string;
    /** "Tank #3" — what was hit, as it was named when the hit was recorded (it may be gone since). */
    victim_label?: string | null;
    damage: number;
}

/**
 * A missile in the air, or one that was (`missile_strikes`, migration B3 — `MILITARY_DESIGN.md`
 * §5.1). Every player may read the ones flying (rule 12: in-flight missiles are public); only the
 * server writes them. A STRIKE flies from the fixed point it was launched from at its target cell
 * as that cell turns; an INTERCEPT flies at the fixed point where it meets the strike it was fired
 * at. Draw one with `missileFlight` / `missileXZAt` (src/board/journey.ts).
 *
 * The `*_interval` columns are Postgres `numeric`, which arrives over the wire as a string.
 */
export interface MissileStrike {
    id: number;
    nation_id: string;
    /** The rider type launched: 'Cruise Missile' or 'ICBM'. */
    missile_type: string;
    kind: 'strike' | 'intercept';
    /** An intercept: the strike it was fired at. */
    target_strike_id: number | null;
    /** What launched it — a snapshot, since the host may be gone by the time anyone reads this. */
    host_kind: 'unit' | 'facility' | string | null;
    host_id: number | null;
    host_type: string | null;
    /** Where it was launched from: its host's drawn spot at that moment, world XZ. */
    from_x: number;
    from_z: number;
    launched_interval: number | string;
    /** A strike: when it lands. */
    impact_interval: number | string | null;
    /** An intercept: when and where it meets its strike. */
    meet_interval: number | string | null;
    meet_x: number | null;
    meet_z: number | null;
    /** A strike's target cell; `planet_id` null = a cell of open space. */
    planet_id: string | null;
    q: number | null;
    r: number | null;
    speed: number | string;
    cost_cells: number | string;
    damage: number | null;
    splash_damage: number | null;
    splash_radius: number | null;
    status: 'flying' | 'landed' | 'intercepted' | 'spent';
    resolved_interval: number | string | null;
    created_at: string;
    /**
     * The level a strike was aimed at (R3-7, 20261216106000): it hits only the pieces on that level,
     * on its target cell and every splash cell. Open space is always the air. Absent on a row read
     * from a database without the column: the ground.
     */
    level?: 'ground' | 'air';
}

/**
 * One piece a hit landed on, as `board_hits.pieces` records it (`MILITARY_DESIGN.md` §8.1 R2-9):
 * enough to tint it red while it stands, or — `destroyed` — to draw a red ghost of it where it stood
 * for a few seconds after its row is gone.
 */
export interface BoardHitPiece {
    kind: 'unit' | 'facility' | 'settlement';
    id: number;
    /** Its type key (`unit_type` / `facility_type` / `settlement_type`) — the art-manifest key. */
    piece_type: string | null;
    nation: string | null;
    layer: number | null;
    /** The way it pointed, in degrees (planet-local): a structure's quarter turn, a unit's heading. */
    facing: number | null;
    destroyed: boolean;
    /** The level it was hit at (R3-6): on the ground, or in the air above the cell. */
    level?: 'ground' | 'air';
}

/**
 * A cell that was hit — by an attack, a missile, or an ICBM's blast on a touching cell (`board_hits`,
 * R2-9). Every player may read them (rule 12); only the server writes them, and it prunes them after
 * ten minutes. The board flashes each new one red for a few seconds (`src/board/hitFlash.ts`).
 * `planet_id` null = a cell of open space. `pieces` is empty for a cell that held nothing.
 */
export interface BoardHit {
    id: number;
    created_at: string;
    planet_id: string | null;
    q: number;
    r: number;
    cause: 'attack' | 'missile' | 'blast';
    pieces: BoardHitPiece[];
    /**
     * The level hit (R3-6, R3-7): the ground, or the air above the cell — the flash is drawn at sky
     * height for the air. Open space is always the air. Absent: the ground.
     */
    level?: 'ground' | 'air';
}

export interface Notification {
    id: number;
    created_at: EpochTimeStamp;
    body: string;
    header: string;
    receiving_nation: string;
    is_admin: boolean;
    /** Dismissed — removed from the player's list. Nothing is hard-deleted. */
    is_resolved: boolean;
    /** Seen by the player. Stays in the list, styled as read, and stops counting as unread. */
    is_read: boolean;
}

/**
 * Planet-local board position, shared by every placeable piece.
 *
 * All four are nullable because a piece can exist in the economy without yet being
 * placed on the board — that is the normal state for everything created before the
 * board-positions migration (2026-08-08). `q`/`r` are axial hex coordinates within
 * the planet's own frame; `layer` is the discrete elevation tier. See
 * `src/lib/boardPosition.ts` for the frame model.
 */
export interface BoardPositionFields {
    planet_id: string | null;
    q: number | null;
    r: number | null;
    layer: number | null;
}

export interface Unit extends BoardPositionFields {
    global_id: number;
    unit_type: string;
    type_id: number;
    max_health: number;
    health: number;
    nation_id: string;
    is_active: boolean;
    damage: number;
    speed: number;
    num_attacks: number;
    attack_range: number;
    inactive_settlement: number | null;
    /**
     * The Military Base this unit is STORED in, or null. A stored unit is off the board (no
     * position) and always dormant (`is_active` false) — see `src/lib/militaryState.ts`.
     */
    inactive_facility: number | null;
    attacks_remaining: number;
    worked_facility: number;
    /** Player-chosen display name; null means show the generated "<type> #<id>" label. */
    custom_name: string | null;
    /**
     * Hosting model: what this unit is riding in/on, if anything. `'attachment'` = a rider on a
     * host (`host_unit` OR `host_facility`); `'cargo'` = a piece carried by a carrier (`host_unit`).
     * Null for everything standing on its own. A hosted unit has no position of its own.
     */
    hosting: 'attachment' | 'cargo' | null;
    host_unit: number | null;
    host_facility: number | null;
    /**
     * The journey this unit is on, if any. Null when it is PARKED: `advance_journeys` clears it on
     * arrival at the last cell. A paused journey keeps its route (with the two clock columns null),
     * so a paused unit is not parked. Optional: older rows and test fixtures may lack it.
     */
    route?: RouteStep[] | null;
    /** Interval-counter stretch the journey runs over (`game_time()`); numeric arrives as a string. */
    departed_interval?: number | string | null;
    arrives_interval?: number | string | null;
    /**
     * How many members this row is (founder, 2026-12-16 — R2-7): 1 for a single unit, 2..4 for a
     * group of Troops or Space Fighters. Health is pooled (size × the type's `max_health`) and one
     * attack deals size × the type's damage. Optional: rows read before the column existed lack it,
     * so read it through `groupSizeOf` (src/lib/unitGroups.ts), which counts those as 1.
     */
    group_size?: number | null;
    /**
     * The `game_state.interval` in which this group last split, or null (never) — a group splits at
     * most once per interval, and the members split off carry the same mark (founder, 2026-12-16 —
     * R3-1). Read through `splitThisInterval` (src/lib/unitGroups.ts). Optional: older rows lack it.
     */
    last_split_interval?: number | null;
}

export interface UnitType {
    unit_type: string;
    max_health: number;
    oc_interval: number;
    damage: number;
    speed: number;
    num_attacks: number;
    attack_range: number;
    TreasuryCost: number;
    SteelCost: number;
    AluminumCost: number;
    CopperCost: number;
    PlatinumCost: number;
    TitaniumCost: number;
    GoldCost: number;
    DiamondCost: number;
    UraniumCost: number;
    build_time: number;
    factory_lvl: number;
    is_shipment_enabled: boolean;
    /** Movement domain this type travels in (land / sea / air). DB-owned — see unit_types. */
    domain: string | null;
    /** False for types confined to their planet; true for cross-planet-capable craft. */
    can_leave_planet: boolean | null;
    /** `Army`, `Navy`, `Trade`, `Labor`, `Projectile`… — `Trade`/`Labor` are the non-military ones. */
    class: string | null;
    /** Most pieces one carrier holds as cargo (Plane 1); null = no limit. Carriers only. */
    cargo_capacity: number | null;
    /**
     * False = tabled for this game (none right now; the Nuclear Warhead was until 2026-12-25): hidden from the store and refused by
     * the server. Declared `| null` rather than optional because the index signature below does
     * not admit `undefined` — a row read before the column existed still arrives without it at
     * RUNTIME, so read it as `!== false`.
     */
    is_available: boolean | null;
    /** False = in the game but not for sale (the Worker). */
    is_purchasable: boolean | null;
    /**
     * Workers one factory order uses up — any not working at a facility (Troops 1); 0 = none.
     * `| null` rather than optional, like `is_available`: the index signature admits no undefined.
     */
    worker_cost: number | null;
    /** Pieces one factory order delivers (Troops 2); 1 when null. */
    units_per_order: number | null;
    /** Damage dealt to every piece in the cells touching the target (ICBM 25); 0 = none. */
    splash_damage: number | null;
    /** How many rings of cells around the target the splash reaches (ICBM 1); 0 = none. */
    splash_radius: number | null;
    [key: string]: string | number | boolean | null;
}

/**
 * One row of `hosting_compat` — which rider type a host type may carry, how, and how many.
 *
 * Reference data (written only by migrations), read once per session. A unit type is a RIDER
 * type when it is the `rider_type` of an `'attachment'` row (`isRiderType`).
 */
export interface HostingCompat {
    rider_type: string;
    host_type: string;
    relationship: 'attachment' | 'cargo';
    /** Most riders of this type one host carries at once (from the art). */
    max_count: number;
    /** Riders sharing a group cannot share a host (`'missile'`: Cruise Missiles OR an ICBM). */
    exclusive_group: string | null;
}
  
export interface Facility extends BoardPositionFields {
    global_id: number;
    facility_type: string;
    /**
     * Quarter-turn the model is drawn at, in degrees (0/90/180/270), planet-local. Optional so
     * rows read before 20261211100000_structure_facing.sql was applied still type-check; read it
     * through `facingOf()` rather than directly, which folds anything unexpected back to 0.
     */
    facing?: number;
    /** Player-chosen display name; null means show the generated "<type> #<id>" label. */
    custom_name: string | null;
    is_active: boolean;
    owner_nation: string;
    output_amount_interval: number;
    output_type: string;
    needs_workers: string;
    workers_assigned: string;
    mine_level: string;
    input_type: string;
    tier: string;
    type_id: number;
    Energy: number;
    Gas: number;
    Coal: number;
    Fuel: number;
    Water: number;
    Food: number;
    Oxygen: number;
    Steel: number;
    Aluminum: number;
    Copper: number;
    Platinum: number;
    Titanium: number;
    Gold: number;
    Diamond: number;
    Uranium: number;
    Oil: number; 
    Methane: number; 
    NaturalGas: number; 
    CopperOre: number;
    GoldOre: number;
    IronOre: number;
    AluminumOre: number;
    TitaniumOre: number;
    PlatinumOre: number;
    UraniumOre: number;
    health: number;
    /**
     * Attacks left this interval — a Launcher or Military Base launching its attached missiles
     * spends one (D17). Refilled each interval from `facility_types.num_attacks` (migration B3);
     * null before the first refill.
     */
    attacks_remaining?: number | null;
    [key: string]: any;
}


export interface FacilityType {
    facility_type: string;
    mfg_level: number;
    output_amount_interval: number;
    output_type: string;
    needs_workers: boolean;
    mine_level: string;
    input_type: string;
    oc_interval: number;
    TreasuryCost: number;
    SteelCost: number;
    AluminumCost: number;
    CopperCost: number;
    PlatinumCost: number;
    TitaniumCost: number;
    GoldCost: number;
    DiamondCost: number;
    UraniumCost: number;
    build_time: number;
    factory_lvl: number;
    proprietary_nation: string;
    is_purchasable: boolean;
    is_variable_output: boolean;
    /** False = tabled for this game (`src/lib/tabledTypes.ts`). */
    is_available?: boolean;
    /**
     * False = this building stores no resources at all — the Launcher, which carries only what is
     * attached to it (founder, 2026-12-17). The server refuses any resource in one.
     */
    holds_resources?: boolean;
    /**
     * True = must stand on the SHORE: a land cell touching water (founder, 2026-12-17 — "coast
     * required does mean shoreline", so never on the waterless moon). Checked by the board before
     * placing (`canPlace`); the server does not check terrain.
     */
    requires_coast?: boolean;
    /**
     * The painted terrains it may be built on (balance sheet 0.7b, 20261227045918) — e.g. Oil Well
     * `['desert']`, Fishing Boat `['ocean']` (painted Water). Null = any land. Checked by `canPlace`.
     */
    allowed_terrains?: string[] | null;
    /** Must stand on a water cell touching land (Hydro Power Plant). Checked by `canPlace`. */
    requires_port?: boolean;
    /** Must stand on the planet's outer edge (Solar Power Plant). Checked by `canPlace`. */
    requires_edge?: boolean;
    /**
     * Health a new facility of this type starts with (Military Base 300, Launcher 30). Null = the
     * `facilities.health` column default — read it through `facilityMaxHealth()`.
     */
    max_health?: number | null;
    /** Attacks per interval for a facility that can fire (Launcher 1); null = cannot attack. */
    num_attacks?: number | null;
    [key: string]: any;
}

export interface Settlement extends BoardPositionFields {
    global_id: number;
    type_id: number;
    /**
     * Quarter-turn the model is drawn at, in degrees (0/90/180/270), planet-local. Optional so
     * rows read before 20261211100000_structure_facing.sql was applied still type-check; read it
     * through `facingOf()` rather than directly, which folds anything unexpected back to 0.
     *
     * `number | null` rather than optional: this interface's index signature is
     * `string | number | null`, which `undefined` does not satisfy. A row that predates the
     * column still arrives as undefined at RUNTIME, which `facingOf()` folds to 0.
     */
    facing: number | null;
    name: string;
    settlement_type: string;
    owner_nation: string;
    Treasury: number;
    Energy: number;
    Gas: number;
    Coal: number;
    Fuel: number;
    Water: number;
    Food: number;
    Oxygen: number;
    Steel: number;
    Aluminum: number;
    Copper: number;
    Platinum: number;
    Titanium: number;
    Gold: number;
    Diamond: number;
    Uranium: number;
    treasury_cr: number;
    energy_cr: number;
    gas_cr: number;
    coal_cr: number;
    fuel_cr: number;
    water_cr: number;
    food_cr: number;
    oxygen_cr: number;
    /** Fuel its nation's units on the board burn each cycle — capital only, else 0 (20261227043651). */
    unit_fuel_cr: number | null;
    steel_cr: number;
    aluminum_cr: number;
    copper_cr: number;
    platinum_cr: number;
    titanium_cr: number;
    gold_cr: number;
    diamond_cr: number;
    uranium_cr: number;
    health: number;
    // Widened to allow null so the nullable BoardPositionFields satisfy this signature.
    [key: string]: string | number | null;
}


export interface resourceStockpileData {
    nation_id: string;
    Treasury: number;
    Energy: number;
    Gas: number;
    Coal: number;
    Fuel: number;
    Water: number;
    Food: number;
    Steel: number;
    Aluminum: number;
    Copper: number;
    Platinum: number;
    Titanium: number;
    Gold: number;
    Diamond: number;
    Uranium: number;
}

export interface gameStateData {
    interval: number;
    cycle: number;
    next_interval_time: string;
    hiactive: boolean;
    id: number;
    queue_action: string;
    is_active: boolean;
    /** Ms left in the interval, captured at pause; null/absent while running. */
    paused_remaining_ms?: number | null;
    /**
     * Length of one interval in ms — a per-game host setting, editable mid-game.
     * Optional so the client still renders against a game_state row read before the
     * setting existed; callers should fall back to DEFAULT_INTERVAL_MS.
     */
    interval_length_ms?: number | null;
}


/**
 * A shipment JOURNEY — which unit is carrying, for whom, to where.
 *
 * What it CARRIES is no longer here: `resource`/`amount` were removed when shipments
 * became able to carry several resources at once (a settlement loading three things, or a
 * truck picking up more en route). The cargo lives in `ShipmentItem` rows keyed by
 * `shipment_id`; read them from `shipmentItems` on the game context.
 */
export interface Shipment {
    shipment_id: number,
    origin_nation: string,
    unit_id: number,
    unit_type: string,
    destination: string,
    notes: string;
    /**
     * When the shipment left its origin. Drives the pro-rated movement clock
     * (`src/lib/travel.ts`) — position at time t is interpolated from this, not from
     * whole intervals. Null on shipments created before the departed_at migration.
     */
    departed_at: string | null;
    /** Planet + hex the shipment left from. Null on shipments created before routing existed. */
    origin_planet_id?: string | null;
    origin_q?: number | null;
    origin_r?: number | null;
    /** Planet + hex it is delivering to. */
    dest_planet_id?: string | null;
    dest_q?: number | null;
    dest_r?: number | null;
    /** Nation receiving the cargo — lets the receiver see it coming, which `origin_nation` cannot. */
    destination_nation?: string | null;
    /**
     * The route the PLAYER chose, ordered. Stored rather than recomputed: it was picked from
     * alternatives (`src/lib/routeOptions.ts`) and can be changed mid-journey, so recomputing
     * would quietly replace their choice. Read with `travel.locateAtTime` against `departed_at`.
     */
    route?: RouteStep[] | null;
}


/**
 * One resource aboard a shipment — a line on its cargo manifest.
 *
 * There is at most ONE row per (shipment, resource): loading more of something already
 * aboard increases this amount rather than adding a second row. Deleted automatically with
 * its shipment (ON DELETE CASCADE).
 */
export interface ShipmentItem {
    id: number;
    shipment_id: number;
    resource: string;
    amount: number;
    created_at: string;
}


// ---------------------------------------------------------------------------
// Board geometry
// ---------------------------------------------------------------------------

/**
 * A planet (a disk on the physical board). Spatial truth only — art lives behind
 * `asset_ref`, which is a pack-manifest key, never a file path.
 */
export interface Planet {
    planet_id: string;
    /** Board slot this planet occupies in the layout (see src/lib/boardLayout.ts). */
    slot: number;
    name: string | null;
    asset_ref: string | null;
    /** Frontier bodies (e.g. the moon) allow open placement rather than territory-gated. */
    is_frontier: boolean;
    /**
     * Which way the planet turns, seen from above — host setting; one full turn per cycle.
     * Optional only because rows read before the column existed lack it (`resolveSpinDirection`).
     */
    spin_direction?: 'clockwise' | 'counterclockwise';
}


// ---------------------------------------------------------------------------
// Contract layer — every inter-nation deal (trade link, loan, gift, sale) is one
// contract made of clauses. Enforcement is soft: dues are tracked and breaches are
// flagged, but players choose whether to honour them.
// ---------------------------------------------------------------------------

/** status: proposed | active | declined | withdrawn | ended | fulfilled | expired | breached */
export interface Contract {
    id: number;
    proposer_nation: string;
    counter_nation: string;
    status: string;
    title: string | null;
    created_at: string;
    accepted_at: string | null;
    start_interval: number | null;
    end_interval: number | null;
    breached_at: string | null;
    breach_reason: string | null;
    /** Nation the creditor named as defaulter when declaring breach. NULL = never breached. */
    breached_by: string | null;
    /** Nation asking to end this contract early, if any. The contract keeps running until the other
     *  nation answers — see contract_request_end / contract_respond_end (20261213120000). */
    end_requested_by?: string | null;
    /** The terms of that request: true = outstanding dues forgiven on ending, false = still owed. */
    end_request_forgives?: boolean | null;
    end_requested_at?: string | null;
}

/**
 * One term of a contract. `family` groups the term (grant / obligation / condition)
 * and `kind` is the specific term within that family; `params` carries any shape the
 * kind needs that does not fit the typed columns.
 */
export interface ContractClause {
    id: number;
    contract_id: number;
    family: string;
    kind: string;
    from_nation: string | null;
    to_nation: string | null;
    subject_kind: string | null;
    subject_id: number | null;
    resource: string | null;
    amount: number | null;
    percent: number | null;
    schedule: string | null;
    due_interval: number | null;
    params: Record<string, unknown>;
}

/** A single scheduled payment generated from a clause. status: pending | overdue | paid */
export interface ContractDue {
    id: number;
    contract_id: number;
    clause_id: number | null;
    debtor_nation: string;
    creditor_nation: string;
    kind: string;
    resource: string | null;
    amount: number | null;
    percent: number | null;
    due_interval: number | null;
    status: string;
    paid_at: string | null;
    created_at: string;
    paid_amount: number;
}

/** A payment applied against a due — partial payments are allowed, hence many per due. */
export interface ContractFulfillment {
    id: number;
    due_id: number;
    contract_id: number;
    source_kind: string;
    source_id: number | null;
    resource: string | null;
    amount: number;
    created_at: string;
}

/**
 * A standing instruction to move a resource across an adjacency link each interval.
 * Private to the owning nation — the counterparty cannot see it.
 */
export interface AutoTransfer {
    id: number;
    nation: string;
    from_kind: string;
    from_id: number;
    to_kind: string;
    to_id: number;
    resource: string;
    amount: number;
    is_active: boolean;
    created_at: string;
}


export interface Nation {
    id: string;
    treasury: number;
    interval_income: number;
    points: number;
    is_active: boolean;
    [key: string]: string | number | boolean;
}


export interface Order {
    order_id: number;
    /** The whole build at the factory that took it, in intervals (halved per tier above the piece's). */
    build_intervals: number;
    /** Game time (`gameTime()`) it is finished at; null while its factory is switched off. */
    ready_at: number | null;
    /** Intervals still needed while its factory is switched off; null while building. */
    stalled_remaining: number | null;
    nation_id: string;
    facility_id: number;
    piece_type: string;
    /**
     * The caller's Military Base a finished military unit arrives STORED (dormant) in; null = it
     * arrives unplaced, to place on the board. Optional: rows read before the column existed.
     */
    deliver_to_base?: number | null;
    [key: number]: string | number;
}

export interface EventType {
    point_value: number;
    event_type: string;
}

export interface ScoreObject {
    total_points: number;
    id: string;
    /** Whether this nation is playing. Nations that are not are left out of every list. */
    isactive: boolean;
    /** The host's colour for this nation (#rrggbb), or null for the app's default. */
    piece_color?: string | null;
}

export interface GameFeed {
    point_value: number;
    event_type: string;
    body: string;
    nation: string;
    created_at: EpochTimeStamp;
    interval: number;
    cycle: number;
    id: number;
    points: number;
}