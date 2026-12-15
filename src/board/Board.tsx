import { useCallback, useRef, useState, useEffect, useMemo } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls, Line, Stars, AdaptiveDpr } from '@react-three/drei';
import { Group, Plane, Vector3 } from 'three';
import { GameProvider, useGameData, useLiveBoard } from '../GameContext';
import { supabase } from '../supabaseClient';
import { intervalProgress, resolveIntervalMs } from '../lib/interval';
import { gameTime, isPaused, PAUSED_NOTICE } from '../lib/gameClock';
import { useIntervalCountdown } from '../hooks/useIntervalCountdown';
import {
  DEFAULT_SPIN_DIRECTION,
  planetAngleAt,
  planetRotationAngle,
  resolveSpinDirection,
  facingRotationY,
  nextFacing,
  toThreeRotationY,
  type SpinClock,
  type SpinDirection,
} from '../lib/rotation';
import { PLANET_TILES, type PlanetTile } from '../lib/boardLayout';
import { routeLinePoints } from './routeLine';
import { loadBoardSettings, saveBoardSettings, type BoardSettings } from './boardSettings';
import { clearCameraPose, loadCameraPose, saveCameraPose, type CameraPose } from './cameraPose';
import { boardPose, planetPose } from './cameraFraming';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { SettingsMenu } from './SettingsMenu';
import { BiomePlanet } from './BiomePlanet';
import { ArtPlanet } from './ArtPlanet';
import { FittedModel } from './FittedModel';
import { PiecePreview } from './PiecePreview';
import {
  beginPlacement,
  movePlacement,
  pendingLivePiece,
  shouldDropPending,
  type PendingPlacement,
} from './pendingPlacement';
import { adminVerbsFor, nextFacingOf, ADMIN_LABEL, type AdminVerb } from './adminActions';
import { AIR_CRUISE_ALTITUDE, FLIGHT_ALTITUDE, PIECE_WORLD_SCALE } from './pieceScale';
import { BAKED_SLOTS, useBakedPlanets } from './bakedPlanets';
import {
  stressRows,
  stressCountFromUrl,
  stressHeavyFromUrl,
  STRESS_MIX,
  STRESS_MIX_HEAVY,
} from './stressRows';
import { planetCenter, planetLocalToWorld, DEFAULT_GEOMETRY, type BoardGeometry } from '../lib/boardGeometry';
import { PLANET_WORLD_RADIUS, DEFAULT_HEX_CELL_SIZE, planetParams, planetLayout } from '../lib/planetPresets';
import { generatePlanet, type GeneratedPlanet } from '../lib/generatePlanet';
import { axialToWorld, worldToAxial, type Axial } from '../lib/hex';
import { pathCumulativeCosts } from '../lib/pathfinding';
import { locateOnPath } from '../lib/travel';
import { buildTravelGrid } from '../lib/travelGrid';
import { flightCost, stepPosition, type RoutePlanet } from '../lib/crossFrame';
import { isFlying, type Domain } from '../lib/terrain';
import { DEFAULT_TUNING } from '../lib/tuning';
import type { PlanetMap } from '../lib/mapData';
import { usePackManifest } from './AssetModel';
import { assetRefForKey, resourceColorForKey, type PackManifest } from '../lib/assetResolver';
import {
  boardPieces,
  piecesBySlot,
  pieceColor,
  type BoardPieceRow,
  type LivePiece,
  PIECE_CATEGORY,
  facingOf,
} from './livePieces';
import { PlacementBar, type BoardMode } from './PlacementBar';
import { CellPaintPanel } from './CellPaintPanel';
import { CellLabelOverlay } from './CellLabelOverlay';
import { useCellPainting, type SlotInfo } from './useCellPainting';
import { withLabels, labelKey, type LabelSet } from '../lib/cellLabels';
import LinkLineLayer, { LinkHintOverlay } from './LinkLineLayer';
import { canLink, type LinkPiece } from '../lib/linking';
import { linkPreview, type StoredLink } from './linkLines';
import {
  togglePick,
  pickIsLinkable,
  pickLabel,
  pickMembers,
  linkSetSucceeded,
  linkDissolveSucceeded,
  type Pick,
} from './linkPicker';
import { useLinks } from './useLinks';
import { chosenColorsFrom } from '../lib/nationPalette';
import type { PaintLayer } from '../lib/cellPaint';
import { ShipmentPanel, cargoLineReady, type CargoLine } from './ShipmentPanel';
import { deliveryChoiceForLines } from '../lib/contractDelivery';
import { STORED_RESOURCES, storedResources } from '../lib/inventory';
import {
  transferableStock,
  resourceColumnsOf,
  transferRefusal,
  linkTransferSucceeded,
} from '../lib/linkTransfer';
import { LinkTransferPanel } from './LinkTransferPanel';
import { PieceInspector, type InspectorAction } from './PieceInspector';
import { toggleFacility } from '../dashboard/economyDashboard/facilityToggle';
import { pieceReport } from './pieceReport';
import {
  adjacentCarriers,
  adjacentStructure,
  parseShipmentId,
  routeOffer,
  routeShipmentArgs,
  ownTypeId,
  cargoOf,
  deliveryCalls,
  deliveryTargets,
  type RouteCell,
  type RouteChoice,
  type RouteOffer,
  type RouteOfferInput,
} from './shipmentRouting';
import {
  crossJourneyOf,
  flightStepReached,
  cruiseLift,
  startsAirborne,
  liftEnds,
  drawnCell,
  drawnIndex,
  flightPath,
  flightPosition,
  heldRoute,
  journeyOf,
  journeyPlacement,
  leavesPlanet,
  SWEEP_GRACE_INTERVALS,
  type CrossJourney,
  type FlightStep,
  type LiftEnds,
  type Journey,
  type PointAt,
} from './journey';
import type { RouteStep } from './livePieces';
import {
  placementIntent,
  statusFromRpc,
  unplacedPieces,
  type PlacementStatus,
  planetForSlot,
  layerAt,
} from './placementModel';


const CELL = DEFAULT_HEX_CELL_SIZE;
/** Stable empty array so tiles without a preview do not re-render on every frame. */
const EMPTY_ROUTES: readonly { cells: Axial[] }[] = [];

/**
 * How far above the sampled ground a moving cargo rides, in world units.
 *
 * Not decoration. A piece's height comes from the FIELD, which is a 192² raster smoothed onto hex
 * cells — while the art it stands on is the real mesh, whose surface varies inside a single cell by
 * more than a small model is tall. The truck is ~0.2 units tall against a 3-unit cell, so sitting
 * it exactly on the sampled height buries it wherever the mesh runs above that sample. A tall piece
 * (a factory is ~2 units) never notices; the truck disappears. This is the clearance that keeps a
 * short model on top of terrain the data only approximates.
 *
 * Kept SMALL on purpose. Raycasting the shipped art against the field it was baked from puts the
 * disagreement at most 0.02 units along a route, so anything larger is not clearance, it is a
 * hovercraft — and on a model 0.2 units tall that reads immediately.
 */
const CARGO_CLEARANCE = CELL * 0.02;


/** Planet-local world position (x, ground-y, z) of a hex cell — child of the spin group. */
function cellPos(planet: GeneratedPlanet, q: number, r: number): [number, number, number] {
  const w = axialToWorld({ q, r }, planetLayout(CELL));
  return [w.x, planet.field.get(q, r), w.z];
}

// ── Live layer (real database rows) ──────────────────────────────────────────

/**
 * Which manifest category a piece kind's DB type key is listed under.
 *
 * The three live tables each key their type differently (`unit_type` /
 * `facility_type` / `settlement_type`) but the manifest mirrors that split
 * one-for-one, so the kind alone says where to look the art up.
 */
// Moved to ./livePieces so the placement preview can resolve art without importing Board
// (Board imports PlacementBar, so the other direction would be a cycle).

/**
 * One REAL piece from the database, drawn as the pack's art at its planet-local hex cell.
 *
 * The position comes straight from the row's `(planet_id, q, r)`; this marker never writes it —
 * placement goes through `place_piece()`. It lives inside the tile's rotating group, so it spins
 * with the surface it stands on and its `(q, r)` stays valid as the planet turns.
 *
 * The art is found by the row's own DB type key through the manifest, so a new piece needs no code
 * here: drop the `.glb` in the pack, name it in `manifest.json` under the DB primary key, and every
 * row of that type starts drawing it.
 *
 * **A type with no art draws NOTHING** (founder's call, twice over). There used to be a coloured
 * primitive per kind — box / cylinder / cone — as a fallback; it read as clutter on a board that
 * now carries real art, and stand-in geometry next to authored geometry is worse than absence.
 * The consequence is that a placed row with no art is genuinely invisible, and — since the founder
 * removed the live-piece readout that used to count them — NOTHING on the board now says so. Worth
 * remembering when a piece "isn't showing up": check the pack before the placement.
 */
function LivePieceMarker({
  piece,
  pos,
  manifest,
  onPick,
}: {
  piece: LivePiece;
  pos: [number, number, number];
  manifest: PackManifest | null;
  /**
   * Picked by a click on the MODEL — which is the only honest way to click a piece.
   *
   * The tile works out a click's cell from where the ray met the ground, and a piece's model is
   * neither flat nor cell-sized: a Tier IV factory is about 3 world units across and as tall, on a
   * 2.25-unit cell pitch, so at the board's slanted view a click on its roof meets the ground a
   * cell or more BEYOND it. Clicking the factory then missed the factory — the founder's "it says
   * open ground even though it is being sent to a factory" (2026-11-29). A piece knows the cell it
   * stands on, so it reports that instead of letting the ray guess. Small pieces never showed the
   * fault; the biggest buildings showed it almost every time.
   */
  /** Called with the click count, so a double-click can mean something else. */
  onPick?: (clicks: number) => void;
}) {
  const artRef = manifest
    ? assetRefForKey(manifest, PIECE_CATEGORY[piece.kind], piece.typeKey ?? '')
    : null;
  if (!artRef) return null;

  const color = piece.color ?? pieceColor(piece.nationId);
  // Mines share one file per shape; the TYPE says which resource colour its marker takes.
  const resourceColor = manifest
    ? resourceColorForKey(manifest, PIECE_CATEGORY[piece.kind], piece.typeKey ?? '')
    : null;

  return (
    <group
      position={pos}
      name={`live-${piece.key}`}
      userData={{ live: piece }}
      onClick={
        onPick &&
        ((e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation(); // the tile must not also answer with the cell under the roof
          onPick(e.nativeEvent.detail || 1);
        })
      }
    >
      {/* Ownership rides on the ART ITSELF — the regions the artist paints `#CCCCCC`, swapped to the
          nation's colour by `teamColor`. There used to be a coloured RING at the piece's foot as
          well, added when most of the pack shipped no marked region and a piece would otherwise have
          had no owner at all. Every one of the 45 pieces with art now carries the marker, so the
          ring was saying a second time what the model already says, and the founder dropped it
          (2026-12-14) to leave the board clear for link lines. Never a `tint`: that flattens every
          material to one colour and hides the art this exists to show. */}
      {/* Facing is applied on a wrapper rather than passed into `FittedModel`, which drives its
          own groups' rotation imperatively from the fit loop (the upright correction). A parent
          yaw composes with that instead of racing it. */}
      <group rotation={[0, facingRotationY(piece.facing), 0]}>
        <FittedModel
          assetRef={artRef}
          manifest={manifest}
          scale={PIECE_WORLD_SCALE}
          teamColor={color}
          resourceColor={resourceColor}
        />
      </group>
    </group>
  );
}

/**
 * The routes on offer, drawn ON the planet as CONTINUOUS lines that follow the ground.
 *
 * The first attempt scattered a disc on every cell, which read as a dotted trail of markers rather
 * than a road — you could see which cells were involved but not where the route WENT. A line is
 * what a route looks like: it has direction, it bends around obstacles visibly, and a detour is
 * legible at a glance, which is the whole reason for offering several.
 *
 * Each segment is sampled at several points and each point sits on the sampled ground, so the line
 * climbs a ridge instead of cutting through it. The chosen route is thick and white; the
 * alternatives are thin, cooler and half-transparent so they read as "the other ways" rather than
 * competing for attention. `depthTest` is off on the selection so it stays readable where it dips
 * behind terrain — a route you cannot see is not an option you can choose.
 */
const ROUTE_SAMPLES_PER_SEGMENT = 6;


function RoutePreview({
  planet,
  routes,
  selected,
  cruise,
  ends,
}: {
  planet: GeneratedPlanet;
  routes: readonly { cells: Axial[] }[];
  selected: number | null;
  /** Peak arc height for a FLYER's route, or 0 for anything that travels on the ground. */
  cruise: number;
  /** Which ends of it touch the ground — a route held in mid-air starts at its cruise. */
  ends?: LiftEnds;
}) {
  const lines = useMemo(
    () =>
      routes.map((route, i) => ({
        on: i === selected,
        points: routeLinePoints(
          route.cells,
          (q, r) => cellPos(planet, q, r),
          (x, z) => planet.sampleElevation(x, z),
          { lift: i === selected ? 0.16 : 0.1, cruise, ends, samplesPerSegment: ROUTE_SAMPLES_PER_SEGMENT },
        ),
      })),
    [planet, routes, selected, cruise, ends],
  );

  return (
    <>
      {lines.map((line, i) =>
        line.points.length < 2 ? null : (
          <Line
            key={i}
            points={line.points}
            color={line.on ? '#ffffff' : '#6f9dc8'}
            lineWidth={line.on ? 3.2 : 1.4}
            transparent
            opacity={line.on ? 0.95 : 0.4}
            depthTest={!line.on}
            dashed={!line.on}
            dashSize={0.5}
            gapSize={0.35}
          />
        ),
      )}
    </>
  );
}

/**
 * A unit on its way — drawn DRIVING its route, not parked at the start and teleported on arrival.
 *
 * The journey comes from `board_pieces` (route, departed_at, arrives_at — carriers only), so every
 * nation sees the same truck on the same road. Where it is at any moment is `journeyPlacement`'s
 * call: the fraction of the trip elapsed, spent along the route by terrain cost — the same
 * `pathCumulativeCosts` the router priced the trip with — so a truck crawls up a ridge, hurries
 * across a plain, and reaches the end exactly when the server commits it.
 *
 * It is the unit's OWN marker that moves. There used to be a separate
 * tinted truck drawn from the shipment while the real carrier stayed parked at the warehouse; the
 * server now routes the carrier with its cargo, so the one piece on the board is the one that travels.
 */
function MovingPiece({
  piece,
  journey,
  planet,
  map,
  manifest,
  domain,
  onPick,
  gameNow,
}: {
  piece: LivePiece;
  journey: Journey;
  planet: GeneratedPlanet;
  map: PlanetMap;
  manifest: PackManifest | null;
  /** The unit's movement domain — the same one its route was priced in, so time keeps step. */
  domain: Domain;
  /** Picked by a click on the model: it reports the cell it is DRAWN on, part-way down its road. */
  onPick?: (cell: Axial, clicks: number) => void;
  /** The time the GAME is at — frozen while paused, so a truck stops dead on its road. */
  gameNow: () => number;
}) {
  const ref = useRef<Group>(null);
  const pts = useMemo(() => journey.cells.map((c) => cellPos(planet, c.q, c.r)), [planet, journey.cells]);
  const cumulative = useMemo(
    () => pathCumulativeCosts(map, journey.cells, domain, DEFAULT_TUNING),
    [map, journey.cells, domain],
  );

  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    const place = journeyPlacement(journey, { q: piece.q, r: piece.r }, gameNow());
    if (!place.moving || !cumulative || pts.length < 2) {
      const cell = place.moving ? journey.cells[0] : place.cell;
      const p = cellPos(planet, cell.q, cell.r);
      g.position.set(p[0], p[1], p[2]);
      return;
    }
    const at = locateOnPath(cumulative, cumulative[cumulative.length - 1] * place.progress);
    const a = pts[Math.min(at.index, pts.length - 1)];
    const b = pts[Math.min(at.index + 1, pts.length - 1)];
    const x = a[0] + (b[0] - a[0]) * at.fraction;
    const z = a[2] + (b[2] - a[2]) * at.fraction;
    // On the sampled ground, not a chord between cell heights — see CARGO_CLEARANCE. A FLYER rides
    // above it: it climbs away at the start, cruises, and comes back down at the end, so a trip
    // across its own planet reads as a flight and not a very fast drive (founder, 2026-11-29).
    // Measured from the ground it is over, so the cruise clears the terrain it crosses.
    // A flight RESUMED after a pause sets off already in the air, so it must not climb away from
    // the ground again — it was never on it (founder, 2026-11-30).
    const lift = isFlying(domain)
      ? cruiseLift(place.progress, AIR_CRUISE_ALTITUDE, undefined, {
          climb: !journey.fromAir,
          descend: !journey.toAir,
        })
      : 0;
    g.position.set(x, planet.sampleElevation(x, z) + CARGO_CLEARANCE + lift, z);
    if (b !== a) g.rotation.y = Math.atan2(b[0] - a[0], b[2] - a[2]);
  });

  return (
    <group ref={ref}>
      <LivePieceMarker
        piece={piece}
        pos={[0, 0, 0]}
        manifest={manifest}
        onPick={onPick && ((clicks: number) => onPick(drawnCell(journey, { q: piece.q, r: piece.r }, gameNow(), cumulative), clicks))}
      />
    </group>
  );
}

/**
 * How close and how far the camera may get — shared with `CameraRig`, so a computed opening view is
 * always a view the viewer could also have reached by hand.
 */
const MIN_ORBIT_DISTANCE = 3.5;
const MAX_ORBIT_DISTANCE = 360;

/** The height of open space: where a craft between the planets flies from and parks. */
const SPACE_ALTITUDE = 0.5;
/** That height as a plane — what a click on open space is measured against. */
const SPACE_PLANE = new Plane(new Vector3(0, 1, 0), -SPACE_ALTITUDE);

/** How far above its cell a hovering piece is drawn — a paused flight waits in the air. */
const hovering = (p: [number, number, number], h = 0): [number, number, number] =>
  h ? [p[0], p[1] + h, p[2]] : p;

/**
 * A unit FLYING between planets — drawn in world space, not on any one spinning tile.
 *
 * It flies DIRECT: a straight line from the spot it took off at to the cell it is going to, read
 * live, so it tracks that cell round as its planet turns and touches down exactly on it
 * (`flightPosition`). It climbs away at the start and comes down at the end — unless it set off
 * already in the air, carrying on from a pause. Arrived, it waits on its last cell until the arrival
 * sweep takes over; if the sweep stopped it short, it is drawn where it was put.
 */
function FlightPiece({
  piece,
  flight,
  pointAt,
  manifest,
  onPick,
  gameNow,
}: {
  piece: LivePiece;
  flight: CrossJourney;
  pointAt: PointAt;
  manifest: PackManifest | null;
  /** Picked by a click on the model. A craft in flight is on no cell, so it names itself. */
  onPick?: () => void;
  /** The time the GAME is at — frozen while paused, so a flight hangs still between planets. */
  gameNow: () => number;
}) {
  const ref = useRef<Group>(null);
  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    const now = gameNow();
    const at = flightPosition(flight, now, pointAt, FLIGHT_ALTITUDE);
    // Stopped short by the arrival sweep: drawn where it was put, not where it was going.
    const stuck = at.arrived && now - flight.arrivesInterval > SWEEP_GRACE_INTERVALS;
    const p = stuck ? pointAt({ p: piece.planetId, q: piece.q, r: piece.r }, now) : at.position;
    g.position.set(p[0], p[1], p[2]);
    if (at.heading !== null) g.rotation.y = at.heading;
  });
  return (
    <group ref={ref}>
      <LivePieceMarker piece={piece} pos={[0, 0, 0]} manifest={manifest} onPick={onPick} />
    </group>
  );
}

/**
 * A flight drawn as the track it will ACTUALLY fly.
 *
 * Sampled from `flightPath` — the very expression that places the craft — so the craft is always on
 * its own line. The line is straight, because the flight is: its far end is the destination cell as
 * it stands NOW, the cell under the cursor, and the only bend in it is the climb and the descent.
 */
function FlightPreview({
  journey,
  pointAt,
  now,
}: {
  journey: CrossJourney;
  /** Where a step is at a given game time — the same angles the tiles and the craft are drawn at. */
  pointAt: PointAt;
  /** The game time to draw at: the line runs from where the craft has got to by then, to the end. */
  now: number;
}) {
  const points = useMemo(
    // Enough samples for the climb and descent to read as ramps rather than a single kink.
    () => flightPath(journey, now, pointAt, FLIGHT_ALTITUDE, 48),
    [journey, pointAt, now],
  );
  if (points.length < 2) return null;
  return <Line points={points} color="#ffffff" lineWidth={3.2} transparent opacity={0.95} depthTest={false} />;
}

/**
 * The `/board` TV view — the real board LAYOUT.
 *
 * Four planet tiles in a 2×2 arrangement with ocean/space between them (see
 * `ART_SPEC.md` §1). Each tile is a full 3D token with depth and side walls that
 * **spins around its own vertical (+Y) centre axis**, all driven by the *same*
 * server interval clock the dashboards count down to — so when the admin advances
 * the interval, every tile visibly ticks forward here and on every player device.
 * Live nation + score labels ride on each tile so no numeric truth is lost.
 *
 * Mostly a visualization over the existing realtime state: it reuses `useGameData()`,
 * the pure clock helpers in `src/lib`, and the pure tile-selection logic in
 * `src/lib/boardLayout.ts`. The ONE write it performs is placement — `place_piece()`,
 * decided by `./placementModel.ts` and driven from `PlacementBar`.
 *
 * PLACEHOLDER SCOPE (deliberate — `ART_SPEC.md` §10 is still pending game-design):
 * the grid extent is not fixed, pieces are primitive silhouettes rather than pack art,
 * and the territory rule placement gates on is provisional (see `placementModel.ts`).
 *
 * PRESENTATION — a situation-room instrument, not a dashboard. The interval clock
 * is a live depleting tick-gauge (real information at a glance on a big screen),
 * the chrome stays neutral so the per-nation colours carry the meaning, and there
 * are no status pills, no tracked-uppercase eyebrows, no hero-metric stat rows.
 */

// ── Tunables ────────────────────────────────────────────────────────────────
// Interval LENGTH is no longer a constant here: it is a per-game host setting
// (`game_state.interval_length_ms`) that the host can change mid-game, so it
// travels with the rest of the clock in ClockProps and is resolved once via
// `resolveIntervalMs()`. It drives both the gauge fill and the
// rotation-between-ticks interpolation.
// Spin RATE is a game rule, not a visual knob: one full turn per cycle, in the direction the host
// set on `planets.spin_direction`. Both live in `../lib/rotation`, which the engine shares.

// Real board coordinate system (boardGeometry.ts / ART_SPEC §2): a 150-unit square box split into
// four 75×75 sections, each planet a locked datum radius 25 centred in its section (centres at
// ±boxSize/4 = ±37.5). Slots row-major: 0=back-left, 1=back-right, 2=front-left, 3=front-right.
const BOX_SIZE = DEFAULT_GEOMETRY.boxSize; // 150
const PLANET_R = PLANET_WORLD_RADIUS; // 25 (locked)
const BODY_DEPTH = PLANET_R * 0.24; // token side-wall thickness, proportional to the datum radius
const MOON_SLOT = 3;

// The renderer and the engine's mapData both come from generatePlanet (src/lib), so what's drawn
// equals what's played. Slot 3 is the barren moon (matches board_positions.sql: p3 = is_frontier).
// The hex grid resolution is an independent knob (planetPresets.DEFAULT_HEX_CELL_SIZE) — it has no
// effect on the planet's physical size here.

interface ClockProps {
  interval: number | null;
  nextIntervalTime: string | null;
  isActive: boolean | null;
  /** Host-configured interval length in ms, already resolved to a usable number. */
  intervalMs: number;
  /** Ms left in the interval when the game was paused; null while running. */
  pausedRemainingMs: number | null;
}

interface TileInteract {
  planet: GeneratedPlanet;
  map: PlanetMap;
  /** REAL database rows placed on this tile's planet (the live layer). */
  live: LivePiece[];
  spinEnabled: boolean;
  /** Which way this planet turns — the host setting on `planets.spin_direction`. */
  spinDirection: SpinDirection;
  /** Movement domain by unit type, for drawing each unit's journey in the terms it was priced in. */
  domainFor: (unitType: string | null) => Domain;
  /** A click on this tile. `clicks` is 2 for the second click of a double-click. */
  onCellClick: (slot: number, q: number, r: number, clicks: number) => void;
  manifest: PackManifest | null;
  /**
   * Asset key of the authored art for this slot, or `null` for a procedural planet.
   *
   * When set, the slot draws the real `.glb` and the baked field behind `map` supplies terrain
   * truth — ART_SPEC §0's split, with art carrying appearance and data carrying the rules. A
   * procedural slot draws `BiomePlanet` from its generator instead.
   */
  artRef: string | null;
  /** World units to lower this slot's art by, so its ground matches the baked field. */
  artSink: number;
  /** Candidate routes to draw while the player is choosing one. Empty on every other tile. */
  routePreview: readonly { cells: Axial[] }[];
  /** Which ends of the previewed route touch the ground (a held flight starts at its cruise). */
  routePreviewEnds?: LiftEnds;
  routePreviewSelected: number | null;
  /** Arc height for the previewed route — non-zero only when a FLYER is the one travelling. */
  routePreviewCruise: number;
  /** The time the GAME is at — frozen while paused, so nothing on this tile moves. */
  gameNow: () => number;
  /** The host's painted labels, drawn over the planet while painting. Null otherwise. */
  paintOverlay?: { labels: LabelSet; layer: PaintLayer; colors: Readonly<Record<string, string>> } | null;
  /**
   * The stored trading links on THIS planet. Drawn as a line between the joined cells — the whole UI
   * for linking lives on the board, not on the piece cards (founder, 2026-12-14).
   */
  links?: readonly StoredLink[];
  /** Cells to glow while a piece is being positioned: what it could link to. */
  linkHint?: { cells: { q: number; r: number }[]; atCapacity: boolean } | null;
}

/** A single spinning tile: the planet + its live pieces (moving ones driving their routes), all clickable. */
function Tile({
  links,
  linkHint,
  tile,
  position,
  interval,
  nextIntervalTime,
  isActive,
  intervalMs,
  pausedRemainingMs,
  planet,
  map,
  live,
  spinEnabled,
  spinDirection,
  domainFor,
  onCellClick,
  manifest,
  artRef,
  artSink,
  routePreview,
  routePreviewEnds,
  routePreviewSelected,
  routePreviewCruise,
  gameNow,
  paintOverlay,
}: ClockProps & { tile: PlanetTile; position: [number, number, number] } & TileInteract) {
  const groupRef = useRef<Group>(null);
  const profile = tile.slot === MOON_SLOT ? 'lunar' : 'terran';

  useFrame((_, delta) => {
    const group = groupRef.current;
    if (!group) return;
    if (nextIntervalTime && interval !== null) {
      // One angle source (`planetAngleAt`) shared with the flight router, so a flight lands where the
      // tile is drawn. Held at the tick boundary until the server advances — never ahead of the rules
      // — and, paused, at the angle it was paused at (a freshly loaded paused board used to show 0).
      const nextMs = Date.parse(nextIntervalTime);
      const known = Number.isFinite(nextMs);
      group.rotation.y = toThreeRotationY(
        planetAngleAt(
          known ? Math.min(Date.now(), nextMs) : Date.now(),
          { interval, nextIntervalTimeMs: known ? nextMs : null, intervalMs, isActive, pausedRemainingMs },
          spinDirection,
        ),
      );
    } else if (spinEnabled) {
      group.rotation.y += delta * 0.15; // gentle idle spin (off while placing/trading)
    }
  });

  // Click the planet surface → convert the world hit into this planet's local hex cell. One click can
  // cross the token more than once, so only its NEAREST hit counts; a hit just off the disc is not
  // stopped, and falls through to open space (somewhere to park) — never to the token's far side.
  const lastClick = useRef<Event | null>(null);
  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (lastClick.current === e.nativeEvent) return;
    lastClick.current = e.nativeEvent;
    const g = groupRef.current;
    if (!g) return;
    const local = g.worldToLocal(new Vector3().copy(e.point));
    const hex = worldToAxial({ x: local.x, z: local.z }, planetLayout(CELL));
    if (!map.tileAt(hex.q, hex.r)) return; // off the disc
    e.stopPropagation();
    onCellClick(tile.slot, hex.q, hex.r, e.nativeEvent.detail || 1);
  };

  return (
    <group position={position}>
      {/* The spinning token. */}
      <group ref={groupRef} onClick={handleClick}>
        {/* Authored art draws the planet; the baked field behind `map` rules it (ART_SPEC §0).
            No level-of-detail swap: after coplanar merging the art is light enough to draw
            always, and swapping between voxel art and a smooth mesh looked like two different
            planets popping back and forth. */}
        {artRef ? (
          <ArtPlanet assetRef={artRef} manifest={manifest} worldRadius={PLANET_R} sink={artSink} />
        ) : (
          <BiomePlanet planet={planet} seed={tile.slot + 1} profile={profile} worldRadius={PLANET_R} />
        )}
        {/* The LIVE layer: real DB rows at their stored cells. Cells outside this
            planet's generated disc are skipped rather than drawn floating in space. */}
        {live.map((piece) =>
          // A unit on a FLIGHT is drawn in world space (FlightPiece), not on this spinning tile.
          !piece.crossJourney && map.tileAt(piece.q, piece.r) ? (
            piece.journey ? (
              <MovingPiece
                key={piece.key}
                piece={piece}
                journey={piece.journey}
                planet={planet}
                map={map}
                manifest={manifest}
                domain={domainFor(piece.typeKey)}
                onPick={(cell, clicks) => onCellClick(tile.slot, cell.q, cell.r, clicks)}
                gameNow={gameNow}
              />
            ) : (
              <LivePieceMarker
                key={piece.key}
                piece={piece}
                pos={hovering(cellPos(planet, piece.q, piece.r), piece.hover)}
                manifest={manifest}
                onPick={(clicks) => onCellClick(tile.slot, piece.q, piece.r, clicks)}
              />
            )
          ) : null,
        )}
        {routePreview.length > 0 && (
          <RoutePreview
            planet={planet}
            routes={routePreview}
            selected={routePreviewSelected}
            cruise={routePreviewCruise}
            ends={routePreviewEnds}
          />
        )}
        {linkHint && (
          <LinkHintOverlay
            cells={linkHint.cells}
            cellPos={(q: number, r: number) => cellPos(planet, q, r)}
            cellSize={CELL}
            atCapacity={linkHint.atCapacity}
          />
        )}
        {links && links.length > 0 && (
          <LinkLineLayer
            links={links}
            pieces={live.filter((p) => p.kind !== 'unit')}
            cellPos={(q: number, r: number) => cellPos(planet, q, r)}
          />
        )}
        {paintOverlay && (
          <CellLabelOverlay
            labels={paintOverlay.labels}
            layer={paintOverlay.layer}
            chosenColors={paintOverlay.colors}
            planet={planet}
            cellSize={CELL}
          />
        )}
      </group>

      {/* NO LABEL over a planet, deliberately. The old placard named the top-scoring nation
          and its points, from a 2x2 placeholder design that predates real planets: it claimed a
          nation OWNED a planet purely by score rank, which is not how the board works (a nation
          lives where `nation.home_planet_id` says, and pieces sit at planet-local q,r). It never
          actually appeared, because it was gated on an active nation and none has ever been
          active -- so setting `is_active` would have woken it up asserting something false.
          Removed 2026-12-09 (founder: "100% wrong and out of date ... just add clutter").
          `planetLabel.test.ts` guards against it coming back. */}
    </group>
  );
}

interface BoardState {
  key: 'live' | 'paused' | 'ended' | 'standby';
  label: string;
  color: string;
}

/**
 * Resolve the single board status from game state + countdown. Standby (no game
 * state at all) is neutral on purpose — it is not an alarm, so it never borrows
 * the "interval ended" colour the way the old shared `00:00 === expired` did.
 */
function boardState(hasState: boolean, isActive: boolean | undefined, label: string): BoardState {
  if (!hasState) return { key: 'standby', label: 'Standby', color: SIGNAL_STANDBY };
  if (isActive === false) return { key: 'paused', label: 'Paused', color: SIGNAL_PAUSE };
  if (label === '00:00') return { key: 'ended', label: 'Ended', color: SIGNAL_ENDED };
  return { key: 'live', label: 'Live', color: SIGNAL_LIVE };
}

/**
 * The interval clock as a depleting tick-gauge — a real instrument, not a
 * progress-ring ornament. Ticks light from the top clockwise for the time that
 * *remains* in the interval, so a glance across a room reads "how long is left".
 */
function Gauge({ remaining, color }: { remaining: number; color: string }) {
  const N = 48;
  const lit = Math.round(Math.min(1, Math.max(0, remaining)) * N);
  const R_IN = 82;
  const R_OUT = 95;
  return (
    <svg viewBox="0 0 200 200" width={GAUGE_PX} height={GAUGE_PX} style={GAUGE_SVG_STYLE} aria-hidden="true">
      {Array.from({ length: N }, (_, i) => {
        const a = (i / N) * Math.PI * 2 - Math.PI / 2;
        const on = i < lit;
        return (
          <line
            key={i}
            x1={100 + Math.cos(a) * R_IN}
            y1={100 + Math.sin(a) * R_IN}
            x2={100 + Math.cos(a) * R_OUT}
            y2={100 + Math.sin(a) * R_OUT}
            stroke={on ? color : 'rgba(255,255,255,0.07)'}
            strokeWidth={on ? 2.6 : 1.6}
            strokeLinecap="round"
          />
        );
      })}
    </svg>
  );
}

/** 2D HUD over the canvas — keeps every number the tables show today visible. */
function Hud({ showClock, showGauge }: { showClock: boolean; showGauge: boolean }) {
  const { gameState } = useGameData();
  // 250ms tick for a smoother sub-second readout on the big-screen board; the
  // active/paused logic is shared with the dashboards via the hook.
  const label = useIntervalCountdown(250);

  // Local clock for the gauge fill (the pure countdown math lives in src/lib).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  const state = boardState(!!gameState, gameState?.is_active, label);

  // Fraction of the interval still remaining (1 = just ticked, 0 = elapsed).
  const intervalMs = resolveIntervalMs(gameState?.interval_length_ms);
  let remaining = 0;
  if (gameState?.is_active === false && gameState.paused_remaining_ms != null) {
    remaining = Math.min(1, Math.max(0, gameState.paused_remaining_ms / intervalMs));
  } else if (gameState?.next_interval_time) {
    remaining = 1 - intervalProgress(gameState.next_interval_time, now, intervalMs);
  }

  return (
    <>
      {/* The interval instrument, tucked into the top-right corner so the board
          itself owns the centre. Viewers can hide it entirely (Display settings),
          and the redundant "Live" word is dropped — the ticking gauge says it.
          Scales down on narrow screens (scoped CSS). */}
      {showClock && (
        <div className="pnp-board-gauge" style={GAUGE_WRAP_STYLE}>
          {showGauge ? (
            <div style={DIAL_STYLE}>
              <Gauge remaining={remaining} color={state.color} />
              <div style={DIAL_CENTER_STYLE}>
                <span style={{ ...TIME_STYLE, color: gameState ? TEXT : TEXT_DIM }}>{label}</span>
                {state.key !== 'live' && (
                  <span style={{ ...STATE_WORD_STYLE, color: state.color }}>{state.label}</span>
                )}
              </div>
            </div>
          ) : (
            <div style={PLAIN_CLOCK_STYLE}>
              <span style={{ ...TIME_STYLE, color: gameState ? TEXT : TEXT_DIM }}>{label}</span>
              {state.key !== 'live' && (
                <span style={{ ...STATE_WORD_STYLE, color: state.color }}>{state.label}</span>
              )}
            </div>
          )}
          <div style={META_STYLE}>
            {gameState ? (
              <>
                <span style={META_ITEM_STYLE}>
                  Interval <b style={META_NUM_STYLE}>{gameState.interval}</b>
                </span>
                <span style={META_SEP_STYLE} />
                <span style={META_ITEM_STYLE}>
                  Cycle <b style={META_NUM_STYLE}>{gameState.cycle}</b>
                </span>
              </>
            ) : (
              <span style={META_ITEM_STYLE}>No active game</span>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Frames the board, and keeps the camera where the viewer left it.
 *
 * Three jobs, all about where the camera is pointing:
 *
 * • **Opening view.** Computed, not hardcoded (`boardPose`): far enough back that all four planets
 *   sit in frame with room around them, at whatever shape the window is. The old `[0, 76, 80]` left
 *   a three-unit margin, so the top and bottom planets sat on the edge of the frame — "it is very
 *   difficult to see all the planets at once" (founder, 2026-12-02).
 * • **Coming back to the tab.** The board unmounts when another dashboard tab is selected, so
 *   without this every return opens on the overview and the planet you were studying is gone
 *   (founder, 2026-11-29). The pose lasts for the page, not for ever — see `cameraPose.ts`.
 * • **Going somewhere.** `focus` frames one planet and puts the ORBIT TARGET on it, so a single
 *   drag swings the camera overhead; `resetKey` re-frames the whole board.
 *
 * It records the pose whenever a drag, zoom or pan ENDS — not on every frame, because the
 * auto-orbit would otherwise write continuously.
 */
function CameraRig({
  controls,
  geometry,
  focus,
  resetKey,
}: {
  controls: React.RefObject<OrbitControlsImpl | null>;
  geometry: BoardGeometry;
  /** A planet slot to frame, with a nonce so the same slot twice still moves the camera. */
  focus: { slot: number; nonce: number } | null;
  /** Bumped by "Reset view": re-frame the whole board. */
  resetKey: number;
}) {
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  const aspect = size.width > 0 && size.height > 0 ? size.width / size.height : 1.5;

  /** Put the camera on a pose and tell the controls about it. */
  const apply = useCallback(
    (pose: CameraPose) => {
      const c = controls.current;
      if (!c) return;
      camera.position.set(pose.position[0], pose.position[1], pose.position[2]);
      c.target.set(pose.target[0], pose.target[1], pose.target[2]);
      c.update();
      saveCameraPose(pose);
    },
    [camera, controls],
  );

  const lens = useMemo(
    () => ({
      fovDeg: 'fov' in camera ? (camera as { fov: number }).fov : 44,
      aspect,
      minDistance: MIN_ORBIT_DISTANCE,
      maxDistance: MAX_ORBIT_DISTANCE,
    }),
    [camera, aspect],
  );

  // Mount: the view the viewer left, or the whole board framed to this window.
  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    apply(loadCameraPose() ?? boardPose(geometry, lens));
    const remember = () =>
      saveCameraPose({
        position: [camera.position.x, camera.position.y, camera.position.z],
        target: [c.target.x, c.target.y, c.target.z],
      });
    c.addEventListener('end', remember);
    // Leaving the tab unmounts the board as often as not between gestures, so take a last reading.
    return () => {
      c.removeEventListener('end', remember);
      remember();
    };
    // Only on mount: re-running this on every resize would yank the camera out of the viewer's hands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, controls]);

  // "Reset view": forget the remembered pose and frame the board for the window as it is NOW.
  useEffect(() => {
    if (resetKey === 0) return;
    clearCameraPose();
    apply(boardPose(geometry, lens));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  // Double-click a planet: frame it, orbit centre on it.
  useEffect(() => {
    if (!focus) return;
    apply(planetPose(focus.slot, geometry, lens));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.slot, focus?.nonce]);

  return null;
}

/**
 * The open space between the tiles (placeholder — a plane, not terrain). Clickable: open space is
 * somewhere a spacecraft can park (founder, 2026-09-11).
 */
function OceanPlane({ onSpaceClick }: { onSpaceClick?: (point: { x: number; z: number }) => void }) {
  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (!onSpaceClick) return;
    e.stopPropagation();
    // Where the ray crosses the height a parked craft sits at, not this floor far below — seen at an
    // angle, the two are cells apart.
    const at = e.ray.intersectPlane(SPACE_PLANE, new Vector3()) ?? e.point;
    onSpaceClick({ x: at.x, z: at.z });
  };
  return (
    <mesh
      rotation={[-Math.PI / 2, 0, 0]}
      position={[0, -BODY_DEPTH - 0.2, 0]}
      receiveShadow
      onClick={handleClick}
    >
      <planeGeometry args={[BOX_SIZE * 2.6, BOX_SIZE * 2.6]} />
      <meshStandardMaterial color="#0b141d" roughness={0.95} metalness={0.0} />
    </mesh>
  );
}

/** The scene contents — must render inside <GameProvider> to call useGameData(). */
function BoardScene() {
  // Declares that the board is on screen. `board_pieces` + `world_shipments` are 3.2 kB of every
  // refetch and nothing outside this file reads them, so the provider skips them entirely on the
  // dashboard. Mounting fetches them (~80 ms, against the 5-10 s the planets take to generate),
  // and the pieces from the last visit stay on screen until they land.
  useLiveBoard();
  const {
    gameState,
    nationId,
    profile,
    loading,
    // The live board layer: the planets table plus every piece that may carry a
    // planet-local position. Reads come from here; the only write is place_piece(),
    // whose result arrives back through this same context via the realtime refetch.
    planets: dbPlanets,
    // Every nation's colour (the host's choice) rides on the shared scores rows.
    nationScores,
    // What the board DRAWS: the shared, all-nations projection.
    boardPieces: boardRows,
    worldShipments,
    // What the board lets you PLACE: your own nation's rows, and only those. The two are
    // deliberately different reads — you can see everybody's pieces and move none but your own.
    units,
    facilities: dbFacilities,
    settlements: dbSettlements,
    // Which unit types can haul cargo — DB-owned game data, not a list of names in the client.
    unitTypes,
    facilityTypes,
    // Open contract debts, so a delivery into another nation can offer to settle one.
    contractDues,
    refresh,
  } = useGameData();
  const tiles = PLANET_TILES;

  // DB rows → drawable pieces, bucketed by the slot their planet occupies. The mapping
  // (including which rows are actually placed) is pure and unit-tested in livePieces.ts.
  //
  // Reads the SHARED `board_pieces` projection, not this nation's own tables: the board is one
  // world that every player is looking at, so a rival's town has to appear on it. The private
  // tables stay private and still drive the dashboards.
  // DEV-ONLY render stress. `?stress=50` appends 50 synthetic pieces per planet so the REAL
  // renderer can be measured at a realistic piece load instead of the 19 rows prod happens to
  // hold. Inert in a production build and whenever the parameter is absent; touches no database.
  // See stressRows.ts for why the injection sits here rather than in a separate demo scene.
  const stressed = useMemo(() => {
    const n = stressCountFromUrl(window.location.href, import.meta.env.DEV);
    if (n === 0) return boardRows;
    const owners = [...new Set(boardRows.map((r) => r.nation).filter(Boolean))] as string[];
    return [
      ...boardRows,
      ...stressRows({
        planetIds: dbPlanets.map((pl) => pl.planet_id),
        perPlanet: n,
        nations: owners.length ? owners : [nationId ?? 'A'],
        mix: stressHeavyFromUrl(window.location.href) ? STRESS_MIX_HEAVY : STRESS_MIX,
      }),
    ];
  }, [boardRows, dbPlanets, nationId]);

  // Each piece carries its owner's colour, so every marker — on a planet, in flight, parked in
  // space — draws the colour the host chose without the colours being threaded through each one.
  const chosenColors = useMemo(() => chosenColorsFrom(nationScores), [nationScores]);
  const live = useMemo(
    () =>
      boardPieces(stressed, dbPlanets).map((p) => ({ ...p, color: pieceColor(p.nationId, chosenColors) })),
    [stressed, dbPlanets, chosenColors],
  );
  const liveBySlot = useMemo(() => piecesBySlot(live), [live]);

  // Active art pack + the pieces we render, resolved from the DB type keys via
  // assetRefForKey (Title-Case keys mirror the live unit_types/settlement_types).
  const manifest = usePackManifest('base');

  // Viewer display preferences (spin / background / labels), persisted per device.
  const [settings, setSettings] = useState<BoardSettings>(loadBoardSettings);
  useEffect(() => saveBoardSettings(settings), [settings]);
  const updateSettings = (patch: Partial<BoardSettings>) =>
    setSettings((s) => ({ ...s, ...patch }));

  const clock: ClockProps = {
    interval: gameState?.interval ?? null,
    nextIntervalTime: gameState?.next_interval_time ?? null,
    isActive: gameState?.is_active ?? null,
    intervalMs: resolveIntervalMs(gameState?.interval_length_ms),
    pausedRemainingMs: gameState?.paused_remaining_ms ?? null,
  };

  // Which way each slot's planet turns. A row read before the column existed falls back to the
  // direction the board always drew, so this is safe to ship ahead of the migration.
  const spinBySlot = useMemo(
    () => new Map(dbPlanets.map((p) => [p.slot, resolveSpinDirection(p.spin_direction)] as const)),
    [dbPlanets],
  );

  // Generate the four planets ONCE (shared by render, placement and routing).
  const generated = useMemo(
    () =>
      Array.from({ length: 4 }, (_, slot) =>
        generatePlanet(planetParams(slot + 1, slot === MOON_SLOT ? 'lunar' : 'terran', CELL)),
      ),
    [],
  );

  // Slots backed by authored art (BAKED_SLOTS) swap in a baked field once it loads; the rest stay
  // procedural. Baked planets are built at the board's radius, not the art's own diameter — every
  // slot is a locked r=25 datum here — so the field's normalised heights scale to fit.
  const baked = useBakedPlanets({ worldRadius: PLANET_R, cellSize: CELL });

  // Art slots draw their authored `.glb`; the baked field behind `maps` still rules them.
  const artRefs = useMemo(() => {
    if (!manifest) return {} as Record<number, string | null>;
    return Object.fromEntries(
      Object.entries(BAKED_SLOTS).map(([slot, key]) => [
        Number(slot),
        assetRefForKey(manifest, 'planets', key),
      ]),
    ) as Record<number, string | null>;
  }, [manifest]);
  const planets = useMemo(
    () => generated.map((planet, slot) => baked[slot]?.planet ?? planet),
    [generated, baked],
  );
  // How far each slot's ART must be lowered so its ground matches the field the rules read.
  // 0 for procedural slots, which have no art at all. See `bakedPlanets.BakedSlot`.
  const artSink = useMemo(
    () => generated.map((_, slot) => baked[slot]?.artSinkY ?? 0),
    [generated, baked],
  );
  // The map as the art/generator computes it, BEFORE the host's hand-painted labels.
  const computedMaps = useMemo(() => planets.map((p, slot) => p.toMapData(`p${slot}`)), [planets]);

  // Hand-painted cell labels (terrain + owner) override the computed terrain cell by cell. Every
  // rule below reads `maps`, so this one line is where painted water starts blocking trucks.
  const isHost = profile?.role === 'Admin';
  const paintSlots = useMemo<SlotInfo[]>(
    () =>
      computedMaps.map((computed, slot) => {
        const row = planetForSlot(dbPlanets, slot);
        return {
          slot,
          planetId: row?.planet_id ?? null,
          name: row?.name ?? 'this planet',
          computed,
          bakedLoaded: !!baked[slot],
        };
      }),
    [computedMaps, dbPlanets, baked],
  );
  const cellPainting = useCellPainting(paintSlots, isHost, !!profile);
  const { labelsFor } = cellPainting;
  /**
   * The painted owner of a cell on one planet, for the placement rules. `undefined` when the planet
   * has no painted set at all, which `buildOwnedLand` reads as "open" — the board then behaves
   * exactly as it did before owners were enforced. `place_piece` runs the same test server-side and
   * is the authority; this only lets an illegal cell be refused on click instead of after a round trip.
   */
  const cellOwnerFor = useCallback(
    (slot: number): ((q: number, r: number) => string | null) | undefined => {
      const labels = labelsFor(slot);
      if (!labels || labels.cells.size === 0) return undefined;
      return (q, r) => labels.cells.get(labelKey(q, r))?.owner ?? null;
    },
    [labelsFor],
  );
  const maps = useMemo(
    () => computedMaps.map((m, slot) => withLabels(m, labelsFor(slot))),
    [computedMaps, labelsFor],
  );
  const paintOverlayFor = (slot: number) => {
    const overlay = cellPainting.overlayFor(slot);
    return overlay ? { ...overlay, colors: chosenColors } : null;
  };

  // ── Stored trading links ────────────────────────────────────────────────────
  // Drawn as a line between the joined cells. A handful of rows, read once per board load, so this
  // is nothing like the per-interval traffic the free tier has to watch.
  const { links, linksFor, linkOf, refresh: refreshLinks } = useLinks();
  const planetIdForSlot = useCallback(
    (slot: number) => dbPlanets.find((pl) => pl.slot === slot)?.planet_id ?? '',
    [dbPlanets],
  );

  // ── Placement (a real DB write) ─────────────────────────────────────────────
  // The player picks one of their own unplaced rows, then clicks a cell. Nothing about the
  // placed piece is kept in local state: `place_piece()` writes the row, realtime refetches
  // it, and it comes back through `useGameData()` into the live layer above. One source of
  // truth — a local copy would visibly disagree with the server the moment a write is
  // refused (occupied cell, someone else's piece).
  const [mode, setMode] = useState<BoardMode>('place');
  // The quarter-turn the NEXT structure goes down at. Deliberately not reset between placements:
  // laying out a row of buildings that all face the same way is the common case, so the bar holds
  // the turn until the player changes it.
  const [facing, setFacing] = useState(0);
  // The piece the HOST is relocating, if any. Distinct from `moveUnit` (a unit's journey).
  const [adminMoveRow, setAdminMoveRow] = useState<BoardPieceRow | null>(null);

  // The piece the player has put down but not yet committed — see `pendingPlacement.ts`. Nothing is
  // written until they confirm, so turning and moving it cost no round trips and walking away
  // leaves no half-placed row.
  const [pending, setPending] = useState<PendingPlacement | null>(null);

  // ── Ship cargo (a real DB write, in two calls) ───────────────────────────
  // The founder's flow: click the structure you are shipping FROM, say what and on what, click
  // where it goes, pick a route, send. Every decision below is made in `shipmentRouting.ts`; this
  // is the state that walks the player through it.
  const [shipOrigin, setShipOrigin] = useState<BoardPieceRow | null>(null);
  const [shipCarrierId, setShipCarrierId] = useState<number | null>(null);
  const [shipCargo, setShipCargo] = useState<CargoLine[]>([{ resource: '', amount: '1' }]);
  const [shipDest, setShipDest] = useState<RouteCell | null>(null);
  /** "next to Tier I Factory #2" when the player clicked a building and the route parks beside it. */
  const [shipDestNote, setShipDestNote] = useState<string | null>(null);
  const [shipChoices, setShipChoices] = useState<RouteChoice[]>([]);
  const [shipChoice, setShipChoice] = useState<number | null>(null);
  const [shipStatus, setShipStatus] = useState<PlacementStatus | null>(null);
  const [shipping, setShipping] = useState(false);

  // ── Move / re-route ──────────────────────────────────────────────────────
  // The same two clicks as shipping, on a unit instead of a structure. A loaded carrier and an
  // empty one take the identical path: `route_unit` moves the piece, and if it happens to be
  // carrying something in flight, that shipment is re-routed along the very same cells so the two
  // never disagree about where the cargo is.
  const [moveUnit, setMoveUnit] = useState<BoardPieceRow | null>(null);

  // ── Deliver ──────────────────────────────────────────────────────────────
  // A parked, loaded carrier hands its cargo over the fence: to a building, town or carrier next to
  // it, any nation's. Started from the carrier's card; the panel is the ship panel's `deliver` mode.
  const [deliverUnit, setDeliverUnit] = useState<BoardPieceRow | null>(null);
  const [deliverTarget, setDeliverTarget] = useState<string | null>(null);


  /**
   * Unit types that can carry cargo, straight from `unit_types.is_shipment_enabled`. Read from the
   * DB rather than a list of names here: which units are haulers is game data the founder owns.
   */
  const carrierTypes = useMemo(
    () => new Set((unitTypes ?? []).filter((t) => t.is_shipment_enabled).map((t) => t.unit_type)),
    [unitTypes],
  );

  /** Carrier speed by unit type — DB-owned (`unit_types.speed`), with a sane fallback. */
  const speedFor = useMemo(() => {
    const byType = new Map((unitTypes ?? []).map((t) => [t.unit_type, t.speed]));
    return (unitType: string | null) => {
      const s = unitType ? byType.get(unitType) : undefined;
      return typeof s === 'number' && s > 0 ? s : 15;
    };
  }, [unitTypes]);

  /** Movement domain by unit type — surface / sea / air, DB-owned (`unit_types.domain`). */
  const domainFor = useMemo(() => {
    const byType = new Map((unitTypes ?? []).map((t) => [t.unit_type, t.domain]));
    return (unitType: string | null): Domain => {
      const d = unitType ? byType.get(unitType) : undefined;
      return d === 'sea' || d === 'air' ? d : 'surface';
    };
  }, [unitTypes]);

  /** Whether a unit type may fly between planets (`unit_types.can_leave_planet`). */
  const canLeaveFor = useMemo(() => {
    const byType = new Map((unitTypes ?? []).map((t) => [t.unit_type, !!t.can_leave_planet]));
    return (unitType: string | null) => (unitType ? byType.get(unitType) ?? false : false);
  }, [unitTypes]);

  // ── Flights between planets ──────────────────────────────────────────────
  const slotOfPlanet = useMemo(() => new Map(dbPlanets.map((p) => [p.planet_id, p.slot] as const)), [dbPlanets]);
  const spinClock: SpinClock = {
    interval: clock.interval,
    nextIntervalTimeMs: clock.nextIntervalTime ? Date.parse(clock.nextIntervalTime) : null,
    intervalMs: clock.intervalMs,
    isActive: clock.isActive,
    pausedRemainingMs: clock.pausedRemainingMs,
  };
  /**
   * The time the GAME is at. Frozen while paused, so every moving piece holds exactly where it
   * stood — the founder's "every moving piece pauses". `resume_game` pushes each journey's clock
   * forward by the paused duration, so motion picks up from the same place.
   */
  const gameNow = useCallback(
    () => gameTime({
      interval: clock.interval,
      nextIntervalTime: clock.nextIntervalTime,
      intervalMs: clock.intervalMs,
      isActive: clock.isActive,
      pausedRemainingMs: clock.pausedRemainingMs,
    }),
    [clock.interval, clock.nextIntervalTime, clock.intervalMs, clock.isActive, clock.pausedRemainingMs],
  );
  /** True while the game is stopped: the board may be looked at, but nothing may be changed. */
  const paused = isPaused({ isActive: clock.isActive });

  /** A planet's angle at `tMs` — now or in the future, for planning a flight's landing. */
  const angleOfSlotAt = (slot: number, tMs: number) =>
    planetAngleAt(tMs, spinClock, spinBySlot.get(slot) ?? DEFAULT_SPIN_DIRECTION);
  // The between-planets grid, on the SAME cell size as the planets, so a step means the same everywhere.
  /** The live orbit controls, so the camera can be put back where the viewer left it. */
  const orbitRef = useRef<OrbitControlsImpl | null>(null);
  /** The planet to frame next (double-click), and a counter so the same one twice still moves. */
  const [cameraFocus, setCameraFocus] = useState<{ slot: number; nonce: number } | null>(null);
  /** Bumped by "Reset view" in the display settings. */
  const [viewResetKey, setViewResetKey] = useState(0);
  /** Frame the whole board again, forgetting the view that was left behind. */
  const resetView = useCallback(() => setViewResetKey((k) => k + 1), []);
  const travelGrid = useMemo(
    () => buildTravelGrid(DEFAULT_GEOMETRY, { orientation: 'flat', size: CELL, origin: { x: 0, z: 0 } }),
    [],
  );

  /** What the router needs to fly `unitType` between planets — every planet at its angle NOW. */
  const crossFor = (unitType: string | null): RouteOfferInput['cross'] => {
    const now = Date.now();
    const byId: Record<string, RoutePlanet> = {};
    for (const p of dbPlanets) {
      if (maps[p.slot]) byId[p.planet_id] = { map: maps[p.slot], slot: p.slot, angle: angleOfSlotAt(p.slot, now) };
    }
    return {
      canLeavePlanet: canLeaveFor(unitType),
      ctx: { planets: byId, planetLayout: planetLayout(CELL), travelGrid, geometry: DEFAULT_GEOMETRY },
    };
  };

  /**
   * A planet's angle at a given GAME time. `planetRotationAngle` is already a function of the
   * interval counter (one turn per cycle), which is what lets a flight be drawn at the moment it
   * will be somewhere rather than at the moment we are looking.
   */
  const angleAtGame = (slot: number, gameTimeValue: number) =>
    planetRotationAngle(
      Math.floor(gameTimeValue),
      gameTimeValue - Math.floor(gameTimeValue),
      spinBySlot.get(slot) ?? DEFAULT_SPIN_DIRECTION,
    );

  /** World position of a route step at a given game time — a planet step turns with its planet. */
  const worldPointAt = (step: { p: string | null; q: number; r: number }, gameTimeValue: number): [number, number, number] => {
    if (step.p === null) {
      const w = travelGrid.toWorld({ q: step.q, r: step.r });
      return [w.x, SPACE_ALTITUDE, w.z];
    }
    const slot = slotOfPlanet.get(step.p);
    if (slot === undefined || !planets[slot]) return [0, 0, 0];
    const w = planetLocalToWorld({ q: step.q, r: step.r }, slot, angleAtGame(slot, gameTimeValue), planetLayout(CELL), DEFAULT_GEOMETRY);
    return [w.x, planets[slot].field.get(step.q, step.r) || 0, w.z];
  };

  /** World position of a route step right now — a planet step through that planet's live spin. */
  const worldPointOf = (step: FlightStep): [number, number, number] => worldPointAt(step, gameNow());

  /** The cost-to-reach of a unit's own route cells, so progress is spread the way it was priced. */
  const routeCosts = (row: BoardPieceRow, cells: readonly Axial[]): number[] | null => {
    const slot = row.planet_id === null ? undefined : slotOfPlanet.get(row.planet_id);
    const map = slot === undefined ? null : maps[slot] ?? null;
    return map ? pathCumulativeCosts(map, cells, domainFor(row.type_key), DEFAULT_TUNING) : null;
  };

  /**
   * Where a unit actually IS — the step of its own route it has reached, or its committed cell when
   * it is standing still. A re-route starts here: re-routing used to begin at the cell the unit set
   * off from, which sent a truck back down the road it had already driven.
   */
  const standingAt = (row: BoardPieceRow, nowMs: number): RouteCell => {
    const flight = crossJourneyOf(row, row.planet_id);
    if (flight && nowMs < flight.arrivesInterval) {
      const step = flight.steps[flightStepReached(flight, nowMs, worldPointAt)];
      return { planetId: step.p, q: step.q, r: step.r };
    }
    const journey = row.planet_id ? journeyOf(row, row.planet_id) : null;
    if (journey && row.q !== null && row.r !== null) {
      const cell = drawnCell(journey, { q: row.q, r: row.r }, nowMs, routeCosts(row, journey.cells));
      return { planetId: row.planet_id, q: cell.q, r: cell.r };
    }
    return { planetId: row.planet_id, q: row.q ?? 0, r: row.r ?? 0 };
  };

  /**
   * True when a unit is OFF THE GROUND right now — mid-flight, or paused in mid-air.
   *
   * A re-route from there starts in the air, and so must be drawn and flown from the height it is
   * already at: the same rule as resuming a paused flight (founder, 2026-11-30).
   */
  const airborneNow = (row: BoardPieceRow, nowMs: number): boolean => {
    if (!isFlying(domainFor(row.type_key))) return false;
    const flight = crossJourneyOf(row, row.planet_id);
    if (flight) return nowMs < flight.arrivesInterval;
    const journey = row.planet_id ? journeyOf(row, row.planet_id) : null;
    if (journey && row.q !== null && row.r !== null) {
      return journeyPlacement(journey, { q: row.q, r: row.r }, nowMs).moving;
    }
    const held = heldRoute(row);
    return !!held && startsAirborne(held);
  };

  /**
   * The nearest step to `at` that nothing else is standing on.
   *
   * `pause_journey` refuses a cell something already occupies — one cell, one piece — and a flyer
   * goes straight over buildings now, so the cell it happens to be above when the player hits Pause
   * is quite often a factory roof. It waits over the nearest free cell of its own route instead.
   */
  const freeStepNear = (
    steps: readonly { p: string | null; q: number; r: number }[],
    at: number,
    selfId: number,
  ): number => {
    const last = steps.length - 2; // never the destination: stopping there is arriving
    if (last < 0) return 0;
    const taken = new Set(
      boardRows
        .filter((b) => b.id !== selfId && b.q !== null && b.r !== null)
        .map((b) => `${b.planet_id}:${b.q},${b.r}`),
    );
    const free = (i: number) => !taken.has(`${steps[i].p}:${steps[i].q},${steps[i].r}`);
    const start = Math.min(Math.max(at, 0), last);
    for (let d = 0; d <= last; d += 1) {
      if (start - d >= 0 && free(start - d)) return start - d;
      if (start + d <= last && free(start + d)) return start + d;
    }
    return start;
  };

  /** The step of its own route a unit has reached — what `pause_journey` is told. Null if parked. */
  const stepReached = (row: BoardPieceRow, nowMs: number): number | null => {
    const flight = crossJourneyOf(row, row.planet_id);
    if (flight && nowMs < flight.arrivesInterval) {
      // `flightStepReached` never names the destination: stopping there is arriving, not pausing.
      return freeStepNear(flight.steps, flightStepReached(flight, nowMs, worldPointAt), row.id);
    }
    const journey = row.planet_id ? journeyOf(row, row.planet_id) : null;
    if (!journey || row.q === null || row.r === null) return null;
    const at = drawnIndex(journey, { q: row.q, r: row.r }, nowMs, routeCosts(row, journey.cells));
    if (at === null) return null;
    const steps = journey.cells.map((c) => ({ p: row.planet_id, q: c.q, r: c.r }));
    return freeStepNear(steps, at, row.id);
  };

  const flights = useMemo(() => live.filter((p) => p.crossJourney), [live]);
  /** Craft PARKED in open space, between the planets — drawn in world space, on no tile. */
  const parkedInSpace = useMemo(() => live.filter((p) => p.planetId === null && !p.crossJourney), [live]);
  // The flight on offer is drawn as its arc; a one-planet route is drawn on its tile as before.
  // ONLY a route that leaves the planet is drawn in world space. Every route carries steps now
  // (they hold the water marks), so having them is no longer the question — `leavesPlanet` is.
  const chosenSteps = shipChoice !== null ? shipChoices[shipChoice]?.steps ?? null : null;
  const flightSteps = chosenSteps && leavesPlanet(chosenSteps) ? chosenSteps : null;

  /**
   * Your own rows — the only place a piece's per-type number lives (`ownTypeId`). The shipment RPCs
   * look pieces up by that number, and the panel shows it so "Truck 2" means the same truck here as
   * on the dashboard.
   */
  const own = useMemo(
    () => ({ units: units ?? [], facilities: dbFacilities ?? [], settlements: dbSettlements ?? [] }),
    [units, dbFacilities, dbSettlements],
  );
  const numberFor = (piece: BoardPieceRow) => ownTypeId(piece.kind, piece.id, own) ?? piece.id;
  /** A planet by its real name — never an id, never a number. */
  const planetNameOf = (planetId: string | null) =>
    dbPlanets.find((p) => p.planet_id === planetId)?.name ?? 'this planet';
  const besideNote = (b: BoardPieceRow | null) =>
    b ? `next to ${b.type_key ?? b.kind}${b.nation === nationId ? ` #${numberFor(b)}` : ` (nation ${b.nation})`}` : null;

  /** What the chosen origin actually holds — the only resources the ship panel offers. */
  const originStock = useMemo(() => {
    if (!shipOrigin) return [];
    const rows: readonly { global_id?: number | null }[] =
      shipOrigin.kind === 'facility' ? own.facilities : shipOrigin.kind === 'settlement' ? own.settlements : [];
    const row = rows.find((x) => x.global_id === shipOrigin.id);
    return storedResources(row as Record<string, unknown> | undefined, STORED_RESOURCES);
  }, [shipOrigin, own]);

  /**
   * The piece on a clicked cell, matched where it is DRAWN — a truck mid-road is not on its
   * committed cell, and a click on it has to find it where the player can see it.
   */
  const pieceAt = (slot: number, q: number, r: number): BoardPieceRow | null => {
    const now = gameNow();
    const hit = (liveBySlot[slot] ?? []).find((p) => {
      if (!p.journey) return p.q === q && p.r === r;
      const cumulative = pathCumulativeCosts(maps[slot], p.journey.cells, domainFor(p.typeKey), DEFAULT_TUNING);
      const c = drawnCell(p.journey, { q: p.q, r: p.r }, now, cumulative);
      return c.q === q && c.r === r;
    });
    return hit ? boardRows.find((b) => b.kind === hit.kind && b.id === hit.globalId) ?? null : null;
  };

  /**
   * The craft on a clicked open-space cell, where it is DRAWN: parked there, or stopped short there
   * with its route kept (drawn at its committed cell once the arrival sweep has had its chance).
   */
  const spacePieceAt = (q: number, r: number): BoardPieceRow | null => {
    const now = gameNow();
    const hit = live.find(
      (p) => p.planetId === null && p.q === q && p.r === r &&
        (!p.crossJourney || now - p.crossJourney.arrivesInterval > SWEEP_GRACE_INTERVALS),
    );
    return hit ? boardRows.find((b) => b.kind === hit.kind && b.id === hit.globalId) ?? null : null;
  };

  /**
   * The tile the offered routes belong to. Only that one draws them — a route is a path across one
   * planet, and painting it onto every tile would be a lie about where the cargo is going.
   */
  const shipPreviewSlot = useMemo(() => {
    if (!shipDest?.planetId) return -1;
    return dbPlanets.find((p) => p.planet_id === shipDest.planetId)?.slot ?? -1;
  }, [shipDest, dbPlanets]);

  /** Where the offered route was aimed — kept so a flight can be planned again the moment it leaves. */
  const [shipTarget, setShipTarget] = useState<{ slot: number | null; q: number; r: number } | null>(null);

  const resetShip = () => {
    setShipOrigin(null); setShipCarrierId(null); setShipCargo([{ resource: '', amount: '1' }]);
    setShipTarget(null);
    setShipDest(null); setShipDestNote(null); setShipChoices([]); setShipChoice(null); setShipStatus(null);
    setMoveUnit(null);
    setDeliverUnit(null); setDeliverTarget(null);
    // Shipping and moving have no mode buttons — both start from a piece's card — so finishing or
    // cancelling either hands the board back to placing.
    setMode('place');
  };
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [status, setStatus] = useState<PlacementStatus | null>(null);
  const [placing, setPlacing] = useState(false);


  const placeable = useMemo(
    () => unplacedPieces({ units, facilities: dbFacilities, settlements: dbSettlements, nationId }),
    [units, dbFacilities, dbSettlements, nationId],
  );
  // The selection is derived, never mirrored: once a piece is placed it leaves this list on
  // the next refetch, and a stale key simply resolves to "nothing selected".
  const selected = placeable.find((p) => p.key === selectedKey) ?? null;

  /** Cells to glow while a piece is being positioned, and whether they are all in full links. */
  const [linkHint, setLinkHint] = useState<{ slot: number; cells: { q: number; r: number }[]; atCapacity: boolean } | null>(null);

  /**
   * What linking a piece on this cell would mean. Advice only -- placement never fails for link
   * reasons; linking is a separate act afterwards and `link_set` is what enforces the cap.
   *
   * Only category, nation, planet and the cell matter to the rule since it was widened, so the
   * LinkPiece built here carries no resources and no factory flag: they would be dead weight, and
   * inventing them would imply the rule still reads them.
   */
  const linkHintFor = useCallback(
    (slot: number, q: number, r: number) => {
      const planetId = planetIdForSlot(slot);
      const asLink = (kind: string, id: number, nation: string | null, cq: number, cr: number) => ({
        id,
        category: kind === 'settlement' ? ('settlement' as const) : ('facility' as const),
        typeName: '',
        nationId: nation ?? '',
        planetId,
        q: cq,
        r: cr,
      });
      const others = (liveBySlot[slot] ?? [])
        .filter((pc) => pc.kind !== 'unit' && pc.nationId === nationId)
        .map((pc) => asLink(pc.kind, pc.globalId, pc.nationId, pc.q, pc.r));
      const ghost = asLink(String(selected?.kind ?? 'facility'), -1, nationId ?? '', q, r);
      return linkPreview(ghost, others, (piece) => linkOf(piece.category, Number(piece.id)));
    },
    [liveBySlot, nationId, selected, planetIdForSlot, linkOf],
  );

  // ── Linking: choosing which pieces go in one link ────────────────────────────
  // A mode, like shipping and moving, because it is the same shape: a verb on a piece you own, then
  // clicks that mean something different until you confirm or cancel.
  const [linkPick, setLinkPick] = useState<Pick[]>([]);
  const [linking, setLinking] = useState(false);

  const asLinkPiece = useCallback(
    (slot: number, kind: string, id: number, q: number, r: number, nation: string | null): LinkPiece => ({
      id,
      category: kind === 'settlement' ? 'settlement' : 'facility',
      typeName: '',
      nationId: nation ?? '',
      planetId: planetIdForSlot(slot),
      q,
      r,
    }),
    [planetIdForSlot],
  );

  /**
   * May these two sit in one link? Adjacency, one planet, and not two settlements.
   *
   * Deliberately OPTIMISTIC about nations: a cross-nation link needs a trade_link contract, and the
   * client cannot see another nation's contracts, so blocking it here would make cross-nation links
   * impossible to even attempt. `link_set` checks the contract and refuses with a sentence. Offering
   * a click the server may decline beats hiding one it would have allowed.
   */
  const eligiblePair = useCallback(
    (a: Pick, b: Pick): boolean => {
      const rowA = (liveBySlot[a.slot] ?? []).find((p) => p.kind === a.kind && p.globalId === a.id);
      const rowB = (liveBySlot[b.slot] ?? []).find((p) => p.kind === b.kind && p.globalId === b.id);
      if (!rowA || !rowB) return false;
      return canLink(
        asLinkPiece(a.slot, rowA.kind, rowA.globalId, rowA.q, rowA.r, rowA.nationId),
        asLinkPiece(b.slot, rowB.kind, rowB.globalId, rowB.q, rowB.r, rowB.nationId),
        { tradeLink: () => true },
      );
    },
    [liveBySlot, asLinkPiece],
  );

  /** Glow the chosen pieces while picking, so the selection is visible on the board itself. */
  const showPicks = useCallback((picks: readonly Pick[]) => {
    setLinkHint(
      picks.length > 0
        ? { slot: picks[0].slot, cells: picks.map((p) => ({ q: p.q, r: p.r })), atCapacity: picks.length >= 3 }
        : null,
    );
  }, []);

  /** Start picking from a piece you own. */
  const startLinkFrom = (row: BoardPieceRow, slot: number, q: number, r: number) => {
    const seed: Pick = { kind: row.kind, id: row.id, q, r, slot };
    setMode('link');
    setLinkPick([seed]);
    showPicks([seed]);
    setActionStatus({
      tone: 'notice',
      message: 'Click a neighbouring facility or settlement to link it. Up to three, and a link can only change once a cycle.',
    });
  };

  const cancelLink = () => {
    setMode('place');
    setLinkPick([]);
    setLinkHint(null);
    setActionStatus(null);
  };

  /** A click while picking: add the piece, or take it back out. */
  const pickLinkAt = (slot: number, q: number, r: number) => {
    const hit = pieceAt(slot, q, r);
    if (!hit || hit.kind === 'unit') {
      setActionStatus({ tone: 'notice', message: 'Pick a facility or settlement — units cannot be linked.' });
      return;
    }
    const { picks, refusal } = togglePick(linkPick, { kind: hit.kind, id: hit.id, q, r, slot }, eligiblePair);
    setLinkPick(picks);
    showPicks(picks);
    setActionStatus(refusal ? { tone: 'notice', message: refusal } : null);
  };

  /** Commit the selection. `link_set` is the only thing that actually decides. */
  const commitLink = async () => {
    setLinking(true);
    try {
      const { data, error } = await supabase.rpc('link_set', { p_members: pickMembers(linkPick) });
      if (error) throw error;
      const said = typeof data === 'string' ? data : '';
      if (said && !linkSetSucceeded(said)) {
        setActionStatus({ tone: 'error', message: said });
        return;
      }
      setActionStatus({ tone: 'success', message: said || 'Linked.' });
      await refreshLinks();
      setMode('place');
      setLinkPick([]);
      setLinkHint(null);
    } catch (err) {
      setActionStatus({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setLinking(false);
    }
  };


  // ── Sending resources along a link ──────────────────────────────────────────
  // The point of the whole mechanic: no shipment, no travel time. `link_transfer` owns the rules;
  // everything here just keeps the form from offering a move the server would refuse.
  const [transferFrom, setTransferFrom] = useState<{ kind: string; id: number; label: string } | null>(null);
  const [transferTarget, setTransferTarget] = useState<string | null>(null);
  const [transferResource, setTransferResource] = useState<string | null>(null);
  const [transferAmount, setTransferAmount] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferStatus, setTransferStatus] = useState<PlacementStatus | null>(null);

  /** The row a piece of YOUR OWN is stored in, which is where its resource columns live. */
  const ownRow = useCallback(
    (kind: string, id: number): Record<string, unknown> | undefined => {
      const rows: readonly { global_id?: number | null }[] =
        kind === 'facility' ? own.facilities : kind === 'settlement' ? own.settlements : [];
      return rows.find((x) => x.global_id === id) as Record<string, unknown> | undefined;
    },
    [own],
  );

  /** Name a link member the way the rest of the board names pieces: type and its player-facing number. */
  const memberLabel = useCallback(
    (kind: string, id: number) => {
      const row = boardRows.find((b) => b.kind === kind && b.id === id);
      return row ? `${row.type_key} #${row.type_id}` : `${kind} ${id}`;
    },
    [boardRows],
  );

  /**
   * Where the open transfer could send: every OTHER member of its link.
   *
   * Another nation's piece is included. Since 20261214160000 a cross-nation move is allowed while a
   * trade-link contract is live between the two, and the server asks the contract each time rather
   * than trusting the link row -- which matters, because nothing deletes a link when its contract
   * ends. A foreign target is labelled with its nation so it is never mistaken for one of yours.
   */
  const transferTargets = useMemo(() => {
    if (!transferFrom) return [];
    const link = links.find((l) =>
      l.members.some((m) => m.kind === transferFrom.kind && m.pieceId === transferFrom.id),
    );
    if (!link) return [];
    return link.members
      .filter((m) => !(m.kind === transferFrom.kind && m.pieceId === transferFrom.id))
      .map((m) => {
        const row = boardRows.find((b) => b.kind === m.kind && b.id === m.pieceId);
        const foreign = row && row.nation !== nationId ? ` — Nation ${row.nation}` : '';
        return { key: `${m.kind}:${m.pieceId}`, label: `${memberLabel(m.kind, m.pieceId)}${foreign}` };
      });
  }, [transferFrom, links, boardRows, nationId, memberLabel]);

  // The first target and the first resource are pre-picked by DERIVING them, rather than setting
  // state in an effect -- same reason as everywhere else in this file: that rule is already costing
  // two errors and a third would be mine.
  const effTarget = transferTarget ?? transferTargets[0]?.key ?? null;

  /**
   * What the origin holds that the chosen target can actually store.
   *
   * For a target of your own the row itself says which resource columns it has. For a FOREIGN piece
   * RLS hides the row, so the columns are learned from any piece of yours of the same kind -- all
   * facilities share one table, as do all settlements. With neither available the filter is skipped
   * (null) and the server decides, which beats hiding a move that would have worked.
   */
  const transferStock = useMemo(() => {
    if (!transferFrom || !effTarget) return [];
    const [toKind, toId] = effTarget.split(':');
    const fromRow = ownRow(transferFrom.kind, transferFrom.id);
    const sameKind: readonly { global_id?: number | null }[] =
      toKind === 'facility' ? own.facilities : toKind === 'settlement' ? own.settlements : [];
    const shape =
      (ownRow(toKind, Number(toId)) as Record<string, unknown> | undefined) ??
      (sameKind[0] as Record<string, unknown> | undefined);
    const holds = shape ? resourceColumnsOf(shape, STORED_RESOURCES) : null;
    return transferableStock(storedResources(fromRow, STORED_RESOURCES), holds);
  }, [transferFrom, effTarget, ownRow, own]);

  const effResource = transferResource ?? transferStock[0]?.resource ?? null;
  const transferHeld = transferStock.find((x) => x.resource === effResource)?.amount ?? 0;
  const transferProblem =
    transferStock.length === 0 ? null : transferRefusal(Number(transferAmount), transferHeld);

  const startTransfer = (kind: string, id: number, label: string) => {
    setTransferFrom({ kind, id, label });
    setTransferTarget(null);
    setTransferResource(null);
    setTransferAmount('');
    setTransferStatus(null);
  };

  const closeTransfer = () => {
    setTransferFrom(null);
    setTransferStatus(null);
  };

  const sendTransfer = async () => {
    if (!transferFrom || !effTarget || !effResource) return;
    const [toKind, toId] = effTarget.split(':');
    setTransferBusy(true);
    try {
      const { data, error } = await supabase.rpc('link_transfer', {
        p_from_kind: transferFrom.kind,
        p_from_id: transferFrom.id,
        p_to_kind: toKind,
        p_to_id: Number(toId),
        p_resource: effResource,
        p_amount: Number(transferAmount),
      });
      if (error) throw error;
      const said = typeof data === 'string' ? data : '';
      if (said && !linkTransferSucceeded(said)) {
        setTransferStatus({ tone: 'error', message: said });
        return;
      }
      setTransferStatus({ tone: 'success', message: said || 'Sent.' });
      setTransferAmount('');
      await refresh();
    } catch (err) {
      setTransferStatus({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setTransferBusy(false);
    }
  };

  /** Break the link a piece is in. Refuses contract links server-side, with its own message. */
  const unlinkInspected = async (linkId: number) => {
    setLinking(true);
    try {
      const { data, error } = await supabase.rpc('link_dissolve', { p_link_id: linkId });
      if (error) throw error;
      const said = typeof data === 'string' ? data : '';
      if (said && !linkDissolveSucceeded(said)) {
        setActionStatus({ tone: 'error', message: said });
        return;
      }
      setActionStatus({ tone: 'success', message: said || 'Link broken.' });
      await refreshLinks();
    } catch (err) {
      setActionStatus({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setLinking(false);
    }
  };

  // A pending placement describes ONE chosen piece being placed on a running board. Change the
  // piece, leave placing, or have the board pause under you, and what is drawn no longer says what
  // confirming would do — so it goes. (`shouldDropPending` holds the rule and its tests.)
  useEffect(() => {
    setPending((current) => (shouldDropPending(current, { selectedKey, mode, paused }) ? null : current));
  }, [selectedKey, mode, paused]);

  /**
   * The pieces each tile DRAWS: every placed piece, plus the one being placed.
   *
   * Deliberately separate from `liveBySlot`, which is what the rules read. The pending piece must
   * not count as occupying its cell — `placementIntent` reads `liveBySlot` and would refuse the
   * placement as blocked by the player's own preview — and `pieceAt` must not offer to identify a
   * piece that does not exist yet.
   */
  const drawnBySlot = useMemo(() => {
    if (!pending) return liveBySlot;
    const copy = liveBySlot.map((pieces) => pieces);
    const slot = pending.slot;
    if (slot < 0 || slot >= copy.length) return liveBySlot;
    const ghost = pendingLivePiece(pending, nationId ?? null, facing);
    copy[slot] = [...copy[slot], { ...ghost, color: pieceColor(ghost.nationId, chosenColors) }];
    return copy;
  }, [liveBySlot, pending, nationId, facing, chosenColors]);

  /**
   * Place the selected piece on the clicked cell.
   *
   * The decision is `placementIntent()`'s — it runs the shared rules in
   * `src/lib/placement.ts` FIRST and only then yields RPC arguments, because the server
   * cannot see terrain or territory (the database holds no terrain at all). This function
   * is just the I/O: issue the call, then show what came back. The server still has the
   * last word on ownership and structure-vs-structure occupancy, and its answer is
   * classified by `classifyRpcMessage`, so a `NOTICE:` reads as a refusal, not a failure.
   */
  /**
   * The first click of a placement: put the piece ON the board, pending confirmation.
   *
   * Validated HERE rather than only on confirm, so an illegal cell is refused the moment it is
   * clicked, exactly as it was when the click wrote the row. Standing a piece somewhere it cannot
   * go, letting the player turn it to taste and only then refusing it, would be worse than the
   * behaviour this replaces.
   *
   * A second click while a placement is pending MOVES it — no separate mode, because nothing else
   * on the board is waiting for that click (`pendingPlacement.ts`).
   */
  const previewPlacement = (slot: number, q: number, r: number) => {
    if (placing) return;
    const intent = placementIntent({
      piece: selected,
      nationId,
      slot,
      planets: dbPlanets,
      q,
      r,
      map: maps[slot],
      pieces: liveBySlot[slot] ?? [],
      facing,
      cellOwner: cellOwnerFor(slot),
    });
    if (!intent.ok) {
      setStatus(intent.status);
      return;
    }
    const hint = linkHintFor(slot, q, r);
    setLinkHint({ slot, cells: hint.highlight, atCapacity: hint.atCapacity });
    // A full link is worth saying out loud; having nothing to link to is not, since most placements
    // are nowhere near another piece and a notice every time would be noise.
    setStatus(hint.atCapacity ? { tone: 'notice', message: hint.refusal ?? '' } : null);
    setPending((current) =>
      current ? movePlacement(current, slot, q, r) : selected ? beginPlacement(selected, slot, q, r) : null,
    );
  };

  /** Commit the pending placement — the one write in the whole flow. */
  const confirmPlacement = () => {
    if (!pending) return;
    void placeSelected(pending.slot, pending.q, pending.r);
  };

  const placeSelected = async (slot: number, q: number, r: number) => {
    if (placing) return;
    if (paused) {
      setStatus({ tone: 'notice', message: PAUSED_NOTICE });
      return;
    }
    const intent = placementIntent({
      piece: selected,
      nationId,
      slot,
      planets: dbPlanets,
      q,
      r,
      map: maps[slot],
      pieces: liveBySlot[slot] ?? [],
      facing,
      cellOwner: cellOwnerFor(slot),
    });
    if (!intent.ok) {
      setStatus(intent.status);
      return;
    }

    setPlacing(true);
    try {
      const { data, error } = await supabase.rpc('place_piece', intent.args);
      const result = statusFromRpc(data, error);
      setStatus(result);
      // Clear the selection only on a real placement: after a refusal the same piece is
      // still unplaced and the player almost certainly wants to try another cell.
      if (result.tone === 'success') {
        setPending(null);
        setSelectedKey(null);
        // Show it NOW. The realtime subscription is supposed to bring this row back on its own,
        // but a piece the player just placed must not wait on a WAL round-trip — and in practice
        // the facilities subscription was not delivering, so a placed piece stayed invisible until
        // the board was remounted. Refetching here makes the write path self-sufficient: realtime
        // remains what tells this client about OTHER people's changes.
        await refresh();
      }
    } catch (err) {
      setStatus({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setPlacing(false);
    }
  };

  /**
   * Ship mode is two clicks with the same handler: the FIRST picks the structure to ship from, the
   * SECOND picks where it goes. Which one a click means is decided by whether an origin has been
   * chosen yet, so the player never has to tell the board which step they are on.
   */
  const handleShipClick = (slot: number | null, q: number, r: number) => {
    if (!shipOrigin) {
      const here = slot === null ? undefined : (liveBySlot[slot] ?? []).find(
        (p) => p.kind !== 'unit' && p.nationId === nationId && p.q === q && p.r === r,
      );
      if (!here) {
        setShipStatus({ tone: 'notice', message: 'Click one of your own facilities or settlements to ship from.' });
        return;
      }
      const row = boardRows.find((b) => b.kind === here.kind && b.id === here.globalId) ?? null;
      setShipOrigin(row);
      // Pick the carrier for the player when one is standing by: the route starts where the carrier
      // stands, so it has to be known before any destination can be offered.
      const nearby = row
        ? adjacentCarriers({ planetId: row.planet_id, q: row.q ?? 0, r: row.r ?? 0 }, boardRows, nationId, carrierTypes)
        : [];
      setShipCarrierId(nearby[0]?.id ?? null);
      setShipStatus(null);
      return;
    }

    const offer = shipOfferFor(slot, q, r);
    if (!offer) {
      setShipStatus({ tone: 'notice', message: 'Choose a carrier first — the route starts where it is standing.' });
      return;
    }
    showOffer(offer, { slot, q, r });
  };

  /**
   * The offer for sending the chosen carrier to a clicked place — a planet cell (`slot`), or open
   * space between the planets (`slot` null). Null without a placed carrier.
   *
   * The route starts at the CARRIER, not the warehouse — the truck is the thing that moves, and the
   * warehouse only has to be next to it to hand the cargo over.
   */
  const shipOfferFor = (slot: number | null, q: number, r: number): RouteOffer | null => {
    const carrier = boardRows.find((b) => b.kind === 'unit' && b.id === shipCarrierId);
    if (!carrier || carrier.q === null || carrier.r === null) return null;
    return routeOffer({
      shipment: { key: 'new', shipmentId: -1, unitId: shipCarrierId, unitType: null,
                  phase: 'held', cargoLabel: '', destination: null, route: null, departedAt: null },
      nationId, origin: { planetId: carrier.planet_id, q: carrier.q, r: carrier.r },
      slot: slot ?? -1, q, r, inSpace: slot === null, planets: dbPlanets,
      map: slot === null ? null : maps[slot] ?? null, domain: domainFor(carrier.type_key), tuning: DEFAULT_TUNING,
      pieces: boardRows, speed: speedFor(carrier.type_key), intervalMs: clock.intervalMs,
      cross: crossFor(carrier.type_key), airborne: airborneNow(carrier, gameNow()),
    });
  };

  /** Put an offer on screen — where it goes, in words, and the routes to choose from — or its refusal. */
  const showOffer = (offer: RouteOffer, target: { slot: number | null; q: number; r: number }) => {
    if (!offer.ok) { setShipStatus(offer.status); return; }
    setShipDest(offer.destination);
    // The building it will be parked NEXT TO, which is what the player meant by clicking one —
    // a route ends beside a building, never on it, so naming only what stands ON the end cell
    // announced "open ground" for a delivery to a factory (founder, 2026-11-29).
    const named =
      offer.beside ??
      adjacentStructure(boardRows, offer.destination.planetId, { q: offer.destination.q, r: offer.destination.r });
    setShipDestNote(
      besideNote(named) ??
        (offer.destination.planetId === null
          ? 'open space, between the planets'
          : `open ground on ${planetNameOf(offer.destination.planetId)}`),
    );
    setShipChoices(offer.choices);
    setShipChoice(0);
    setShipTarget(target);
    setShipStatus(null);
  };

  const handleMoveClick = (slot: number | null, q: number, r: number) => {
    if (!moveUnit) {
      // Matched where the unit is DRAWN, so a truck can be picked up mid-road to re-route it.
      const hit = slot === null ? spacePieceAt(q, r) : pieceAt(slot, q, r);
      if (!hit || hit.kind !== 'unit' || hit.nation !== nationId) {
        setShipStatus({ tone: 'notice', message: 'Click one of your own units to move it.' });
        return;
      }
      setMoveUnit(hit);
      setShipDest(null); setShipChoices([]); setShipChoice(null); setShipStatus(null);
      return;
    }

    const offer = moveOfferFor(slot, q, r);
    if (offer) showOffer(offer, { slot, q, r });
  };

  /** The offer for moving the picked-up unit to a clicked place (`slot` null: open space). */
  const moveOfferFor = (slot: number | null, q: number, r: number): RouteOffer | null => {
    if (!moveUnit) return null;
    // Re-routed from where it HAS GOT TO, not from where it set off: `standingAt` reads the unit's
    // own route — which the board now carries for every unit of yours, not only carriers — so a
    // truck half-way down a road, and a craft half-way between two planets, both start from there.
    const from = standingAt(moveUnit, gameNow());

    return routeOffer({
      shipment: { key: 'move', shipmentId: -1, unitId: moveUnit.id, unitType: moveUnit.type_key,
                  phase: 'held', cargoLabel: '', destination: null, route: null, departedAt: null },
      nationId, origin: from, slot: slot ?? -1, q, r, inSpace: slot === null, planets: dbPlanets,
      map: slot === null ? null : maps[slot] ?? null, domain: domainFor(moveUnit.type_key), tuning: DEFAULT_TUNING,
      pieces: boardRows, speed: speedFor(moveUnit.type_key), intervalMs: clock.intervalMs,
      cross: crossFor(moveUnit.type_key), airborne: airborneNow(moveUnit, gameNow()),
    });
  };

  /**
   * The route to send: the one chosen — or, for a FLIGHT, the same trip planned again right now. The
   * planets kept turning while it was on offer, and its take-off and landing have to meet them where
   * they are when it actually leaves. Null (with the reason shown) when it can no longer be flown.
   */
  const routeToSend = (offerFor: (slot: number | null, q: number, r: number) => RouteOffer | null) => {
    if (!shipDest || shipChoice === null) return null;
    const chosen = shipChoices[shipChoice];
    if (!chosen) return null;
    // ONLY a flight is re-planned. A trip across one planet must be sent exactly as chosen: the
    // player may have picked the second or third route on offer, and re-planning would quietly
    // send the cheapest instead. (Every route carries steps now, so "has steps" no longer tells
    // a flight from a local trip — ask `leavesPlanet`.)
    const isFlight = !!chosen.steps && leavesPlanet(chosen.steps);
    if (!isFlight || !shipTarget) return { chosen, dest: shipDest };
    const fresh = offerFor(shipTarget.slot, shipTarget.q, shipTarget.r);
    if (!fresh) return null;
    if (!fresh.ok) { setShipStatus(fresh.status); return null; }
    return { chosen: fresh.choices[0], dest: fresh.destination };
  };

  const sendMove = async () => {
    if (!moveUnit) return;
    if (paused) {
      setShipStatus({ tone: 'notice', message: PAUSED_NOTICE });
      return;
    }
    const plan = routeToSend(moveOfferFor);
    if (!plan) return;
    const { chosen, dest } = plan;
    const from: RouteCell = {
      planetId: chosen.steps ? chosen.steps[0].p : moveUnit.planet_id,
      q: chosen.cells[0].q, r: chosen.cells[0].r,
    };
    const args = routeShipmentArgs(moveUnit.id, from, dest, chosen, null);

    setShipping(true);
    try {
      const moved = await supabase.rpc('route_unit', {
        p_unit_id: moveUnit.id,
        p_origin_planet_id: args.p_origin_planet_id,
        p_origin_q: args.p_origin_q,
        p_origin_r: args.p_origin_r,
        p_dest_planet_id: args.p_dest_planet_id,
        p_dest_q: args.p_dest_q,
        p_dest_r: args.p_dest_r,
        p_route: args.p_route,
        p_intervals: args.p_intervals,
      });
      const moveStatus = statusFromRpc(moved.data, moved.error);
      if (moveStatus.tone === 'error') { setShipStatus(moveStatus); return; }

      // Cargo aboard follows the carrier down the same cells — one journey, not two.
      const carried = (worldShipments ?? []).find(
        (w) => w.unit_id === moveUnit.id && Array.isArray(w.route) && w.departed_at,
      );
      if (carried) {
        await supabase.rpc(
          'route_shipment',
          routeShipmentArgs(carried.shipment_id, from, dest, chosen, carried.destination_nation) as unknown as Record<string, unknown>,
        );
      }

      setShipStatus(moveStatus);
      await refresh();
      resetShip();
    } catch (err) {
      setShipStatus({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setShipping(false);
    }
  };

  const sendShipment = async () => {
    const carrier = boardRows.find((b) => b.kind === 'unit' && b.id === shipCarrierId);
    if (!shipOrigin || !carrier) return;
    if (paused) {
      setShipStatus({ tone: 'notice', message: PAUSED_NOTICE });
      return;
    }
    // Before anything leaves the store: a flight that can no longer be flown sends nothing.
    const plan = routeToSend(shipOfferFor);
    if (!plan) return;
    const { chosen, dest } = plan;
    const from: RouteCell = { planetId: carrier.planet_id, q: carrier.q ?? 0, r: carrier.r ?? 0 };

    setShipping(true);
    try {
      // TWO calls, deliberately not one: `create_shipment` takes the cargo out of the structure and
      // mints the shipment, `route_shipment` gives it a destination and starts the clock. If the
      // second fails the first is not undone — which leaves a shipment holding cargo with nowhere
      // to go, a legal state the player can route later rather than a broken one.
      const lines = shipCargo.filter(cargoLineReady);
      if (lines.length === 0) return;
      const [first, ...rest] = lines;

      // create_shipment and add_shipment_resource find pieces by their PER-TYPE number, not the
      // board id. Sending the board id is what produced "Unit ID 13 (Truck) not found" — and the
      // factory id was the board id too, so the cargo would have come from the wrong factory.
      const originTypeId = ownTypeId(shipOrigin.kind, shipOrigin.id, own);
      const carrierTypeId = ownTypeId('unit', carrier.id, own);
      if (originTypeId === null || carrierTypeId === null) {
        setShipStatus({ tone: 'error', message: 'That structure or carrier is not in your nation’s records yet — refresh and try again.' });
        return;
      }

      const created = await supabase.rpc('create_shipment', {
        p_resource: first.resource,
        p_amount: Number(first.amount),
        p_origin_id: originTypeId,
        p_origin_type: shipOrigin.type_key,
        p_origin_nation: nationId,
        p_unit_id: carrierTypeId,
        p_unit_type: carrier.type_key,
        // In words, never a cell — the dashboard shows this text to the player.
        p_destination: shipDestNote ?? 'open ground',
        p_notes: '',
      });
      const createStatus = statusFromRpc(created.data, created.error);
      if (createStatus.tone === 'error') { setShipStatus(createStatus); return; }

      const shipmentId = parseShipmentId(typeof created.data === 'string' ? created.data : null);
      if (shipmentId === null) {
        setShipStatus({ tone: 'error', message: 'The shipment was created but its id could not be read, so it was not routed. Find it in Shipments and route it from there.' });
        return;
      }

      // A shipment can carry several resources. `create_shipment` mints it with the first line;
      // `add_shipment_resource` loads each remaining one out of the same structure. A line that
      // fails (not enough in store) is reported and the rest still go — the cargo already aboard is
      // real, and silently discarding it would be worse than an honest partial load.
      const failed: string[] = [];
      for (const line of rest) {
        const added = await supabase.rpc('add_shipment_resource', {
          p_shipment_id: shipmentId,
          p_resource: line.resource,
          p_amount: Number(line.amount),
          p_origin_id: originTypeId,
          p_origin_type: shipOrigin.type_key,
        });
        if (statusFromRpc(added.data, added.error).tone === 'error') failed.push(line.resource);
      }

      const routed = await supabase.rpc(
        'route_shipment',
        routeShipmentArgs(shipmentId, from, dest, chosen, null) as unknown as Record<string, unknown>,
      );
      const routeStatus = statusFromRpc(routed.data, routed.error);
      setShipStatus(
        failed.length > 0 && routeStatus.tone !== 'error'
          ? { tone: 'notice', message: `${routeStatus.message} — but ${failed.join(', ')} could not be loaded.` }
          : routeStatus,
      );
      if (routeStatus.tone !== 'error') {
        await refresh();
        resetShip();
      }
    } catch (err) {
      setShipStatus({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setShipping(false);
    }
  };

  // ── Piece card: click a piece to name it and see what it is doing ─────────────────────────
  const [inspected, setInspected] = useState<{ kind: string; id: number } | null>(null);
  // Statuses are time-based (a truck arrives), so the open card re-reads the clock each second.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    if (!inspected) return;
    const id = setInterval(() => setNowTick(gameNow()), 1000);
    return () => clearInterval(id);
  }, [inspected]);
  const inspectedRow = inspected
    ? boardRows.find((b) => b.kind === inspected.kind && b.id === inspected.id) ?? null
    : null;
  /**
   * Where the inspected piece is standing: slot and planet-local cell.
   *
   * `inspected` carries only kind and id, but linking starts FROM a position -- the chooser has to
   * know which cell to grow the selection out of. Taken from the live list rather than the board row,
   * since that is the same list the chooser's eligibility test reads.
   */
  // Plain derived value, not a useMemo: a loop with an early return cannot be memoized by the React
  // compiler, and the list is a couple of dozen pieces -- cheaper to recompute than to argue with.
  const inspectedCell =
    (inspected
      ? liveBySlot
          .flatMap((list, slot) => (list ?? []).map((pc) => ({ slot, q: pc.q, r: pc.r, kind: pc.kind, id: pc.globalId })))
          .find((c) => c.kind === inspected.kind && c.id === inspected.id)
      : undefined) ?? null;
  const report = useMemo(
    () =>
      inspectedRow
        ? pieceReport({
            piece: inspectedRow,
            nationId,
            own,
            facilityTypes: facilityTypes ?? [],
            unitTypes: unitTypes ?? [],
            worldShipments: worldShipments ?? [],
            pieces: boardRows,
            planets: dbPlanets,
            resourceNames: STORED_RESOURCES,
            nowInterval: nowTick,
          })
        : null,
    [inspectedRow, nationId, own, facilityTypes, unitTypes, worldShipments, boardRows, dbPlanets, nowTick, clock.interval, clock.intervalMs],
  );

  /**
   * The route the INSPECTED piece is on, drawn so "where is this going?" is answered by the board
   * and not only by the card: cells for a trip across one planet, frame-tagged steps for a flight.
   * A held (paused) route is drawn too — it is still the plan, merely stopped.
   */
  const inspectedRoute = useMemo((): { slot: number; cells: Axial[]; ends?: LiftEnds } | { steps: RouteStep[] } | null => {
    if (!inspectedRow || inspectedRow.kind !== 'unit') return null;
    const held = heldRoute(inspectedRow);
    const steps: RouteStep[] | null =
      held ?? crossJourneyOf(inspectedRow, inspectedRow.planet_id)?.steps ?? null;
    if (steps && leavesPlanet(steps)) return { steps };
    const planetId = steps ? steps[0].p : inspectedRow.planet_id;

    let cells: Axial[] | null = steps ? steps.map((x) => ({ q: x.q, r: x.r })) : null;
    // Which ends of the DRAWN stretch touch the ground. A held route says so itself; the road
    // ahead of a flyer already under way begins in mid-air, and drawing it climbing out of the
    // ground under the craft is how line and craft came to disagree.
    let ends: LiftEnds | undefined = steps ? liftEnds(steps) : undefined;
    if (!steps && inspectedRow.planet_id) {
      // A trip across one planet: show the road AHEAD, not the whole route. A unit that has
      // arrived keeps its route until the sweep clears it, and a unit stopped short keeps the
      // part it has already driven — both used to be drawn as if still to come.
      const journey = journeyOf(inspectedRow, inspectedRow.planet_id);
      if (journey && inspectedRow.q !== null && inspectedRow.r !== null) {
        const at = drawnIndex(journey, { q: inspectedRow.q, r: inspectedRow.r }, gameNow(), routeCosts(inspectedRow, journey.cells));
        cells = at === null ? null : journey.cells.slice(at);
        if (at !== null) ends = { climb: at === 0 && !journey.fromAir, descend: !journey.toAir };
      }
    }
    if (!cells || cells.length < 2 || planetId === null) return null;
    const slot = slotOfPlanet.get(planetId);
    return slot === undefined ? null : { slot, cells, ends };
    // `nowTick` keeps the road ahead shortening as the unit drives it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inspectedRow, slotOfPlanet, nowTick, gameNow]);

  /**
   * The flight to DRAW as a track: the route on offer, or the one the inspected craft is on.
   *
   * Each is a journey over a stretch of the interval counter, drawn at the game time it is at now:
   * a craft already flying shows only the road AHEAD, while a route being OFFERED or HELD is timed
   * as if it set off now — which is what sending or resuming it will do — so all of it is ahead.
   */
  const previewFlight = useMemo((): { journey: CrossJourney; now: number } | null => {
    const now = gameNow();
    if (flightSteps && shipChoice !== null) {
      const intervals = shipChoices[shipChoice]?.intervals ?? 0;
      return { journey: { steps: flightSteps, departedInterval: now, arrivesInterval: now + intervals }, now };
    }
    if (!inspectedRoute || !('steps' in inspectedRoute)) return null;
    const live = inspectedRow ? crossJourneyOf(inspectedRow, inspectedRow.planet_id) : null;
    // Once a flight's arrival has passed there is nothing ahead, so nothing is drawn — the row
    // keeps its route until the sweep tidies it away.
    if (live) return { journey: live, now };
    // Held: no clock of its own, so show what resuming it would fly, from where it is holding.
    const steps = inspectedRoute.steps;
    const ctx = crossFor(inspectedRow?.type_key ?? null)?.ctx ?? null;
    const cost = ctx ? flightCost(stepPosition(steps[0]), stepPosition(steps[steps.length - 1]), ctx) : steps.length - 1;
    const intervals = cost / speedFor(inspectedRow?.type_key ?? null);
    return { journey: { steps, departedInterval: now, arrivesInterval: now + intervals }, now };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flightSteps, shipChoice, shipChoices, inspectedRoute, inspectedRow, gameNow, speedFor, nowTick]);

  /**
   * How high the previewed route should arc: the cruise of whatever is making the trip, so the
   * line is the path that piece will fly. Zero for anything that travels on the ground, which
   * leaves a truck's road exactly as it was.
   */
  const routePreviewCruise = useMemo(() => {
    const travellerType = moveUnit
      ? moveUnit.type_key
      : shipCarrierId !== null
        ? boardRows.find((b) => b.kind === 'unit' && b.id === shipCarrierId)?.type_key ?? null
        : inspectedRow?.kind === 'unit'
          ? inspectedRow.type_key
          : null;
    return isFlying(domainFor(travellerType)) ? AIR_CRUISE_ALTITUDE : 0;
  }, [moveUnit, shipCarrierId, boardRows, inspectedRow, domainFor]);

  // ── Actions on the card: ship from here, switch it on or off ───────────────────────────────
  const [acting, setActing] = useState(false);
  const [actionStatus, setActionStatus] = useState<PlacementStatus | null>(null);

  /** The card's "Create shipment": start the ship flow from this building, carrier pre-picked. */
  const startShipFrom = (row: BoardPieceRow) => {
    resetShip();
    setMode('ship');
    setShipOrigin(row);
    const nearby = adjacentCarriers(
      { planetId: row.planet_id, q: row.q ?? 0, r: row.r ?? 0 }, boardRows, nationId, carrierTypes,
    );
    setShipCarrierId(nearby[0]?.id ?? null);
  };

  /** The card's Enable / Disable — the Economy tab's exact logic (`toggleFacility`). */
  const toggleInspected = async (row: BoardPieceRow) => {
    const facility = own.facilities.find((f) => f.global_id === row.id);
    if (!facility) return;
    setActing(true);
    try {
      const problem = await toggleFacility(facility, facilityTypes ?? [], own.units);
      if (problem) {
        setActionStatus({ tone: 'error', message: problem });
      } else {
        setActionStatus({ tone: 'success', message: facility.is_active ? 'Switched off.' : 'Switched on.' });
        await refresh();
      }
    } catch (err) {
      setActionStatus({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setActing(false);
    }
  };

  /**
   * The card's "Pause": stop this unit where it has got to, KEEPING the rest of its route.
   *
   * The server is told how far along it is, not where it is — it reads the cell out of the route it
   * already holds (`pause_journey`), so a pause can only ever stop a unit somewhere it was going.
   * Only the client can say how far: the step reached is spread by terrain cost, which the database
   * cannot price — the same division of labour as the client-computed arrival time.
   */
  const pauseInspected = async (row: BoardPieceRow) => {
    const index = stepReached(row, gameNow());
    if (index === null || index < 0) {
      setActionStatus({ tone: 'notice', message: 'It is not on its way anywhere.' });
      return;
    }
    setActing(true);
    try {
      const res = await supabase.rpc('pause_journey', { p_unit_id: row.id, p_index: index });
      const outcome = statusFromRpc(res.data, res.error);
      setActionStatus(outcome.tone === 'error' ? outcome : { tone: 'success', message: 'Paused. It will wait here until you resume it.' });
      if (outcome.tone !== 'error') await refresh();
    } catch (err) {
      setActionStatus({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setActing(false);
    }
  };

  /** The card's "Resume": set a paused unit going again, on a fresh clock for what is left. */
  const resumeInspected = async (row: BoardPieceRow) => {
    const held = heldRoute(row);
    if (!held) return;
    // What is left costs what it was priced at: a flight is the straight-line distance from where
    // it is being held to where it is going (its waypoints are not corners, so counting them would
    // charge for the wrong thing), terrain cost for a trip across one planet.
    const first = held[0];
    const last = held[held.length - 1];
    const crossesFrames = leavesPlanet(held) || first.p === null;
    const ctx = crossFor(row.type_key)?.ctx ?? null;
    const costs = crossesFrames ? null : routeCosts(row, held.map((x) => ({ q: x.q, r: x.r })));
    const cost = costs
      ? costs[costs.length - 1]
      : crossesFrames && ctx
        ? flightCost(stepPosition(first), stepPosition(last), ctx)
        : held.length - 1;
    const intervals = cost / speedFor(row.type_key);
    setActing(true);
    try {
      const res = await supabase.rpc('resume_journey', {
        p_unit_id: row.id,
        p_intervals: intervals,
      });
      const outcome = statusFromRpc(res.data, res.error);
      setActionStatus(outcome.tone === 'error' ? outcome : { tone: 'success', message: 'On its way again.' });
      if (outcome.tone !== 'error') await refresh();
    } catch (err) {
      setActionStatus({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setActing(false);
    }
  };

  /** The card's "Move / re-route": pick up this unit, then click where it should go. */
  /**
   * HOST verbs. The server is the real gate (`place_piece` skips its ownership check for
   * `is_admin()`; `unplace_piece` refuses anyone else outright) — these just drive it.
   *
   * Rotating and moving both go through place_piece, which is why neither needed a migration:
   * re-placing a piece on its own cell with a new facing IS a rotation, and the function already
   * excludes the piece being moved from its own occupancy check.
   */
  const adminRotate = async (row: BoardPieceRow) => {
    if (placing || row.planet_id === null || row.q === null || row.r === null) return;
    setPlacing(true);
    try {
      const { data, error } = await supabase.rpc('place_piece', {
        p_kind: row.kind,
        p_id: row.id,
        p_planet_id: row.planet_id,
        p_q: row.q,
        p_r: row.r,
        p_layer: row.layer ?? 0,
        p_facing: nextFacingOf(row.facing),
      });
      setActionStatus(statusFromRpc(data, error));
      await refresh();
    } finally {
      setPlacing(false);
    }
  };

  const adminUnplace = async (row: BoardPieceRow) => {
    if (placing) return;
    setPlacing(true);
    try {
      const { data, error } = await supabase.rpc('unplace_piece', { p_kind: row.kind, p_id: row.id });
      const result = statusFromRpc(data, error);
      setActionStatus(result);
      // Only drop the card when it actually came off: after a refusal the piece is still there
      // and its card should stay, carrying the reason.
      if (result.tone === 'success') setInspected(null);
      await refresh();
    } finally {
      setPlacing(false);
    }
  };

  const startAdminMove = (row: BoardPieceRow) => {
    resetShip();
    setMode('adminMove');
    setAdminMoveRow(row);
    setActionStatus({ tone: 'notice', message: 'Click the cell to move this piece to.' });
  };

  /** The second half of an admin move: the cell click that says where. */
  const adminMoveTo = async (slot: number, q: number, r: number) => {
    const row = adminMoveRow;
    if (!row || placing) return;
    const planet = planetForSlot(dbPlanets, slot);
    if (!planet) {
      setActionStatus({ tone: 'notice', message: 'That tile has no planet row in the database.' });
      return;
    }
    setPlacing(true);
    try {
      const { data, error } = await supabase.rpc('place_piece', {
        p_kind: row.kind,
        p_id: row.id,
        p_planet_id: planet.planet_id,
        p_q: q,
        p_r: r,
        p_layer: layerAt(maps[slot], q, r),
        // A structure keeps the facing it already had; a unit stores none.
        p_facing: row.kind === 'unit' ? 0 : facingOf(row.facing),
      });
      const result = statusFromRpc(data, error);
      setActionStatus(result);
      if (result.tone === 'success') {
        setMode('place');
        setAdminMoveRow(null);
      }
      await refresh();
    } finally {
      setPlacing(false);
    }
  };

  const startMove = (row: BoardPieceRow) => {
    resetShip();
    setMode('move');
    setMoveUnit(row);
  };

  /** Where a unit stands for delivery — only when PARKED; null while it is driving. */
  const parkedAt = (row: BoardPieceRow): Axial | null => {
    if (row.q === null || row.r === null) return null;
    const journey = journeyOf(row, row.planet_id ?? '');
    if (!journey) return { q: row.q, r: row.r };
    const place = journeyPlacement(journey, { q: row.q, r: row.r }, gameNow());
    return place.moving ? null : place.cell;
  };
  /** A carrier's own cargo — complete_shipment only lets the nation that owns a shipment unload it. */
  const ownCargoShipments = (row: BoardPieceRow) =>
    (worldShipments ?? []).filter((w) => w.unit_id === row.id && w.origin_nation === nationId);
  const targetsFor = (row: BoardPieceRow) => {
    const at = parkedAt(row);
    return at ? deliveryTargets(row, at, boardRows, carrierTypes) : [];
  };
  const targetLabel = (t: BoardPieceRow) =>
    `${t.type_key} #${t.type_id}${t.nation === nationId ? '' : ` — Nation ${t.nation}`}${t.kind === 'unit' ? ' (transfer)' : ''}`;

  /** The card's "Deliver": the whole load pre-filled, and the first neighbour pre-picked. */
  const startDeliver = (row: BoardPieceRow) => {
    resetShip();
    setDeliverUnit(row);
    setShipCargo(cargoOf(ownCargoShipments(row)).map((s) => ({ resource: s.resource, amount: String(s.amount) })));
    const first = targetsFor(row)[0];
    setDeliverTarget(first ? `${first.kind}:${first.id}` : null);
  };

  /**
   * Unload the carrier into the chosen neighbour. With `contractId`, the same unload goes through
   * `deliver_for_contract`, which performs the physical delivery and THEN credits that contract's
   * open dues oldest-first. Without it, a plain `complete_shipment` — shipping to a nation you owe
   * is not by itself a payment, and only the sender knows which it was.
   */
  const sendDelivery = async (contractId?: number) => {
    if (!deliverUnit) return;
    if (paused) {
      setShipStatus({ tone: 'notice', message: PAUSED_NOTICE });
      return;
    }
    const target = targetsFor(deliverUnit).find((t) => `${t.kind}:${t.id}` === deliverTarget);
    if (!target) {
      setShipStatus({ tone: 'notice', message: 'That is no longer next to it — pick again.' });
      return;
    }
    const plan = deliveryCalls(
      ownCargoShipments(deliverUnit),
      shipCargo.filter(cargoLineReady).map((l) => ({ resource: l.resource, amount: Number(l.amount) })),
      target,
    );
    if (!plan.ok) {
      setShipStatus({ tone: 'notice', message: plan.message });
      return;
    }
    setShipping(true);
    try {
      // complete_shipment: into a building or town when the target is one, a TRANSFER when it is a
      // carrier, and international whenever the target's nation is not yours — one verb for all three.
      for (const args of plan.calls) {
        const res = contractId == null
          ? await supabase.rpc('complete_shipment', args as unknown as Record<string, unknown>)
          : await supabase.rpc('deliver_for_contract', { ...args, p_contract_id: contractId } as unknown as Record<string, unknown>);
        const outcome = statusFromRpc(res.data, res.error);
        if (outcome.tone === 'error') {
          setShipStatus(outcome);
          await refresh();
          return;
        }
      }
      const done = targetLabel(target);
      await refresh();
      resetShip();
      setActionStatus({
        tone: 'success',
        message: contractId == null
          ? `Delivered to ${done}.`
          : `Delivered to ${done} and credited contract #${contractId}.`,
      });
    } catch (err) {
      setShipStatus({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setShipping(false);
    }
  };

  /**
   * The contract debts this delivery would pay off, or null. Cheap enough to recompute each render:
   * a filter over the nation's own open dues. Null keeps the panel on its single plain Deliver
   * button, so the choice only appears when there is genuinely a choice to make.
   */
  const deliverSettle = (() => {
    if (!deliverUnit || !deliverTarget) return null;
    const t = targetsFor(deliverUnit).find((x) => `${x.kind}:${x.id}` === deliverTarget);
    if (!t?.nation) return null;
    const lines = shipCargo
      .filter(cargoLineReady)
      .map((l) => ({ resource: l.resource, amount: Number(l.amount) }));
    const choice = deliveryChoiceForLines(contractDues ?? [], lines, t.nation, nationId);
    return choice.canSettle ? choice : null;
  })();

  // A paused game offers NOTHING to do. The card still names the piece and reports what it holds —
  // looking is the whole point of a pause — but every verb is withheld rather than offered and
  // refused (founder, 2026-11-29). The server refuses them too, whatever the board shows.
  const inspectorActions: InspectorAction[] = [];
  if (paused) {
    // deliberately empty
  } else if (inspectedRow && inspectedRow.nation === nationId && inspectedRow.kind !== 'unit') {
    const target = inspectedRow;
    inspectorActions.push({ key: 'ship', label: 'Create shipment', onClick: () => startShipFrom(target) });
    // Linking: one verb to start picking, or to break the link this piece is already in. The count
    // and the members are shown ON THE BOARD (the line and the glow), not as badges on this card --
    // the cards were getting busy and a link is a thing between cells, not a property of one.
    const inLink = linkOf(target.kind, target.id);
    if (mode !== 'link') {
      if (inLink) {
        // The reason links exist: move goods with no shipment and no travel time.
        inspectorActions.push({
          key: 'link-send',
          label: 'Send resources',
          onClick: () => startTransfer(target.kind, target.id, `${target.type_key} #${target.type_id}`),
        });
        inspectorActions.push({
          key: 'unlink',
          label: `Break link of ${inLink.memberCount}`,
          disabled: linking,
          onClick: () => void unlinkInspected(inLink.id),
        });
      } else if (inspectedCell) {
        const spot = inspectedCell;
        inspectorActions.push({
          key: 'link',
          label: 'Link to a neighbour',
          onClick: () => startLinkFrom(target, spot.slot, spot.q, spot.r),
        });
      }
    }
    const facility = target.kind === 'facility' ? own.facilities.find((f) => f.global_id === target.id) : undefined;
    if (facility) {
      inspectorActions.push({
        key: 'toggle',
        label: facility.is_active ? 'Disable' : 'Enable',
        onClick: () => void toggleInspected(target),
      });
    }
  }
  if (!paused && mode === 'link') {
    inspectorActions.push({
      key: 'link-confirm',
      label: pickLabel(linkPick),
      disabled: linking || !pickIsLinkable(linkPick),
      onClick: () => void commitLink(),
    });
    inspectorActions.push({ key: 'link-cancel', label: 'Cancel', onClick: cancelLink });
  }
  if (!paused && inspectedRow && inspectedRow.nation === nationId && inspectedRow.kind === 'unit') {
    const unit = inspectedRow;
    inspectorActions.push({ key: 'move', label: 'Move / re-route', onClick: () => startMove(unit) });
    // Pause while it is on its way; Resume once it is being held. A journey you can stop is a
    // journey you can change your mind about (founder, 2026-11-29).
    if (stepReached(unit, nowTick) !== null) {
      inspectorActions.push({ key: 'pause', label: 'Pause', onClick: () => void pauseInspected(unit) });
    } else if (heldRoute(unit)) {
      inspectorActions.push({ key: 'resume', label: 'Resume', onClick: () => void resumeInspected(unit) });
    }
    // Deliver appears only when there is something aboard AND someone next door to take it.
    if (cargoOf(ownCargoShipments(unit)).length > 0 && targetsFor(unit).length > 0) {
      inspectorActions.push({ key: 'deliver', label: 'Deliver', onClick: () => startDeliver(unit) });
    }
  }

  // HOST verbs, appended after the player's own. Deliberately OUTSIDE the `paused` guard above:
  // players lose every verb while the clock is stopped, but pausing to correct the board is
  // exactly when the host needs these (see `adminVerbsFor`).
  if (inspectedRow) {
    const row = inspectedRow;
    const run: Record<AdminVerb, () => void> = {
      rotate: () => void adminRotate(row),
      move: () => startAdminMove(row),
      unplace: () => void adminUnplace(row),
    };
    for (const verb of adminVerbsFor({ role: profile?.role, piece: row, paused })) {
      inspectorActions.push({
        key: `admin-${verb}`,
        label: ADMIN_LABEL[verb],
        onClick: run[verb],
        disabled: placing,
      });
    }
  }

  const handleCellClick = (slot: number, q: number, r: number, clicks = 1) => {
    // DOUBLE-CLICK A PLANET to go and look at it: frame that planet and put the orbit centre on it,
    // so one drag swings the camera overhead. Getting there by hand was the hard part — "even to
    // see the top of one planet itself is really hard" (founder, 2026-12-02).
    //
    // Taking the SECOND click also means the gesture cannot fire a mode's action twice (placing,
    // shipping, moving all write), while the first click still acts at once.
    if (clicks >= 2) {
      // A counter, not Date.now(): the nonce only has to DIFFER from the last one to re-fire
      // CameraRig, and reading the clock during render is impure (the React compiler refuses it).
      setCameraFocus((prev) => ({ slot, nonce: (prev?.nonce ?? 0) + 1 }));
      return;
    }

    // HOST PAINTING owns every click while it is on: no piece cards, no placing. Like the admin
    // move, it is not stopped by the pause — painting the map is setup, not play.
    if (cellPainting.painting) {
      cellPainting.paintAt(slot, q, r);
      return;
    }

    // In EVERY mode a click on a piece names it, on top of whatever the mode does with the click;
    // a click on empty ground closes the card.
    const hit = pieceAt(slot, q, r);
    // While PICKING, a click on bare ground must not close the card: it carries Confirm and Cancel,
    // and closing it would strand a half-made selection with no way to finish or abandon it.
    if (hit || mode !== 'link') setInspected(hit ? { kind: hit.kind, id: hit.id } : null);
    setActionStatus(null);
    setNowTick(gameNow());

    // The HOST is exempt from the pause, and this MUST come before the guard below: the card
    // offers Move while paused (see `adminVerbsFor`), so blocking the follow-up click would offer
    // a verb that silently does nothing. `place_piece` enforces admin server-side regardless.
    if (mode === 'adminMove') {
      void adminMoveTo(slot, q, r);
      return;
    }

    // Identifying a piece is looking, so it keeps working; placing, shipping and moving do not.
    if (paused) {
      setActionStatus({ tone: 'notice', message: PAUSED_NOTICE });
      return;
    }

    if (mode === 'link') {
      pickLinkAt(slot, q, r);
      return;
    }
    if (mode === 'place') {
      previewPlacement(slot, q, r);
      return;
    }
    if (mode === 'ship') {
      handleShipClick(slot, q, r);
      return;
    }
    if (mode === 'move') {
      handleMoveClick(slot, q, r);
      return;
    }
  };

  /**
   * A click in OPEN SPACE, between the planets. It names a craft parked there (or closes the card),
   * and in ship or move mode it is a destination — somewhere to park (founder, 2026-09-11).
   */
  /**
   * Name a piece that stands on no cell of any tile — one in flight, or parked between the planets.
   * Everything else arrives through `handleCellClick`, which also drives the ship and move modes.
   */
  const pickPiece = (piece: LivePiece) => {
    setInspected({ kind: piece.kind, id: piece.globalId });
    setActionStatus(null);
    setNowTick(gameNow());
  };

  const handleSpaceClick = (point: { x: number; z: number }) => {
    const cell = travelGrid.fromWorld(point);
    const open = travelGrid.isTravelCell(cell.q, cell.r);
    const hit = open ? spacePieceAt(cell.q, cell.r) : null;
    setInspected(hit ? { kind: hit.kind, id: hit.id } : null);
    setActionStatus(null);
    setNowTick(gameNow());
    if (!open) return;
    if (paused) {
      setActionStatus({ tone: 'notice', message: PAUSED_NOTICE });
      return;
    }
    if (mode === 'ship') handleShipClick(null, cell.q, cell.r);
    else if (mode === 'move') handleMoveClick(null, cell.q, cell.r);
  };

  // Freeze the idle spin while interacting so placement is a stationary target.
  const spinEnabled = false;

  const rootStyle: React.CSSProperties = {
    ...ROOT_STYLE,
    background: settings.showStars ? SPACE_BG : PLAIN_BG,
  };

  return (
    <div style={rootStyle}>
      {/* Scoped responsive tweaks (inline styles can't hold media queries). On
          phones the board owns the screen, so the corner instrument scales down. (The
          "Power & Peace" wordmark that sat top-left was removed, founder 2026-12-14.) */}
      <style>{
        '@media (max-width: 640px){' +
        '.pnp-board-gauge{transform:scale(0.8)}}'
      }</style>
      {/* The rig re-frames this on mount from the board size and the window — these are only
          the values the first frame is built with, before it runs. */}
      {/* `dpr` is CAPPED rather than left to the device.
          Without it, R3F renders at `window.devicePixelRatio`: 2 on any Retina laptop, 3 on a
          recent phone. Pixel count is the square of that, so an uncapped canvas does 4x the
          fragment work of a 1x one on a MacBook and 9x on a phone — for a board whose readability
          comes from silhouette and colour, not fine detail. 1.5 keeps edges smooth and costs
          ~2.25x instead of 4-9x.
          `performance.min` is the floor `<AdaptiveDpr>` is allowed to drop to while the camera is
          moving: OrbitControls calls R3F's `regress()` on drag, so a pan or zoom renders at half
          resolution and snaps back to full the moment it settles. `pixelated` makes that a crisp
          downscale rather than a blurry one. Together these are what let one board serve a
          projector, a laptop and a phone without a per-device code path. */}
      <Canvas
        shadows
        dpr={[1, 1.5]}
        performance={{ min: 0.5 }}
        camera={{ position: [0, 76, 80], fov: 44 }}
      >
        <AdaptiveDpr pixelated />
        {/* Fog fades only the distant stars into the background. */}
        <fog attach="fog" args={['#06080b', 200, 560]} />
        <ambientLight intensity={0.55} />
        {/* Key light (well above the board) casts the tile shadows onto the stage plane. */}
        <directionalLight
          castShadow
          position={[60, 130, 70]}
          intensity={1.4}
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-camera-near={1}
          shadow-camera-far={400}
          shadow-camera-left={-110}
          shadow-camera-right={110}
          shadow-camera-top={110}
          shadow-camera-bottom={-110}
          shadow-bias={-0.0004}
        />
        {/* Cool rim light from the opposite side for a cinematic edge. */}
        <directionalLight position={[-70, 45, -55]} intensity={0.5} color="#4a78c0" />
        {settings.showStars && (
          <Stars radius={90} depth={50} count={4000} factor={4} fade speed={0.4} />
        )}
        <OceanPlane onSpaceClick={handleSpaceClick} />
        {tiles.map((tile) => {
          const c = planetCenter(tile.slot);
          return (
            <Tile
              key={tile.slot}
              tile={tile}
              position={[c.x, 0, c.z]}
              planet={planets[tile.slot]}
              map={maps[tile.slot]}
              live={drawnBySlot[tile.slot] ?? []}
              spinEnabled={spinEnabled}
              spinDirection={spinBySlot.get(tile.slot) ?? DEFAULT_SPIN_DIRECTION}
              domainFor={domainFor}
              onCellClick={handleCellClick}
              manifest={manifest}
              artRef={artRefs[tile.slot] ?? null}
              artSink={artSink[tile.slot] ?? 0}
              routePreview={
                tile.slot === shipPreviewSlot && !flightSteps
                  ? shipChoices
                  : inspectedRoute && 'slot' in inspectedRoute && inspectedRoute.slot === tile.slot
                    ? [{ cells: inspectedRoute.cells }]
                    : EMPTY_ROUTES
              }
              routePreviewEnds={
                tile.slot === shipPreviewSlot && !flightSteps
                  ? liftEnds(chosenSteps ?? [])
                  : inspectedRoute && 'slot' in inspectedRoute && inspectedRoute.slot === tile.slot
                    ? inspectedRoute.ends
                    : undefined
              }
              routePreviewSelected={tile.slot === shipPreviewSlot && !flightSteps ? shipChoice : 0}
              routePreviewCruise={routePreviewCruise}
              gameNow={gameNow}
              paintOverlay={paintOverlayFor(tile.slot)}
              links={linksFor(planetIdForSlot(tile.slot))}
              linkHint={linkHint && linkHint.slot === tile.slot ? linkHint : null}
              {...clock}
            />
          );
        })}
        {/* Units FLYING between planets live in world space, not on any one spinning tile. */}
        {flights.map((p) => (
          <FlightPiece
            key={p.key}
            piece={p}
            flight={p.crossJourney!}
            pointAt={worldPointAt}
            manifest={manifest}
            onPick={() => pickPiece(p)}
            gameNow={gameNow}
          />
        ))}
        {/* ...and so do craft PARKED out there, between the planets. */}
        {parkedInSpace.map((p) => (
          <LivePieceMarker
            key={p.key}
            piece={p}
            pos={hovering(worldPointOf({ p: null, q: p.q, r: p.r }), p.hover)}
            manifest={manifest}
            onPick={() => pickPiece(p)}
          />
        ))}
        {previewFlight && (
          <FlightPreview journey={previewFlight.journey} pointAt={worldPointAt} now={previewFlight.now} />
        )}
        {/* Auto-orbit speed is viewer-controlled (0 = stopped) via SettingsMenu;
            the user can always drag to look around regardless. */}
        {/* Panning is ON: the board is 150 units wide with four planets in it, and without pan
            the camera can only orbit the middle — you can never get in front of one planet.

            The limits below are sized for INSPECTING a planet, not just viewing the board:

            • `minDistance` was 60, which is 2.4 planet radii — far enough that a piece (1–2
              units against a radius-25 planet) is a speck. 3.5 lets the camera come right down
              to a single factory. It is not 0 because the near plane and the damping together
              make "inside the mesh" an easy place to get stuck.
            • `maxPolarAngle` was π/2.15 (83.7°), which never quite reaches eye level with the
              surface. π/2.02 (89.1°) allows a near-horizontal look across the terrain. It stays
              UNDER 90° on purpose: `optimize-planet-glb.ts` strips each planet's hidden underside,
              so a camera below the horizon would see straight through an open shell.
            • `zoomToCursor` is the one that actually answers "I can't zoom in on THAT" — without
              it the wheel only ever approaches the orbit target, so reaching a specific feature
              means panning first and zooming second. With it, the wheel goes where you point.

            The SPEEDS matter as much as the limits, and only once the limits opened up. Every
            control here is angular or proportional, so the same gesture that nudges the view at
            300 units away throws it off screen at 4: a drag rotates by the same angle about a
            target that is now much closer to the camera than the thing you are looking at. Damping
            was also low enough to keep gliding after the gesture stopped. Halving rotate/zoom/pan
            and raising the damping trades a little speed at board scale — where nothing is
            difficult — for control at the scale where the work happens. */}
        <CameraRig controls={orbitRef} geometry={DEFAULT_GEOMETRY} focus={cameraFocus} resetKey={viewResetKey} />
        <OrbitControls
          ref={orbitRef}
          enablePan
          zoomToCursor
          autoRotate={settings.spinSpeed > 0}
          autoRotateSpeed={settings.spinSpeed}
          enableDamping
          dampingFactor={0.12}
          rotateSpeed={0.45}
          zoomSpeed={0.5}
          panSpeed={0.6}
          minDistance={MIN_ORBIT_DISTANCE}
          maxDistance={MAX_ORBIT_DISTANCE}
          maxPolarAngle={Math.PI / 2.02}
        />
      </Canvas>
      <Hud showClock={settings.showClock} showGauge={settings.showGauge} />
      <PieceInspector
        report={report}
        onClose={() => {
          setInspected(null);
          setActionStatus(null);
        }}
        actions={inspectorActions}
        actionStatus={actionStatus}
        busy={acting}
      />
      <SettingsMenu
        settings={settings}
        onChange={updateSettings}
        onResetView={resetView}
        onPaintCells={isHost && !cellPainting.painting ? cellPainting.start : undefined}
      />
      {transferFrom && (
        <LinkTransferPanel
          originLabel={transferFrom.label}
          targets={transferTargets}
          selectedTarget={effTarget}
          onSelectTarget={(key) => {
            setTransferTarget(key);
            setTransferResource(null); // a different target may not hold what the last one did
          }}
          stock={transferStock}
          resource={effResource}
          onResourceChange={setTransferResource}
          amount={transferAmount}
          onAmountChange={setTransferAmount}
          refusal={transferProblem}
          status={transferStatus}
          busy={transferBusy}
          onSend={() => void sendTransfer()}
          onClose={closeTransfer}
        />
      )}
      <ShipmentPanel
        variant={deliverUnit ? 'deliver' : mode === 'move' ? 'move' : 'ship'}
        origin={deliverUnit ?? (mode === 'move' ? moveUnit : shipOrigin)}
        carriers={
          shipOrigin
            ? adjacentCarriers(
                { planetId: shipOrigin.planet_id, q: shipOrigin.q ?? 0, r: shipOrigin.r ?? 0 },
                boardRows,
                nationId,
                carrierTypes,
              )
            : []
        }
        selectedCarrierId={shipCarrierId}
        onSelectCarrier={(id) => {
          // The route starts at the carrier, so another carrier invalidates the routes on offer.
          setShipCarrierId(id);
          setShipDest(null); setShipDestNote(null); setShipChoices([]); setShipChoice(null);
        }}
        numberFor={numberFor}
        resources={deliverUnit ? cargoOf(ownCargoShipments(deliverUnit)) : originStock}
        targets={deliverUnit ? targetsFor(deliverUnit).map((t) => ({ key: `${t.kind}:${t.id}`, label: targetLabel(t) })) : []}
        selectedTarget={deliverTarget}
        onSelectTarget={setDeliverTarget}
        cargo={shipCargo}
        onCargoChange={setShipCargo}
        destination={shipDest}
        destinationNote={shipDestNote}
        choices={shipChoices}
        selectedChoice={shipChoice}
        onSelectChoice={setShipChoice}
        onSend={() => void (deliverUnit ? sendDelivery() : mode === 'move' ? sendMove() : sendShipment())}
        settle={deliverSettle}
        onSendForContract={(contractId) => void sendDelivery(contractId)}
        onCancel={resetShip}
        status={shipStatus}
        busy={shipping}
        nowInterval={nowTick}
      />
      {cellPainting.painting ? (
        <CellPaintPanel {...cellPainting.panel} chosenColors={chosenColors} />
      ) : (
      <PlacementBar
        mode={mode}
        facing={facing}
        onRotate={() => setFacing(nextFacing)}
        pendingPlacement={pending !== null}
        onConfirmPlacement={confirmPlacement}
        onCancelPlacement={() => {
          setPending(null);
          setStatus(null);
        }}
        preview={
          selected ? (
            <PiecePreview
              kind={selected.kind}
              typeKey={selected.typeKey}
              // A unit is always previewed at 0°. It cannot be turned before placing (its heading
              // comes from its route), so showing it at the facing the player last chose for a
              // BUILDING would be showing them something the board is not about to do.
              facing={selected.kind === 'unit' ? 0 : facing}
              nationId={nationId ?? null}
              chosenColors={chosenColors}
              manifest={manifest}
            />
          ) : null
        }
        pieces={placeable}
        selectedKey={selected ? selected.key : null}
        onSelect={(key) => {
          setSelectedKey(key);
          setStatus(null);
        }}
        status={paused ? { tone: 'notice', message: PAUSED_NOTICE } : status}
        busy={placing}
        signedIn={!!nationId}
        loading={loading}
        collapsed={settings.placementCollapsed}
        onCollapsedChange={(v) => {
          // Closing the panel is how you back out of a half-finished admin move: otherwise the
          // next cell click anywhere on the board would relocate the piece.
          if (v && mode === 'adminMove') {
            setMode('place');
            setAdminMoveRow(null);
            setActionStatus(null);
          }
          // Same reasoning for a pending placement: the confirm button lives in this panel, so
          // closing it would leave a piece standing on the board with no way to commit or dismiss
          // it, and the next cell click would silently move it.
          if (v) {
            setPending(null);
            setStatus(null);
          }
          updateSettings({ placementCollapsed: v });
        }}
      />
      )}
    </div>
  );
}

export default function Board() {
  return (
    <GameProvider>
      <BoardScene />
    </GameProvider>
  );
}

// ── Palette ──────────────────────────────────────────────────────────────────
// A serious situation-display: neutral chrome so the per-nation colours carry the
// meaning. State is conveyed by one signal colour, never neon.
const TEXT = '#e7ecf2'; // primary text
const TEXT_DIM = '#94a1b0'; // secondary text (>4.5:1 on the void)
const TEXT_FAINT = '#6b7784'; // micro-labels / separators

const SIGNAL_LIVE = '#4fbfa6'; // running — a calm teal, not terminal green
const SIGNAL_PAUSE = '#d6a65c'; // paused — warm amber
const SIGNAL_ENDED = '#e0685f'; // interval ended — muted coral, not alarm red
const SIGNAL_STANDBY = TEXT_DIM; // no game state — neutral, not an alarm

const FONT =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", system-ui, sans-serif';
const MONO =
  'ui-monospace, "SF Mono", "JetBrains Mono", "Roboto Mono", Menlo, monospace';

// Smaller than it was (138): the board, not the clock, should own the corner.
const GAUGE_PX = 104;

// ── Styles ───────────────────────────────────────────────────────────────────
// Background modes, toggled from the settings menu. Cooler and lit from the top
// so the scene reads as a stage rather than a flat backdrop.
const SPACE_BG =
  'radial-gradient(120% 95% at 50% 0%, #15212c 0%, #0b0f14 46%, #06080b 100%)';
const PLAIN_BG = '#06080b';

const ROOT_STYLE: React.CSSProperties = {
  position: 'relative',
  width: '100vw',
  height: '100vh',
  overflow: 'hidden',
};

const GAUGE_WRAP_STYLE: React.CSSProperties = {
  position: 'absolute',
  // Inset past whatever chrome is painted OVER the board. In the dashboard the nav bar and the
  // Operations rail set these (Dashboard.tsx); on the standalone board they are unset, so 0.
  top: 'calc(14px + var(--pnp-board-inset-top, 0px))',
  right: 'calc(18px + var(--pnp-board-inset-right, 0px))',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: 8,
  pointerEvents: 'none',
  fontFamily: FONT,
  transformOrigin: 'top right',
};

const DIAL_STYLE: React.CSSProperties = {
  position: 'relative',
  width: GAUGE_PX,
  height: GAUGE_PX,
};

const GAUGE_SVG_STYLE: React.CSSProperties = {
  display: 'block',
};

const DIAL_CENTER_STYLE: React.CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 7,
};

// Clock with the gauge ring hidden: just the time + state, compact, no 138px dial.
const PLAIN_CLOCK_STYLE: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: 6,
  padding: '4px 2px',
};

const TIME_STYLE: React.CSSProperties = {
  fontFamily: MONO,
  fontSize: '1.25rem',
  fontWeight: 500,
  lineHeight: 1,
  letterSpacing: '0.01em',
  fontVariantNumeric: 'tabular-nums',
};

const STATE_WORD_STYLE: React.CSSProperties = {
  fontFamily: FONT,
  fontSize: 12,
  fontWeight: 600,
  letterSpacing: '0.02em',
};

const META_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  color: TEXT_DIM,
  fontSize: 11.5,
  fontWeight: 500,
};

const META_ITEM_STYLE: React.CSSProperties = {
  letterSpacing: '0.01em',
};

const META_NUM_STYLE: React.CSSProperties = {
  color: TEXT,
  fontWeight: 600,
  fontVariantNumeric: 'tabular-nums',
};

const META_SEP_STYLE: React.CSSProperties = {
  width: 3,
  height: 3,
  borderRadius: '50%',
  background: TEXT_FAINT,
};

