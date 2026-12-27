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
import { FacingGroup } from './FacingGroup';
import { TURN_RATE_RAD_PER_S, turnToward } from '../lib/facing';
import {
  beginPlacement,
  movePlacement,
  pendingLivePiece,
  shouldDropPending,
  type PendingPlacement,
} from './pendingPlacement';
import { bridgeFacingOf, buildBridgeIndex, isBridgeType, nextBridgeFacing, type BridgeSectionInfo } from '../lib/bridges';
import { boatSink, bridgeSectionsFromLive, deckPlacement, roadWorldY } from './bridgeBoard';
import { BridgeSection } from './BridgeSection';
import { adminVerbsFor, nextFacingOf, ADMIN_LABEL, hostControlsOn, placingBlockedByPause, showsPausedNotice, type AdminVerb } from './adminActions';
import { AIR_CRUISE_ALTITUDE, FLIGHT_ALTITUDE, PIECE_WORLD_SCALE, TALLEST_PIECE_WORLD_HEIGHT } from './pieceScale';
import { linkPoints, memberOffsets } from './groupMembers';
import { CrowdOverflowBadge, CrowdSpot } from './CrowdSpot';
import { boardCrowds } from './pieceCrowds';
import { BAKED_SLOTS, useBakedPlanets } from './bakedPlanets';
import {
  stressRows,
  stressCountFromUrl,
  stressHeavyFromUrl,
  STRESS_MIX,
  STRESS_MIX_HEAVY,
} from './stressRows';
import { planetCenter, planetLocalToWorld, planetPointToWorld, worldToPlanetLocal, DEFAULT_GEOMETRY, type BoardGeometry } from '../lib/boardGeometry';
import { PLANET_WORLD_RADIUS, DEFAULT_HEX_CELL_SIZE, planetLayout } from '../lib/planetPresets';
import { type GeneratedPlanet } from '../lib/generatePlanet';
import { axialDistance, axialToWorld, worldToAxial, type Axial } from '../lib/hex';
import { WastelandOverlay } from './WastelandOverlay';
import { wastelandOn, withWasteland } from '../lib/wasteland';
import { buildTravelGrid } from '../lib/travelGrid';
import { flightCost, stepPosition, type RoutePlanet } from '../lib/crossFrame';
import { isFlying, isWater, type Domain } from '../lib/terrain';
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
  type PieceKind,
  PIECE_CATEGORY,
  facingOf,
} from './livePieces';
import { PlacementBar, type BoardMode } from './PlacementBar';
import { CellPaintPanel } from './CellPaintPanel';
import { CellLabelOverlay } from './CellLabelOverlay';
import { useCellPainting, type SlotInfo } from './useCellPainting';
import { DELETED_CELL, withLabels, labelKey, ownedCellsOnly, type LabelSet } from '../lib/cellLabels';
import LinkLineLayer, { LinkHintOverlay } from './LinkLineLayer';
import { canLink, hasLinkPartner, tradeLinkFrom, type LinkPiece } from '../lib/linking';
import { activeBuildRights } from '../lib/placement';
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
import { BaseStoredSection } from './BaseStoredSection';
import { MILITARY_BASE_TYPE } from '../lib/militaryState';
import { enablePlan, toggleFacility } from '../dashboard/economyDashboard/facilityToggle';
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
  stepPoint,
  liftEnds,
  drawnCell,
  drawnIndex,
  flightPath,
  flightPosition,
  heldRoute,
  journeyOf,
  journeyPlacement,
  journeyStepsReached,
  leavesPlanet,
  showsRouteTo,
  nearestAllowedStep,
  localDrawnAt,
  restingCell,
  routeSpacing,
  SWEEP_GRACE_INTERVALS,
  type CrossJourney,
  type FlightStep,
  type LiftEnds,
  type Journey,
  type PointAt,
} from './journey';
import { missileLaunchHeight } from './missileLaunch';
import type { RouteStep } from './livePieces';
import type { BoardHit, MissileStrike } from '../types';
import {
  baseCellsFor,
  placementIntent,
  statusFromRpc,
  unplacedPieces,
  offLandWarning,
  type PlacementStatus,
  planetForSlot,
  layerAt,
} from './placementModel';
import { MilitaryPickerPanel } from './MilitaryPickerPanel';
import {
  canMoveOnItsOwn,
  cardAfterPick,
  chosenOption,
  isMilitaryVerb,
  militaryCardVerbs,
  militaryPicker,
  optionAt,
  pickerGlow,
  pickerGroups,
  pieceArtRef,
  unitName,
  type BoardSpot,
  type MilitaryCall,
  type MilitaryContext,
  type PickerSubject,
} from './militaryBoard';
import { boardFrames } from '../lib/boardFrames';
import {
  attackView,
  combatCardVerbs,
  combatGlow,
  drawnPiece,
  interceptPairCall,
  launchPartner,
  pairBusyKey,
  launchSuggestions,
  launchView,
  salvoLaunchView,
  spotKey,
  targetMark,
  type CombatCall,
  type CombatContext,
  type CombatTarget,
  type CombatSubject,
  type LaunchMode,
} from './combatBoard';
import { LaunchPanel } from './LaunchPanel';
import { AttackPanel } from './AttackPanel';
import { IncomingMissilesLive } from './IncomingMissilesLive';
import { MissilesInFlight } from './MissilesInFlight';
import { HitFlash } from './HitFlashLayer';
import { TargetHighlight } from './TargetHighlight';
import type { AttackLevel } from '../lib/attackLevels';
import { HitAnnouncer } from './HitAnnouncer';
import {
  HIT_RED,
  destroyedAt,
  flashIn,
  ghostsAsDrawn,
  hitFlashPlan,
  rememberDestroyed,
  withHits,
  type FlashCell,
  type HitGhost,
} from './hitFlash';
import { useHitFlash, usePrefersReducedMotion } from './useHitFlash';
import { BOARD_FIELD_OPTIONS, BOARD_SLOTS, MOON_SLOT, proceduralBoardPlanet } from '../lib/boardPlanets';
import { usePlanetHeights } from './usePlanetHeights';
import { boardLineOfSight } from './boardLineOfSight';
import { serverHasHeights } from '../lib/planetHeights';
import { peekPlacementRequest, subscribePlacementRequest, takePlacementRequest } from '../lib/placeRequest';


const CELL = DEFAULT_HEX_CELL_SIZE;
/** Stable empty array so tiles without a preview do not re-render on every frame. */
const EMPTY_ROUTES: readonly { cells: Axial[] }[] = [];
/** Stable empty list of hits, for a provider (or a test double) that has none to give. */
const EMPTY_HITS: readonly BoardHit[] = [];
const NO_GHOST_PIECES: ReadonlyMap<string, LivePiece> = new Map();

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

/** World distance between neighbouring cell centres — one bridge section's length (flat hex layout). */
const CELL_STEP = Math.sqrt(3) * CELL;


/** Planet-local world position (x, ground-y, z) of a hex cell — child of the spin group. */
function cellPos(planet: GeneratedPlanet, q: number, r: number): [number, number, number] {
  const w = axialToWorld({ q, r }, planetLayout(CELL));
  return [w.x, planet.field.get(q, r), w.z];
}

/**
 * Where a standing piece is drawn on its tile: its cell's centre — or, for a unit PAUSED mid-journey,
 * the exact point it was paused at (`LivePiece.point`, 20261216210000), on the ground there just as
 * a moving piece is drawn, so pausing it does not move it at all.
 */
function restPos(planet: GeneratedPlanet, piece: { q: number; r: number; point?: { x: number; z: number } }): [number, number, number] {
  if (!piece.point) return cellPos(planet, piece.q, piece.r);
  const { x, z } = piece.point;
  return [x, planet.sampleElevation(x, z) + CARGO_CLEARANCE, z];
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
 * How high the linker between a group's members runs (founder, 2026-12-17): about a soldier's waist,
 * so it reads as joining them rather than lying lost in the ground's bumps.
 */
const GROUP_LINK_HEIGHT = 0.12;

/** How high a crowded cell's "+N" floats: above the pieces on it. */
const CROWD_BADGE_LIFT = TALLEST_PIECE_WORLD_HEIGHT * 0.65;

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
  sinkFor,
  onHeight,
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
  /**
   * How far to LOWER the model, given its drawn height in world units — a boat under a bridge, so
   * it never looks like it is ploughing through the deck (founder, 2026-12-24). Absent: not lowered.
   */
  sinkFor?: (height: number) => number;
  /** Told the model's drawn height, in world units, once it has loaded. */
  onHeight?: (height: number) => void;
}) {
  const [height, setHeight] = useState<number | null>(null);
  // A host carrying riders draws the artist's COMBINATION art for exactly that load (a Battleship
  // with two Cruise Missiles); one with no riders, or a load nobody has drawn, draws its own art.
  const artRef = manifest ? pieceArtRef(manifest, piece) : null;
  if (!artRef) return null;
  const measure =
    sinkFor || onHeight
      ? (m: { y: number }) => {
          const h = m.y * PIECE_WORLD_SCALE;
          setHeight(h);
          onHeight?.(h);
        }
      : undefined;
  const sink = sinkFor && height !== null ? sinkFor(height) : 0;

  // A GROUP is drawn as its members, close together and linked (founder, 2026-12-17 — replaces the
  // "×N" badge); a single unit or a structure is one member on its spot (`groupMembers.ts`).
  const members = memberOffsets(piece.groupSize ?? 1);
  const link = linkPoints(members, GROUP_LINK_HEIGHT);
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
      {/* JUST HIT, the one exception (founder, 2026-12-16 — R2-9: "the piece/cell should turn red
          for a few seconds"): the whole piece is drawn red until its flash ends (`hitFlash.ts`).
          Keyed on it, so the red copy is dropped and the art drawn afresh when the flash ends — a
          tint recolours a CLONE of the materials and cannot be taken back off in place. */}
      {/* TURNS to a new facing (a unit that fired, or stopped) rather than snapping — FacingGroup. */}
      <FacingGroup yaw={facingRotationY(piece.facing)}>
        {members.map(([x, z], i) => (
          <group key={i} position={[x, 0, z]}>
            {piece.hit ? (
              <FittedModel
                key="hit"
                assetRef={artRef}
                manifest={manifest}
                scale={PIECE_WORLD_SCALE}
                tint={HIT_RED}
                lift={-sink}
                onMeasure={measure}
              />
            ) : (
              <FittedModel
                key="art"
                assetRef={artRef}
                manifest={manifest}
                scale={PIECE_WORLD_SCALE}
                teamColor={color}
                resourceColor={resourceColor}
                lift={-sink}
                onMeasure={measure}
              />
            )}
          </group>
        ))}
        {/* The linker: what says these members are ONE piece, where separate Troops sharing a cell
            stand apart with nothing between them. A click on it picks the group, like its models. */}
        {link.length > 0 && <Line points={link} color={color} lineWidth={2.5} transparent opacity={0.9} />}
      </FacingGroup>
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
 * The journey comes from `board_pieces` (route, departed_interval, arrives_interval), so every
 * nation sees the same truck on the same road. Where it is at any moment is `localDrawnAt`'s call
 * (journey.ts): the fraction of the trip elapsed, spent along the route by the cost each step was
 * priced at when the route was planned (its stored `c`) — so a truck crawls up a ridge, hurries
 * across a plain, reaches the end exactly when the server commits it, and is drawn exactly where
 * the server's `journey_drawn_at` finds it when it is attacked (founder, 2026-12-15).
 *
 * It is the unit's OWN marker that moves. There used to be a separate
 * tinted truck drawn from the shipment while the real carrier stayed parked at the warehouse; the
 * server now routes the carrier with its cargo, so the one piece on the board is the one that travels.
 */
function MovingPiece({
  piece,
  journey,
  planet,
  manifest,
  domain,
  onPick,
  gameNow,
  adjustY,
}: {
  piece: LivePiece;
  journey: Journey;
  planet: GeneratedPlanet;
  manifest: PackManifest | null;
  /** The unit's movement domain — a flyer rides above the ground it crosses. */
  domain: Domain;
  /** Picked by a click on the model: it reports the cell it is DRAWN on, part-way down its road. */
  onPick?: (cell: Axial, clicks: number) => void;
  /** The time the GAME is at — frozen while paused, so a truck stops dead on its road. */
  gameNow: () => number;
  /**
   * Where it is drawn when a bridge is under it, given where it would be and its drawn height: up on
   * the deck for a driving piece, lowered beneath it for a boat. Absent: the ground decides.
   */
  adjustY?: (x: number, z: number, y: number, height: number) => number;
}) {
  const ref = useRef<Group>(null);
  const height = useRef(0);
  // A step at an exact point (set off from where it was paused) is drawn from there; y is unused.
  const pts = useMemo(
    () =>
      journey.cells.map((c, i): [number, number, number] => {
        const p = journey.points?.[i];
        return p ? [p.x, 0, p.z] : cellPos(planet, c.q, c.r);
      }),
    [planet, journey.cells, journey.points],
  );
  // The heading is THIS group's (along the road); the marker inside draws at 0 so the stored facing
  // is not added on top of it. Until the first leg it shows the stored facing; once arrived it keeps
  // the heading it came in on — the facing the server stores for it (20261216211000).
  const travelling = useMemo(() => ({ ...piece, facing: 0 }), [piece]);
  const reduced = usePrefersReducedMotion();
  const turned = useRef(false);

  useFrame((_, delta) => {
    const g = ref.current;
    if (!g) return;
    const drawn = localDrawnAt(journey, { q: piece.q, r: piece.r }, gameNow());
    if (!drawn.segment || pts.length < 2) {
      const p = cellPos(planet, drawn.cell.q, drawn.cell.r);
      g.position.set(p[0], adjustY ? adjustY(p[0], p[2], p[1], height.current) : p[1], p[2]);
      if (!turned.current) g.rotation.y = facingRotationY(piece.facing);
      return;
    }
    const a = pts[Math.min(drawn.segment.index, pts.length - 1)];
    const b = pts[Math.min(drawn.segment.index + 1, pts.length - 1)];
    const x = a[0] + (b[0] - a[0]) * drawn.segment.fraction;
    const z = a[2] + (b[2] - a[2]) * drawn.segment.fraction;
    // On the sampled ground, not a chord between cell heights — see CARGO_CLEARANCE. A FLYER rides
    // above it: it climbs away at the start, cruises, and comes back down at the end, so a trip
    // across its own planet reads as a flight and not a very fast drive (founder, 2026-11-29).
    // Measured from the ground it is over, so the cruise clears the terrain it crosses.
    // A flight RESUMED after a pause sets off already in the air, so it must not climb away from
    // the ground again — it was never on it (founder, 2026-11-30).
    const lift = isFlying(domain)
      ? cruiseLift(drawn.progress, journey.flightCruise ? FLIGHT_ALTITUDE : AIR_CRUISE_ALTITUDE, undefined, {
          climb: !journey.fromAir,
          descend: !journey.toAir,
          // Held part-way up its climb, it carries on climbing from there (20261216210000).
          from: journey.fromLift,
        })
      : 0;
    const y = planet.sampleElevation(x, z) + CARGO_CLEARANCE + lift;
    g.position.set(x, adjustY && lift === 0 ? adjustY(x, z, y, height.current) : y, z);
    if (b !== a) {
      // Faces along the step it is on, turning (not snapping) at each cell — the first leg snaps.
      const heading = Math.atan2(b[0] - a[0], b[2] - a[2]);
      g.rotation.y = turned.current
        ? turnToward(g.rotation.y, heading, reduced ? Infinity : TURN_RATE_RAD_PER_S * delta)
        : heading;
      turned.current = true;
    }
  });

  return (
    <group ref={ref}>
      <LivePieceMarker
        piece={travelling}
        pos={[0, 0, 0]}
        manifest={manifest}
        onPick={onPick && ((clicks: number) => onPick(drawnCell(journey, { q: piece.q, r: piece.r }, gameNow()), clicks))}
        onHeight={adjustY && ((h: number) => (height.current = h))}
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
 * sweep takes over; if the sweep stopped it short, it is drawn where it was put — the same rule as a
 * trip across one planet (`restingCell`), and the one the server's `journey_drawn_at` uses.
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
    // Arrived: on its destination while the sweep has yet to commit it; otherwise — stopped short,
    // or fully blocked once the grace is gone — drawn where the server put it.
    const rest = at.arrived
      ? restingCell(flight.steps, { planetId: piece.planetId, q: piece.q, r: piece.r }, flight.arrivesInterval, now)
      : null;
    const end = flight.steps[flight.steps.length - 1];
    const stuck = !!rest && !(rest.planetId === (end.p ?? null) && rest.q === end.q && rest.r === end.r);
    const p = rest && stuck ? pointAt({ p: rest.planetId, q: rest.q, r: rest.r }, now) : at.position;
    g.position.set(p[0], p[1], p[2]);
    if (at.heading !== null) g.rotation.y = at.heading;
  });
  // The heading is this WORLD-space group's; the stored facing is planet-local and must not be added.
  const travelling = useMemo(() => ({ ...piece, facing: 0 }), [piece]);
  return (
    <group ref={ref}>
      <LivePieceMarker piece={travelling} pos={[0, 0, 0]} manifest={manifest} onPick={onPick} />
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
  /**
   * A click on this tile. `clicks` is 2 for the second click of a double-click. `piece` is the
   * piece whose model was clicked (absent for the ground itself) — an attack or a launch aims at
   * the LEVEL that piece is drawn at (R3-6: a flyer in the air means the air above the cell).
   */
  onCellClick: (slot: number, q: number, r: number, clicks: number, piece?: { kind: PieceKind; id: number }) => void;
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
   * The map a click must land on, when it is not `map`. While the host paints, a cell painted
   * "deleted" is gone from `map` (the rules read the draft), but must still take a click so it can
   * be painted back — so painting passes the whole planet here.
   */
  clickMap?: PlanetMap;
  /** Nuclear wasteland on this planet, drawn charred and draped on the ground (Nuclear Warhead, 2026-12-25). */
  wasteland?: readonly Axial[];
  /**
   * The stored trading links on THIS planet. Drawn as a line between the joined cells — the whole UI
   * for linking lives on the board, not on the piece cards (founder, 2026-12-14).
   */
  links?: readonly StoredLink[];
  /** Cells to glow while a piece is being positioned: what it could link to. */
  linkHint?: { cells: { q: number; r: number }[]; atCapacity: boolean } | null;
  /**
   * Cells to glow while the player is CHOOSING a spot on this planet — the cells touching a
   * Military Base a piece from it may go on (rule 2), or what a military picker offers (rules 3-5)
   * — and the one chosen, which glows in its own colour.
   */
  pickHint?: { cells: readonly Axial[]; selected: Axial | null } | null;
  /**
   * The cells on THIS planet just hit, and red ghosts of the pieces destroyed there (R2-9) — drawn
   * on the spinning tile so they turn with it. Null when nothing here is flashing.
   */
  hitFlash?: { cells: readonly FlashCell[]; ghosts: readonly HitGhost[]; reducedMotion: boolean } | null;
  /**
   * Pieces on THIS planet just destroyed, drawn red where they were drawn when they were hit — at a
   * flyer's height, part-way down a road, hovering (`hitFlash.ts` `rememberDestroyed`). Never clicked.
   */
  hitGhosts?: readonly LivePiece[];
  /**
   * The cell LEVELS an attack or a launch is aimed at on THIS planet, marked before firing (R3-6) —
   * the ground, or the air above the cell at sky height (a pair may aim at two). Local state only:
   * never written anywhere.
   */
  targets?: readonly { q: number; r: number; level: AttackLevel }[];
  reducedMotion?: boolean;
}

/** A clock held still: a destroyed piece's ghost stays where it was drawn when it was hit. */
const heldAt = (gameTimeValue: number) => () => gameTimeValue;

/** The glow on what a player may choose, and on what they have chosen. */
const PICK_GLOW = '#8fb8ff';
const PICK_CHOSEN = '#f2d16b';

/** A single spinning tile: the planet + its live pieces (moving ones driving their routes), all clickable. */
function Tile({
  links,
  linkHint,
  pickHint,
  hitFlash,
  targets,
  reducedMotion = false,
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
  clickMap,
  wasteland,
  hitGhosts,
}: ClockProps & { tile: PlanetTile; position: [number, number, number] } & TileInteract) {
  const groupRef = useRef<Group>(null);
  const profile = tile.slot === MOON_SLOT ? 'lunar' : 'terran';

  // Troops and Tanks SHARING a cell fan out round it, not on top of each other (founder, 2026-12-16;
  // `cellCrowd.ts`). Ghosts are laid out with the living, so a ghost stays where its piece stood.
  const crowds = useMemo(() => boardCrowds([...live, ...(hitGhosts ?? [])]), [live, hitGhosts]);

  // BRIDGES (founder, 2026-12-24; `lib/bridges.ts`). DRAWN from the living and the just-destroyed, so
  // a section flashing red still meets its neighbours until the flash ends and the gap opens; RIDDEN
  // from the living only — nothing stands on a section that is gone.
  const bridgesDrawn = useMemo(
    () => buildBridgeIndex(bridgeSectionsFromLive([...live, ...(hitGhosts ?? [])]), map),
    [live, hitGhosts, map],
  );
  const bridgesRidden = useMemo(() => buildBridgeIndex(bridgeSectionsFromLive(live), map), [live, map]);
  const deckOf = useCallback(
    (info: BridgeSectionInfo) => deckPlacement(info, (q, r) => planet.field.get(q, r), CELL_STEP, PIECE_WORLD_SCALE),
    [planet],
  );
  /**
   * Where a unit at planet-local (x, z) is drawn when a bridge is over its cell, given the height `y`
   * it would have and its drawn `height`: a driving piece rides the deck — level across it, down the
   * ramps at its ends — and a boat is lowered just enough to pass beneath. Anything else, and any
   * unit on a cell with no bridge, keeps `y`.
   */
  const bridgeY = useCallback(
    (domain: Domain, x: number, z: number, y: number, height: number): number => {
      if (bridgesRidden.sections.length === 0 || (domain !== 'surface' && domain !== 'sea')) return y;
      const cell = worldToAxial({ x, z }, planetLayout(CELL));
      const info = bridgesRidden.at(cell.q, cell.r);
      if (!info) return y;
      const deck = deckOf(info);
      if (domain === 'sea') return y - boatSink(deck, y, height);
      if (!info.complete) return y;
      const c = axialToWorld(cell, planetLayout(CELL));
      const next = axialToWorld({ q: cell.q + info.axis.q, r: cell.r + info.axis.r }, planetLayout(CELL));
      const along = ((x - c.x) * (next.x - c.x) + (z - c.z) * (next.z - c.z)) / CELL_STEP;
      return roadWorldY(deck, along);
    },
    [bridgesRidden, deckOf],
  );
  /** `bridgeY` for one unit type, or undefined when no bridge can matter to it. */
  const bridgeYFor = (typeKey: string | null) => {
    if (bridgesRidden.sections.length === 0) return undefined;
    const domain = domainFor(typeKey);
    if (domain !== 'surface' && domain !== 'sea') return undefined;
    return (x: number, z: number, y: number, height: number) => bridgeY(domain, x, z, y, height);
  };
  /** Where a STANDING piece is drawn: its rest position, up on the deck if it is a truck on a bridge. */
  const standingPos = (piece: LivePiece): [number, number, number] => {
    const p = hovering(restPos(planet, piece), piece.hover);
    if (piece.kind !== 'unit' || piece.hover || domainFor(piece.typeKey) !== 'surface') return p;
    return [p[0], bridgeY('surface', p[0], p[2], p[1], 0), p[2]];
  };
  /** How far to lower a standing BOAT under a bridge, by its height — or undefined: not under one. */
  const sinkFor = (piece: LivePiece) => {
    if (piece.kind !== 'unit' || domainFor(piece.typeKey) !== 'sea' || !bridgesRidden.at(piece.q, piece.r)) return undefined;
    const [x, y, z] = restPos(planet, piece);
    return (height: number) => y - bridgeY('sea', x, z, y, height);
  };
  /** A bridge section, drawn as its joined shape on its cell — or null when it is not one. */
  const bridgeSection = (piece: LivePiece, opts: { tint?: string; onPick?: (clicks: number) => void }) => {
    if (piece.kind !== 'facility' || !isBridgeType(piece.typeKey)) return null;
    const info = bridgesDrawn.at(piece.q, piece.r);
    if (!info) return null;
    const deck = deckOf(info);
    const c = axialToWorld({ q: piece.q, r: piece.r }, planetLayout(CELL));
    return (
      <BridgeSection
        manifest={manifest}
        position={[c.x, deck.base, c.z]}
        deck={deck}
        facing={piece.facing}
        tint={opts.tint}
        onPick={opts.onPick}
        name={`live-${piece.key}`}
        userData={{ live: piece }}
      />
    );
  };
  /** A piece's spot in its crowd (x, y, z from its cell centre) — y keeps it on the ground there. Null = centred. */
  const crowdOffset = (piece: LivePiece): [number, number, number] | null => {
    const o = crowds.offsets.get(piece.key);
    if (!o || (o[0] === 0 && o[1] === 0)) return null;
    const [cx, , cz] = cellPos(planet, piece.q, piece.r);
    const dy = planet.sampleElevation(cx + o[0], cz + o[1]) - planet.sampleElevation(cx, cz);
    return [o[0], dy, o[1]];
  };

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
  const surfaceRef = useRef<Group>(null);
  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (lastClick.current === e.nativeEvent) return;
    lastClick.current = e.nativeEvent;
    const g = groupRef.current;
    if (!g) return;
    const local = g.worldToLocal(new Vector3().copy(e.point));
    const hex = worldToAxial({ x: local.x, z: local.z }, planetLayout(CELL));
    if (!(clickMap ?? map).tileAt(hex.q, hex.r)) return; // off the disc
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
        {/* Only the planet's drawing, so overlays that drape onto the ground land on it, not on pieces. */}
        <group ref={surfaceRef}>
          {artRef ? (
            <ArtPlanet assetRef={artRef} manifest={manifest} worldRadius={PLANET_R} sink={artSink} />
          ) : (
            <BiomePlanet planet={planet} seed={tile.slot + 1} profile={profile} worldRadius={PLANET_R} />
          )}
        </group>
        {wasteland && wasteland.length > 0 && (
          <WastelandOverlay cells={wasteland} surface={surfaceRef} cellSize={CELL} />
        )}
        {/* The LIVE layer: real DB rows at their stored cells. Cells outside this
            planet's generated disc are skipped rather than drawn floating in space. */}
        {/* Each is wrapped in its CROWD SPOT (keyed by the piece, around both drawings): Troops and
            Tanks sharing a cell fan out and ease in and out of their spots; past six, the rest are
            counted in the cell's "+N". Every other piece's spot is its cell's centre, as always
            (founder, 2026-12-16; `cellCrowd.ts`). */}
        {live.map((piece) =>
          // A unit on a FLIGHT is drawn in world space (FlightPiece), not on this spinning tile.
          !piece.crossJourney && map.tileAt(piece.q, piece.r) && !crowds.hidden.has(piece.key) ? (
            <CrowdSpot key={piece.key} offset={crowdOffset(piece)} reducedMotion={reducedMotion}>
            {piece.journey ? (
              <MovingPiece
                key={piece.key}
                piece={piece}
                journey={piece.journey}
                planet={planet}
                manifest={manifest}
                domain={domainFor(piece.typeKey)}
                onPick={(cell, clicks) => onCellClick(tile.slot, cell.q, cell.r, clicks, { kind: piece.kind, id: piece.globalId })}
                gameNow={gameNow}
                adjustY={bridgeYFor(piece.typeKey)}
              />
            ) : (
              bridgeSection(piece, {
                onPick: (clicks) => onCellClick(tile.slot, piece.q, piece.r, clicks, { kind: piece.kind, id: piece.globalId }),
              }) ?? (
                <LivePieceMarker
                  key={piece.key}
                  piece={piece}
                  pos={standingPos(piece)}
                  manifest={manifest}
                  onPick={(clicks) => onCellClick(tile.slot, piece.q, piece.r, clicks, { kind: piece.kind, id: piece.globalId })}
                  sinkFor={sinkFor(piece)}
                />
              )
            )}
            </CrowdSpot>
          ) : null,
        )}
        {/* Just destroyed (R2-9): red, where each was drawn when it was hit — the same drawing as a
            live piece, its clock held at that moment, in the same crowd spot. Not clickable: the piece is gone. */}
        {(hitGhosts ?? []).map((piece) =>
          !piece.crossJourney && map.tileAt(piece.q, piece.r) && !crowds.hidden.has(piece.key) ? (
            <CrowdSpot key={`ghost:${piece.key}`} offset={crowdOffset(piece)} reducedMotion={reducedMotion}>
            {piece.journey ? (
              <MovingPiece
                key={`ghost:${piece.key}`}
                piece={piece}
                journey={piece.journey}
                planet={planet}
                manifest={manifest}
                domain={domainFor(piece.typeKey)}
                gameNow={heldAt(piece.frozenAt ?? 0)}
              />
            ) : (
              bridgeSection(piece, { tint: HIT_RED }) ?? (
                <LivePieceMarker
                  key={`ghost:${piece.key}`}
                  piece={piece}
                  pos={hovering(restPos(planet, piece), piece.hover)}
                  manifest={manifest}
                />
              )
            )}
            </CrowdSpot>
          ) : null,
        )}
        {/* "+N": more than six Troops/Tanks on one cell — the rest are counted, not drawn (`cellCrowd.ts`). */}
        {crowds.overflow.map((o) =>
          map.tileAt(o.at.q, o.at.r) ? (
            <CrowdOverflowBadge
              key={`crowd:${o.cell}`}
              count={o.count}
              position={hovering(cellPos(planet, o.at.q, o.at.r), CROWD_BADGE_LIFT)}
            />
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
        {pickHint && pickHint.cells.length > 0 && (
          <LinkHintOverlay
            cells={pickHint.cells}
            cellPos={(q: number, r: number) => cellPos(planet, q, r)}
            cellSize={CELL}
            color={PICK_GLOW}
          />
        )}
        {pickHint?.selected && (
          <LinkHintOverlay
            cells={[pickHint.selected]}
            cellPos={(q: number, r: number) => cellPos(planet, q, r)}
            cellSize={CELL}
            color={PICK_CHOSEN}
            lift={0.05}
          />
        )}
        {(targets ?? []).map((t) => (
          <TargetHighlight
            key={`target:${t.q}:${t.r}:${t.level}`}
            pos={cellPos(planet, t.q, t.r)}
            cellSize={CELL}
            level={t.level}
            airLift={AIR_CRUISE_ALTITUDE}
            reducedMotion={reducedMotion}
          />
        ))}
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
        {hitFlash && (
          <HitFlash
            cells={hitFlash.cells}
            ghosts={hitFlash.ghosts}
            cellPos={(q: number, r: number) => cellPos(planet, q, r)}
            cellSize={CELL}
            manifest={manifest}
            reducedMotion={hitFlash.reducedMotion}
            airLift={AIR_CRUISE_ALTITUDE}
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
 * The open space between the tiles. Clickable: open space is somewhere a spacecraft can park
 * (founder, 2026-09-11).
 *
 * INVISIBLE (founder, 2026-12-26: "remove black bottom from board, just show the chosen space or
 * black background"): it used to be a dark floor under the planets. It draws nothing now, so the
 * background behind the board (stars or plain black, from Settings) shows through, but it stays in
 * the scene because the click that parks a craft in open space lands on it. `colorWrite` and
 * `depthWrite` off rather than `visible={false}`, which would stop the raycast too.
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
      onClick={handleClick}
    >
      <planeGeometry args={[BOX_SIZE * 2.6, BOX_SIZE * 2.6]} />
      <meshBasicMaterial colorWrite={false} depthWrite={false} />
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
    // Every nation's missiles in the air (rule 12) — drawn, and listed when your radar sees them.
    missileStrikes,
    // Every nation's cells just hit (rule 12, R2-9) — each flashes red for a few seconds.
    boardHits,
    // Every nation's nuclear wasteland (Nuclear Warhead, 2026-12-25) — drawn charred, and kept off.
    wastelandCells,
    // What the board lets you PLACE: your own nation's rows, and only those. The two are
    // deliberately different reads — you can see everybody's pieces and move none but your own.
    units,
    facilities: dbFacilities,
    settlements: dbSettlements,
    // Which unit types can haul cargo — DB-owned game data, not a list of names in the client.
    unitTypes,
    facilityTypes,
    // Which rider may go on which host, and how many — what decides a piece is a missile, ICBM or
    // radar (no move of its own, rule 3) and which attach/unload targets to offer.
    hostingCompat,
    // Open contract debts, so a delivery into another nation can offer to settle one.
    contractDues,
    // This nation's own contracts: an active trade_link one allows a cross-nation link.
    contracts,
    contractClauses,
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

  // ── Hits: the red flash (founder, 2026-12-16 — R2-9) ─────────────────────────────────────────
  // Every new hit flashes its cell red for a few seconds, tints the pieces it landed on, and leaves
  // a red ghost of each piece it destroyed. Which, and for how long, is `hitFlash.ts`; the hook
  // re-renders only as a flash starts or ends. Draw-time only: the rules read `live` untouched.
  const flashing = useHitFlash(boardHits ?? EMPTY_HITS);
  const reducedMotion = usePrefersReducedMotion();
  const flashPlan = useMemo(() => hitFlashPlan(flashing), [flashing]);

  // Active art pack + the pieces we render, resolved from the DB type keys via
  // assetRefForKey (Title-Case keys mirror the live unit_types/settlement_types).
  const manifest = usePackManifest('base');

  // Viewer display preferences (spin / background / labels), persisted per device.
  const [settings, setSettings] = useState<BoardSettings>(loadBoardSettings);
  // The host's own controls, unless they switched them off to see what a nation sees (2026-12-17).
  const hostControls = hostControlsOn(profile?.role, settings.adminControls);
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
      // One definition with the heights step of art processing (src/lib/boardPlanets.ts).
      BOARD_SLOTS.map((slot) => proceduralBoardPlanet(slot)),
    [],
  );

  // Slots backed by authored art (BAKED_SLOTS) swap in a baked field once it loads; the rest stay
  // procedural. Baked planets are built at the board's radius, not the art's own diameter — every
  // slot is a locked r=25 datum here — so the field's normalised heights scale to fit.
  const baked = useBakedPlanets(BOARD_FIELD_OPTIONS);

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
  // Which cell heights the server holds (fingerprints only, read once). Heights ship as migrations
  // from the art step (tools/bake-heights.ts); this feeds the line-of-sight preview and the host's
  // read-only "Heights: saved / missing for this art" lines.
  const planetHeights = usePlanetHeights(paintSlots, isHost, !!profile);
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
  // Nuclear wasteland per slot (Nuclear Warhead, 2026-12-25): drawn charred on its planet, and
  // flagged on the rules map below so no route, placement or landing is offered there.
  const wastelandBySlot = useMemo(
    () => computedMaps.map((_, slot) => wastelandOn(wastelandCells ?? [], planetForSlot(dbPlanets, slot)?.planet_id)),
    [computedMaps, wastelandCells, dbPlanets],
  );
  const maps = useMemo(
    () => computedMaps.map((m, slot) => withWasteland(withLabels(m, labelsFor(slot)), wastelandBySlot[slot] ?? [])),
    [computedMaps, labelsFor, wastelandBySlot],
  );
  // The nations' borders, for anyone who turns them on in the settings (founder, 2026-12-17): the
  // host's painted owners, owned cells only. Memoised per slot so the overlay is rebuilt only when
  // the painting changes, not on every board render.
  const bordersBySlot = useMemo(() => {
    const out = new Map<number, LabelSet>();
    if (!settings.showBorders) return out;
    for (const { slot } of paintSlots) {
      const labels = labelsFor(slot);
      if (labels && labels.cells.size > 0) out.set(slot, ownedCellsOnly(labels));
    }
    return out;
  }, [settings.showBorders, paintSlots, labelsFor]);
  const paintOverlayFor = (slot: number) => {
    // The host's painting view wins while it is open; otherwise the borders, when shown.
    const overlay = cellPainting.overlayFor(slot);
    if (overlay) return { ...overlay, colors: chosenColors };
    const borders = bordersBySlot.get(slot);
    return borders ? { labels: borders, layer: 'owner' as const, colors: chosenColors } : null;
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

  // ── Military pickers: attach, load, detach, unload (founder's rules 3-5) ───────────────────
  // Started from a piece's card like Move and Deliver. Only WHICH piece and verb is kept: the
  // options are derived from the live rows every render (`militaryBoard.ts`), so one that stops
  // being possible — a cell taken, a carrier driven off — leaves the list instead of being confirmed.
  const [pickSubject, setPickSubject] = useState<PickerSubject | null>(null);
  const [pickChoice, setPickChoice] = useState<string | null>(null);
  const [pickStatus, setPickStatus] = useState<PlacementStatus | null>(null);
  const [pickBusy, setPickBusy] = useState(false);

  // ── Combat: Launch, Attack, Shoot down (rules 7-9, 11) ────────────────────────────────────
  // Started from a piece's card like the pickers. Only WHICH piece and choice is kept, plus the
  // target picked; what is in range is derived from the live rows each render (`combatBoard.ts`).
  const [combatSubject, setCombatSubject] = useState<CombatSubject | null>(null);
  const [launchTarget, setLaunchTarget] = useState<CombatTarget | null>(null);
  /** Launch both (R2-3): this missile only, both at one cell, or each at its own. */
  const [launchMode, setLaunchMode] = useState<LaunchMode>('one');
  /** Launch both, each at its own cell: the second missile's target. */
  const [launchTarget2, setLaunchTarget2] = useState<CombatTarget | null>(null);
  /** Launch both, each at its own cell: true while clicks aim the SECOND missile. */
  const [aimSecond, setAimSecond] = useState(false);
  /**
   * The CELL the open attack is aimed at (R2-6), at the LEVEL the click chose (R3-6): the ground
   * tile or a piece on the ground → the ground; a flyer drawn in the air → the air above its cell.
   * Like every target here it is LOCAL state — choosing one writes nothing until Attack is pressed.
   */
  const [attackTarget, setAttackTarget] = useState<CombatTarget | null>(null);
  const [combatStatus, setCombatStatus] = useState<PlacementStatus | null>(null);
  const [combatBusy, setCombatBusy] = useState(false);
  /** The server's answer to the last Shoot down at each incoming strike, by strike id. */
  const [incomingStatus, setIncomingStatus] = useState<Record<number, PlacementStatus>>({});
  /** The server's answer to the last pair fired from each host (R2-3), by host key. */
  const [pairStatus, setPairStatus] = useState<Record<string, PlacementStatus>>({});
  /** `${strikeId}:${missileId}` of the shot in flight, or `pair:${hostKey}` for a pair. */
  const [incomingBusy, setIncomingBusy] = useState<string | null>(null);


  /**
   * Unit types that can carry cargo, straight from `unit_types.is_shipment_enabled`. Read from the
   * DB rather than a list of names here: which units are haulers is game data the founder owns.
   */
  const carrierTypes = useMemo(
    () => new Set((unitTypes ?? []).filter((t) => t.is_shipment_enabled).map((t) => t.unit_type)),
    [unitTypes],
  );
  // Buildings that store nothing (the Launcher, founder 2026-12-17) are never a delivery target.
  const storeNothingTypes = useMemo(
    () => new Set((facilityTypes ?? []).filter((t) => t.holds_resources === false).map((t) => t.facility_type)),
    [facilityTypes],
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

  // ── A destroyed piece's ghost, WHERE IT WAS DRAWN (R2-9; review, 2026-12-16) ─────────────────
  // A ghost built from the hit alone knows only the cell, and dropped a destroyed flyer onto the
  // ground. So the board remembers each piece it was drawing that a hit has just destroyed, and
  // draws its ghost the way it drew the piece — at a flyer's height, part-way down its road,
  // hovering — held at the moment of the hit. The pieces and the hits arrive in the same read, so
  // the piece is still in the last look when its row has gone. (React's "information from the
  // previous render": the state is set only while `live` has changed since the last look.)
  const [lastLook, setLastLook] = useState(live);
  const [destroyedPieces, setDestroyedPieces] = useState<ReadonlyMap<string, LivePiece>>(NO_GHOST_PIECES);
  if (lastLook !== live) {
    // When each was hit, as game time: the moment its ghost is held at.
    const destroyed = destroyedAt(boardHits ?? EMPTY_HITS, (wallMs) =>
      gameTime(
        {
          interval: clock.interval,
          nextIntervalTime: clock.nextIntervalTime,
          intervalMs: clock.intervalMs,
          isActive: clock.isActive,
          pausedRemainingMs: clock.pausedRemainingMs,
        },
        wallMs,
      ),
    );
    setLastLook(live);
    setDestroyedPieces(rememberDestroyed(destroyedPieces, lastLook, live, destroyed));
  }
  const ghosts = useMemo(() => ghostsAsDrawn(flashPlan, destroyedPieces), [flashPlan, destroyedPieces]);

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
  const worldPointAt = (step: FlightStep, gameTimeValue: number): [number, number, number] => {
    // A step at an exact point — a flight carrying on from where it was paused — is there, not at
    // its cell's centre (20261216210000).
    const point = stepPoint(step);
    if (step.p === null) {
      const w = point ?? travelGrid.toWorld({ q: step.q, r: step.r });
      return [w.x, SPACE_ALTITUDE, w.z];
    }
    const slot = slotOfPlanet.get(step.p);
    if (slot === undefined || !planets[slot]) return [0, 0, 0];
    const angle = angleAtGame(slot, gameTimeValue);
    const w = point
      ? planetPointToWorld(point, slot, angle, DEFAULT_GEOMETRY)
      : planetLocalToWorld({ q: step.q, r: step.r }, slot, angle, planetLayout(CELL), DEFAULT_GEOMETRY);
    return [w.x, planets[slot].field.get(step.q, step.r) || 0, w.z];
  };

  /**
   * The height a missile is drawn leaving from (founder, 2026-12-16: a launched missile took ~45 s
   * to appear — it started inside its host). The ground under its launch point AT the moment it was
   * launched (the planet has turned since), or open space's height off every planet, plus
   * `MISSILE_LAUNCH_CLEARANCE` so it starts above its host's top.
   */
  const missileLaunchYFor = (strike: MissileStrike): number => {
    const launched = Number(strike.launched_interval);
    if (!Number.isFinite(launched) || !Number.isFinite(strike.from_x) || !Number.isFinite(strike.from_z)) return 0;
    let ground: number | null = null;
    planets.forEach((planet, slot) => {
      if (!planet || ground !== null) return;
      const cell = worldToPlanetLocal(
        { x: strike.from_x, z: strike.from_z }, slot, angleAtGame(slot, launched), planetLayout(CELL), DEFAULT_GEOMETRY,
      );
      if (axialDistance(cell, { q: 0, r: 0 }) <= planet.field.radius) ground = planet.field.get(cell.q, cell.r) || 0;
    });
    return missileLaunchHeight(ground, SPACE_ALTITUDE);
  };

  /** World position of a route step right now — a planet step through that planet's live spin. */
  const worldPointOf = (step: FlightStep): [number, number, number] => worldPointAt(step, gameNow());

  // The frames the SERVER measures with — where a unit has got to is judged on these, never on the
  // render's own positions (`journey_steps_reached`). Also the combat panels' frames, below.
  const frames = useMemo(() => boardFrames(dbPlanets), [dbPlanets]);

  /**
   * The steps of its own route a unit on its way has REALLY reached — the only ones the server lets
   * a re-route start from or a pause stop at (`journey_steps_reached`; review 2026-12-15: the step
   * ahead of the drawn one used to be accepted, and re-routing over and over walked a unit forward
   * for free). Null when it is not moving.
   */
  const reachedSteps = (row: BoardPieceRow, nowMs: number): number[] | null =>
    row.q === null || row.r === null
      ? null
      : journeyStepsReached(row, { planetId: row.planet_id, q: row.q, r: row.r }, nowMs, frames);

  /**
   * The step to re-route or pause from: of the steps it has really reached, the one nearest where it
   * is drawn. Null when it is not moving.
   */
  const reachedStepNearest = (row: BoardPieceRow, nowMs: number): number | null => {
    const allowed = reachedSteps(row, nowMs);
    if (!allowed) return null;
    const flight = crossJourneyOf(row, row.planet_id);
    if (flight && nowMs < flight.arrivesInterval) {
      return nearestAllowedStep(allowed, flightStepReached(flight, nowMs, worldPointAt));
    }
    const journey = row.planet_id ? journeyOf(row, row.planet_id) : null;
    const at = journey && row.q !== null && row.r !== null ? drawnIndex(journey, { q: row.q, r: row.r }, nowMs) : null;
    return nearestAllowedStep(allowed, at ?? allowed[allowed.length - 1]);
  };

  /**
   * Where a unit actually IS — the step of its own route it has reached, or its committed cell when
   * it is standing still. A re-route starts here: re-routing used to begin at the cell the unit set
   * off from, which sent a truck back down the road it had already driven — and then at the step it
   * was drawn NEAREST, which can be one it has not reached yet (the server refuses that now).
   */
  const standingAt = (row: BoardPieceRow, nowMs: number): RouteCell => {
    const index = reachedStepNearest(row, nowMs);
    const route = row.route;
    if (index !== null && Array.isArray(route) && route[index]) {
      const step = route[index];
      return { planetId: step.p ?? null, q: step.q, r: step.r };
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
   * Of the steps a unit has really reached (`allowed`), the one nearest `at` that nothing else is
   * standing on — `at` itself when every one of them is taken (the server then says so).
   *
   * `pause_journey` refuses a cell something already occupies — one cell, one piece — and a flyer
   * goes straight over buildings now, so the cell it happens to be above when the player hits Pause
   * is quite often a factory roof. It waits over the nearest free cell it has REACHED instead: never
   * one ahead of it, which the server refuses (a pause anywhere along the route was a teleport).
   */
  const freeStepNear = (
    steps: readonly { p?: string | null; q: number; r: number }[],
    allowed: readonly number[],
    at: number,
    selfId: number,
  ): number => {
    const taken = new Set(
      boardRows
        .filter((b) => b.id !== selfId && b.q !== null && b.r !== null)
        .map((b) => `${b.planet_id}:${b.q},${b.r}`),
    );
    const free = (i: number) => !!steps[i] && !taken.has(`${steps[i].p ?? null}:${steps[i].q},${steps[i].r}`);
    const ordered = [...allowed].sort((a, b) => Math.abs(a - at) - Math.abs(b - at) || a - b);
    return ordered.find(free) ?? at;
  };

  /** The step of its own route a unit has reached — what `pause_journey` is told. Null if parked. */
  const stepReached = (row: BoardPieceRow, nowMs: number): number | null => {
    const allowed = reachedSteps(row, nowMs);
    const at = reachedStepNearest(row, nowMs);
    if (!allowed || at === null || !Array.isArray(row.route)) return null;
    // Never the destination: `journeyStepsReached` stops short of it — stopping there is arriving.
    return freeStepNear(row.route, allowed, at, row.id);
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
      const c = drawnCell(p.journey, { q: p.q, r: p.r }, now);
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

  /**
   * Drop an open launch or attack, leaving the mode alone — for a flow that sets its own. Every flow
   * started from a card clears it: one flow at a time. A link or a transfer started while a launch
   * was open used to leave it armed, so a click on the board meant for the link aimed the launch
   * (review 2026-12-15, F9).
   */
  const clearCombat = () => {
    setCombatSubject(null); setLaunchTarget(null); setAttackTarget(null); setCombatStatus(null);
    setLaunchMode('one'); setLaunchTarget2(null); setAimSecond(false);
  };

  const resetShip = () => {
    setShipOrigin(null); setShipCarrierId(null); setShipCargo([{ resource: '', amount: '1' }]);
    setShipTarget(null);
    setShipDest(null); setShipDestNote(null); setShipChoices([]); setShipChoice(null); setShipStatus(null);
    setMoveUnit(null);
    setDeliverUnit(null); setDeliverTarget(null);
    // A military picker is the same kind of flow, started from a card; one flow at a time.
    setPickSubject(null); setPickChoice(null); setPickStatus(null);
    // So are a launch and an attack.
    clearCombat();
    // Shipping and moving have no mode buttons — both start from a piece's card — so finishing or
    // cancelling either hands the board back to placing.
    setMode('place');
  };
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [status, setStatus] = useState<PlacementStatus | null>(null);
  const [placing, setPlacing] = useState(false);


  const placeable = useMemo(
    () => unplacedPieces({ units, facilities: dbFacilities, settlements: dbSettlements, nationId, facilityTypes, unitTypes }),
    [units, dbFacilities, dbSettlements, nationId, facilityTypes, unitTypes],
  );
  // The selection is derived, never mirrored: once a piece is placed it leaves this list on
  // the next refetch, and a stale key simply resolves to "nothing selected".
  const selected = placeable.find((p) => p.key === selectedKey) ?? null;
  // A bridge section turns through the six hex directions, not quarter turns (`lib/bridges.ts`), so
  // the bar's facing is read as the nearest legal one for it.
  const selectedIsBridge = selected?.kind === 'facility' && isBridgeType(selected.typeKey);
  const placeFacing = selectedIsBridge ? bridgeFacingOf(facing) : facing;
  // The pause blocks placing — except a facility, for the host with their controls on (2026-12-17).
  const placeBlocked = placingBlockedByPause({ paused, hostControls, kind: selected?.kind });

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

  // A cross-nation link needs an active trade_link contract between the two nations. Any such
  // contract has this nation as a party, so it is among the contracts this nation can read.
  const tradeLink = useMemo(() => tradeLinkFrom(contracts ?? [], contractClauses ?? []), [contracts, contractClauses]);
  // The build rights this nation holds — the board must pass them to the placement check, or a
  // build on another nation's land is refused on click and the server (which would allow it) is
  // never asked (founder, 2026-12-17: "the contract to let someone build on your land isnt working").
  const buildRights = useMemo(
    () => activeBuildRights(contracts ?? [], contractClauses ?? [], nationId),
    [contracts, contractClauses, nationId],
  );

  /**
   * May these two sit in one link? Adjacency, one planet, not two settlements, and — across
   * nations — an active trade_link contract (`link_set` checks again and refuses with a sentence).
   * Until 2026-12-17 this assumed every cross-nation pair was allowed; the founder asked for link
   * options only where a valid link exists.
   */

  const eligiblePair = useCallback(
    (a: Pick, b: Pick): boolean => {
      const rowA = (liveBySlot[a.slot] ?? []).find((p) => p.kind === a.kind && p.globalId === a.id);
      const rowB = (liveBySlot[b.slot] ?? []).find((p) => p.kind === b.kind && p.globalId === b.id);
      if (!rowA || !rowB) return false;
      return canLink(
        asLinkPiece(a.slot, rowA.kind, rowA.globalId, rowA.q, rowA.r, rowA.nationId),
        asLinkPiece(b.slot, rowB.kind, rowB.globalId, rowB.q, rowB.r, rowB.nationId),
        { tradeLink },
      );
    },
    [liveBySlot, asLinkPiece, tradeLink],
  );

  /** True when this piece has a neighbour it can start a link with now (founder, 2026-12-17). */
  const linkPartnerNearby = (row: BoardPieceRow, slot: number): boolean => {
    const onTile = (liveBySlot[slot] ?? []).filter((pc) => pc.kind !== 'unit');
    const me = onTile.find((pc) => pc.kind === row.kind && pc.globalId === row.id);
    if (!me) return false;
    return hasLinkPartner(
      asLinkPiece(slot, me.kind, me.globalId, me.q, me.r, me.nationId),
      onTile.map((pc) => asLinkPiece(slot, pc.kind, pc.globalId, pc.q, pc.r, pc.nationId)),
      { tradeLink, linkSize: (p) => linkOf(p.category, Number(p.id))?.memberCount ?? 0 },
    );
  };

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
    clearCombat(); // one flow at a time: a launch left open would take the link's clicks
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
    // One flow at a time: an open launch or attack closes (and hands the board back to placing),
    // or the board's clicks would still aim it behind the transfer panel.
    if (mode === 'launch' || mode === 'attack') setMode('place');
    clearCombat();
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
    setPending((current) => (shouldDropPending(current, { selectedKey, mode, paused: placeBlocked }) ? null : current));
  }, [selectedKey, mode, placeBlocked]);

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
    const ghost = pendingLivePiece(pending, nationId ?? null, placeFacing);
    copy[slot] = [...copy[slot], { ...ghost, color: pieceColor(ghost.nationId, chosenColors) }];
    return copy;
  }, [liveBySlot, pending, nationId, placeFacing, chosenColors]);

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
      host: hostControls,   // the host may place anywhere (2026-12-26); off its land is warned, not refused
      slot,
      planets: dbPlanets,
      q,
      r,
      map: maps[slot],
      pieces: liveBySlot[slot] ?? [],
      facing: placeFacing,
      cellOwner: cellOwnerFor(slot),
      buildRights,
      now: gameNow(),   // who has arrived where: one piece per cell (20261216212000)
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
    if (placeBlocked) {
      setStatus({ tone: 'notice', message: PAUSED_NOTICE });
      return;
    }
    const intent = placementIntent({
      piece: selected,
      nationId,
      host: hostControls,   // the host may place anywhere (2026-12-26); off its land is warned, not refused
      slot,
      planets: dbPlanets,
      q,
      r,
      map: maps[slot],
      pieces: liveBySlot[slot] ?? [],
      facing: placeFacing,
      cellOwner: cellOwnerFor(slot),
      buildRights,
      now: gameNow(),   // who has arrived where: one piece per cell (20261216212000)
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

  /** The host's warning for a pending piece off its nation's land, or null. */
  const pendingWarning = (() => {
    if (!hostControls || !pending || !nationId) return null;
    const planet = planetForSlot(dbPlanets, pending.slot);
    if (!planet) return null;
    return offLandWarning({
      nationId,
      frontier: planet.is_frontier,
      cellOwner: cellOwnerFor(pending.slot),
      q: pending.q,
      r: pending.r,
    });
  })();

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
      shipment: { key: 'new', shipmentId: -1, unitId: shipCarrierId, unitType: carrier.type_key,
                  phase: 'held', cargoLabel: '', destination: null, route: null, departedAt: null },
      nationId, origin: { planetId: carrier.planet_id, q: carrier.q, r: carrier.r },
      slot: slot ?? -1, q, r, inSpace: slot === null, planets: dbPlanets,
      map: slot === null ? null : maps[slot] ?? null, domain: domainFor(carrier.type_key), tuning: DEFAULT_TUNING,
      pieces: boardRows, speed: speedFor(carrier.type_key), intervalMs: clock.intervalMs,
      cross: crossFor(carrier.type_key), airborne: airborneNow(carrier, gameNow()), now: gameNow(),
      domainOf: domainFor,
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

  /**
   * The routes on offer for moving one of your units to a place (`slot` null: open space) — what
   * Move offers.
   */
  const unitOfferFor = (unit: BoardPieceRow, slot: number | null, q: number, r: number): RouteOffer => {
    // Re-routed from where it HAS GOT TO, not from where it set off: `standingAt` reads the unit's
    // own route — which the board now carries for every unit of yours, not only carriers — so a
    // truck half-way down a road, and a craft half-way between two planets, both start from there.
    const from = standingAt(unit, gameNow());

    return routeOffer({
      shipment: { key: 'move', shipmentId: -1, unitId: unit.id, unitType: unit.type_key,
                  phase: 'held', cargoLabel: '', destination: null, route: null, departedAt: null },
      nationId, origin: from, slot: slot ?? -1, q, r, inSpace: slot === null, planets: dbPlanets,
      map: slot === null ? null : maps[slot] ?? null, domain: domainFor(unit.type_key), tuning: DEFAULT_TUNING,
      pieces: boardRows, speed: speedFor(unit.type_key), intervalMs: clock.intervalMs,
      cross: crossFor(unit.type_key), airborne: airborneNow(unit, gameNow()), now: gameNow(),
      domainOf: domainFor,
    });
  };

  /** The offer for moving the picked-up unit to a clicked place (`slot` null: open space). */
  const moveOfferFor = (slot: number | null, q: number, r: number): RouteOffer | null =>
    moveUnit ? unitOfferFor(moveUnit, slot, q, r) : null;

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

  /**
   * Send one of your units down a chosen route (`route_unit`) — Move. The server's sentence comes
   * back as it is worded.
   */
  const routeUnitAlong = async (unit: BoardPieceRow, chosen: RouteChoice, dest: RouteCell): Promise<PlacementStatus> => {
    const from: RouteCell = {
      planetId: chosen.steps ? chosen.steps[0].p : unit.planet_id,
      q: chosen.cells[0].q, r: chosen.cells[0].r,
    };
    const args = routeShipmentArgs(unit.id, from, dest, chosen, null);
    const moved = await supabase.rpc('route_unit', {
      p_unit_id: unit.id,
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
    if (moveStatus.tone === 'error') return moveStatus;

    // Cargo aboard follows the carrier down the same cells — one journey, not two.
    const carried = (worldShipments ?? []).find(
      (w) => w.unit_id === unit.id && Array.isArray(w.route) && w.departed_at,
    );
    if (carried) {
      await supabase.rpc(
        'route_shipment',
        routeShipmentArgs(carried.shipment_id, from, dest, chosen, carried.destination_nation) as unknown as Record<string, unknown>,
      );
    }
    return moveStatus;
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

    setShipping(true);
    try {
      const moveStatus = await routeUnitAlong(moveUnit, chosen, dest);
      if (moveStatus.tone === 'error') { setShipStatus(moveStatus); return; }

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
  // Statuses are time-based (a truck arrives), so the open card re-reads the clock each second; so
  // does an open launch or attack, whose range moves as the pieces do. GAME time, like every other
  // reader of this value (`pieceReport`'s `nowInterval`) — it used to start as a wall-clock
  // millisecond count until the first tick.
  const [nowTick, setNowTick] = useState(() => gameNow());
  const ticking = inspected !== null || combatSubject !== null;
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNowTick(gameNow()), 1000);
    return () => clearInterval(id);
  }, [ticking, gameNow]);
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
            hostingCompat: hostingCompat ?? [],
          })
        : null,
    [inspectedRow, nationId, own, facilityTypes, unitTypes, worldShipments, boardRows, dbPlanets, nowTick, clock.interval, clock.intervalMs, hostingCompat],
  );

  /**
   * The route the INSPECTED piece is on, drawn so "where is this going?" is answered by the board
   * and not only by the card: cells for a trip across one planet, frame-tagged steps for a flight.
   * A held (paused) route is drawn too — it is still the plan, merely stopped.
   */
  const inspectedRoute = useMemo((): { slot: number; cells: Axial[]; ends?: LiftEnds } | { steps: RouteStep[] } | null => {
    if (!inspectedRow || inspectedRow.kind !== 'unit') return null;
    // A rival's plan stays theirs: their piece is drawn moving, but its route is not drawn for you.
    if (!showsRouteTo(inspectedRow, nationId)) return null;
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
        const at = drawnIndex(journey, { q: inspectedRow.q, r: inspectedRow.r }, gameNow());
        cells = at === null ? null : journey.cells.slice(at);
        if (at !== null) ends = { climb: at === 0 && !journey.fromAir, descend: !journey.toAir };
      }
    }
    if (!cells || cells.length < 2 || planetId === null) return null;
    const slot = slotOfPlanet.get(planetId);
    return slot === undefined ? null : { slot, cells, ends };
    // `nowTick` keeps the road ahead shortening as the unit drives it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inspectedRow, slotOfPlanet, nowTick, gameNow, nationId]);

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
    // charge for the wrong thing); a trip across one planet is the rest of its stored step costs,
    // as the server's `journey_route_cost` reads them.
    const first = held[0];
    const last = held[held.length - 1];
    const crossesFrames = leavesPlanet(held) || first.p === null;
    const ctx = crossFor(row.type_key)?.ctx ?? null;
    const costs = crossesFrames ? null : routeSpacing(held);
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
        // A bridge section turns to the next of its six hex directions; everything else a quarter.
        p_facing: isBridgeType(row.type_key) ? nextBridgeFacing(facingOf(row.facing)) : nextFacingOf(row.facing),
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
    return at ? deliveryTargets(row, at, boardRows, carrierTypes, storeNothingTypes) : [];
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

  // ── Military pickers: attach, load, detach, unload; and Store in base ───────────────────────
  // Every rule is in `militaryBoard.ts` (and, under it, `src/lib/militaryState.ts`); this is the
  // state that walks the player through one choice, and the I/O. The server decides every call and
  // its sentence is shown as it is worded.
  const militaryCtx = useMemo<MilitaryContext>(
    () => ({
      nationId: nationId ?? null,
      units: own.units,
      facilities: own.facilities,
      unitTypes: unitTypes ?? [],
      compat: hostingCompat ?? [],
      boardRows,
      mapFor: (planetId: string) => {
        const slot = slotOfPlanet.get(planetId);
        return slot === undefined ? null : maps[slot] ?? null;
      },
      // The water the SERVER knows: cells the host painted as ocean (`detach_rider` reads the same).
      paintedWaterFor: (planetId: string) => {
        const slot = slotOfPlanet.get(planetId);
        const labels = slot === undefined ? null : labelsFor(slot);
        return labels ? [...labels.cells.values()].filter((c) => c.terrain !== DELETED_CELL && isWater(c.terrain)) : [];
      },
      // A unit whose arrival time has passed stands where the server left it (it may have stopped short).
      now: gameNow,
      // Open space as the server knows it (`board_is_space_cell`): where a Space Fighter group splits.
      isSpaceCell: frames.isSpaceCell,
      // The interval counter: a group splits at most once per interval (R3-1).
      interval: gameState?.interval ?? null,
    }),
    [nationId, own, unitTypes, hostingCompat, boardRows, slotOfPlanet, maps, labelsFor, gameNow, frames, gameState?.interval],
  );
  /** The open picker, rebuilt from the live rows each render — null once its mode has been left. */
  const picker = pickSubject && mode === pickSubject.verb ? militaryPicker(pickSubject, militaryCtx) : null;
  const pickChosen = chosenOption(picker, pickChoice);
  const pickGlow = pickerGlow(picker, pickChosen);

  /** A card's "Attach to…", "Load onto carrier…", "Detach …" or "Unload …": open its picker. */
  const openPicker = (subject: PickerSubject) => {
    resetShip();
    closeTransfer();
    setPending(null);
    setPickSubject(subject);
    setPickChoice(null);
    setPickStatus(null);
    setActionStatus(null);
    setMode(subject.verb);
  };

  const closePicker = () => {
    setPickSubject(null);
    setPickChoice(null);
    setPickStatus(null);
    setMode('place');
  };

  /** A click on the board while a picker is open: choose what was clicked, if it is on offer. */
  const pickOnBoard = (spot: BoardSpot, hit: { kind: string; id: number } | null) => {
    if (!picker) return;
    const option = optionAt(picker, spot, hit);
    if (option) {
      setPickChoice(option.key);
      setPickStatus(null);
    } else if (picker.options.length > 0) {
      setPickStatus({ tone: 'notice', message: 'That is not one of the choices — click a glowing spot, or pick from the list.' });
    }
  };

  /** One military call, and what came back in the server's own words. */
  const callMilitary = async (call: MilitaryCall): Promise<PlacementStatus> => {
    const { data, error } = await supabase.rpc(call.fn, call.args);
    return statusFromRpc(data, error);
  };

  /** Confirm the chosen option — the one write in a picker. */
  const confirmPick = async () => {
    if (!picker || !pickChosen || pickBusy) return;
    if (paused) {
      setPickStatus({ tone: 'notice', message: PAUSED_NOTICE });
      return;
    }
    const verb = picker.verb;
    const option = pickChosen;
    setPickBusy(true);
    try {
      const result = await callMilitary(option.call);
      if (result.tone !== 'success') {
        setPickStatus(result);
        return;
      }
      // An attached or loaded rider has left the board, so its own card would close on the very
      // message saying where it went: show the host or carrier it went onto instead.
      const next = cardAfterPick(verb, option);
      closePicker();
      if (next) setInspected(next);
      setActionStatus(result);
      await refresh();
    } catch (err) {
      setPickStatus({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setPickBusy(false);
    }
  };

  /** A card verb that is a single call — "Store in Military Base #1" (default D2). */
  const runCardCall = async (call: MilitaryCall, cardAfter: { kind: string; id: number } | null) => {
    if (paused) {
      setActionStatus({ tone: 'notice', message: PAUSED_NOTICE });
      return;
    }
    setActing(true);
    try {
      const result = await callMilitary(call);
      // A stored unit leaves the board; its base's card carries the message instead.
      if (result.tone === 'success' && cardAfter) setInspected(cardAfter);
      setActionStatus(result);
      if (result.tone === 'success') await refresh();
    } catch (err) {
      setActionStatus({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setActing(false);
    }
  };

  // ── Combat: Launch, Attack, Shoot down (a unit either moves or attacks — R3-3) ─────────────
  // Every rule is in `combatBoard.ts` (over `src/lib/combat.ts`); this is the state and the I/O.
  // Ranges are measured where each piece is DRAWN (Q4), on the frames the server measures with
  // (`frames`, above). The server decides every call, and its sentence is shown as it is worded.
  const combatBase = useMemo<Omit<CombatContext, 'now'>>(
    () => ({
      nationId: nationId ?? null,
      units: own.units,
      facilities: own.facilities,
      unitTypes: unitTypes ?? [],
      compat: hostingCompat ?? [],
      boardRows,
      planets: dbPlanets,
      frames,
      // R3-5: the attack preview's line of sight, from this board's maps and buildings, with heights
      // only where the server holds the same ones (`serverHasHeights`) — as `attack_cell` judges it.
      lineOfSight: boardLineOfSight({
        slotOf: (planetId) => slotOfPlanet.get(planetId),
        mapFor: (slot) => maps[slot],
        heightsKnown: (slot) => {
          const hs = planetHeights.slots.find((h) => h.slot === slot);
          return !!hs && serverHasHeights(planetHeights.rows, hs);
        },
        rows: boardRows,
      }),
    }),
    [nationId, own, unitTypes, hostingCompat, boardRows, dbPlanets, frames, slotOfPlanet, maps, planetHeights.slots, planetHeights.rows],
  );
  const combatCtx: CombatContext = { ...combatBase, now: nowTick };
  /** The open launch, rebuilt from the live rows each render — null once its mode has been left. */
  const launch =
    combatSubject?.verb === 'launch' && mode === 'launch' ? launchView(combatSubject.missileId, launchTarget, combatCtx) : null;
  const launchList = combatSubject?.verb === 'launch' && launch ? launchSuggestions(combatSubject.missileId, combatCtx) : [];
  // Launch both (R2-3): the host's other missile, when it carries two, and the pair's view once the
  // player chose both. A partner that has gone (launched elsewhere, lost) drops back to one missile.
  const launchMissile = combatSubject?.verb === 'launch' && launch ? own.units.find((u) => u.global_id === combatSubject.missileId) ?? null : null;
  const partner = launchMissile ? launchPartner(launchMissile.global_id, combatCtx) : null;
  const salvo =
    launchMissile && partner && launchMode !== 'one'
      ? salvoLaunchView(launchMissile.global_id, launchTarget, launchMode, launchTarget2, combatCtx)
      : null;
  /** Each at its own cell, and the SECOND missile is the one being aimed. */
  const aimingSecond = salvo !== null && launchMode === 'other' && aimSecond;
  const aimedTarget = aimingSecond ? launchTarget2 : launchTarget;
  /** The other missile's target, glowed too while the pair is aimed at two cells. */
  const otherTarget = salvo !== null && launchMode === 'other' ? (aimingSecond ? launchTarget : launchTarget2) : null;
  const launchCall: CombatCall | null = salvo ? salvo.call : launch?.call ?? null;
  const attack =
    combatSubject?.verb === 'attack' && mode === 'attack' ? attackView(combatSubject.attackerId, attackTarget, combatCtx) : null;
  const combatHint = launch
    ? combatGlow([...launchList.map((s) => s.spot), ...(otherTarget ? [otherTarget] : [])])
    : attack
      ? combatGlow(attack.candidates.map((c) => c.spot))
      : null;
  /**
   * The targets marked before firing (founder, 2026-12-16): the one being aimed, and a pair's other
   * missile's. Cleared with the panel (`clearCombat`), and moved when the choice changes.
   */
  const targetMarks = (launch ? [aimedTarget, otherTarget] : attack ? [attackTarget] : [])
    .map(targetMark)
    .filter((t): t is NonNullable<ReturnType<typeof targetMark>> => t !== null);

  /** A card's "Launch …" or "Attack…": open its panel. */
  const openCombat = (subject: CombatSubject) => {
    resetShip();
    closeTransfer();
    setPending(null);
    setCombatSubject(subject);
    setLaunchTarget(null);
    // "Launch both…" opens with the pair aimed at one cell; "Launch <missile>…" with that one alone.
    setLaunchMode(subject.verb === 'launch' && subject.both ? 'same' : 'one');
    setLaunchTarget2(null);
    setAimSecond(false);
    setAttackTarget(null);
    setCombatStatus(null);
    setActionStatus(null);
    setNowTick(gameNow());
    setMode(subject.verb);
  };

  const closeCombat = () => {
    clearCombat();
    setMode('place');
  };

  /**
   * Aim the open launch at a cell — clicked on the board, or picked from the panel's list. With a
   * pair aimed at two cells, it aims whichever missile the panel says is being aimed (R2-3).
   */
  const aimLaunch = (spot: CombatTarget) => {
    if (aimingSecond) setLaunchTarget2(spot);
    else setLaunchTarget(spot);
    setCombatStatus(null);
    setNowTick(gameNow());
  };

  /** One missile, or both (R2-3). Choosing each-at-its-own-cell after aiming the first aims the second next. */
  const chooseLaunchMode = (next: LaunchMode) => {
    setLaunchMode(next);
    setAimSecond(next === 'other' && launchTarget !== null && launchTarget2 === null);
    setCombatStatus(null);
    setNowTick(gameNow());
  };

  /**
   * Aim the open attack at a CELL (R2-6) at a LEVEL (R3-6) — clicked on the board (a piece clicked
   * means the cell it is drawn on, at the level it is drawn at), or picked from the panel's list.
   * Whatever is on that level there when Attack is pressed is what is hit; a piece that moves off
   * it first is not.
   */
  const aimAttack = (spot: CombatTarget) => {
    setAttackTarget(spot);
    setCombatStatus(null);
    setNowTick(gameNow());
  };

  /** One combat call, and what came back in the server's own words. */
  const callCombat = async (call: CombatCall): Promise<PlacementStatus> => {
    const { data, error } = await supabase.rpc(call.fn, call.args);
    return statusFromRpc(data, error);
  };

  /**
   * Launch — the one write in the launch panel: one missile (`launch_missile`) or both
   * (`launch_missiles`, one host attack — R2-3). Range is judged by the server at this click (D29).
   */
  const confirmLaunch = async () => {
    if (!launch || !launchCall || combatBusy || combatSubject?.verb !== 'launch') return;
    if (paused) {
      setCombatStatus({ tone: 'notice', message: PAUSED_NOTICE });
      return;
    }
    const call = launchCall;
    // The missile leaves its host, so the card it was launched from carries the message.
    const missile = own.units.find((u) => u.global_id === combatSubject.missileId);
    const hostCard = missile?.host_unit != null
      ? { kind: 'unit', id: missile.host_unit }
      : missile?.host_facility != null
        ? { kind: 'facility', id: missile.host_facility }
        : null;
    setCombatBusy(true);
    try {
      const result = await callCombat(call);
      if (result.tone !== 'success') {
        setCombatStatus(result);
        return;
      }
      closeCombat();
      if (hostCard) setInspected(hostCard);
      setActionStatus(result);
      await refresh();
    } catch (err) {
      setCombatStatus({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setCombatBusy(false);
    }
  };

  /**
   * Attack — it lands at once (Q2). The panel stays open: a unit may have attacks left. Once fired,
   * the target highlight is cleared (founder, 2026-12-16): the next attack is aimed afresh.
   */
  const confirmAttack = async () => {
    if (!attack?.call || combatBusy) return;
    if (paused) {
      setCombatStatus({ tone: 'notice', message: PAUSED_NOTICE });
      return;
    }
    const call = attack.call;
    setCombatBusy(true);
    try {
      const result = await callCombat(call);
      setCombatStatus(result);
      if (result.tone === 'success') {
        setAttackTarget(null);
        await refresh();
      }
    } catch (err) {
      setCombatStatus({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setCombatBusy(false);
    }
  };

  /**
   * Shoot down — fire one of your attached Cruise Missiles at an incoming one (rule 7, Q1). It uses
   * one of the host's attacks for the interval (R2-2).
   */
  const shootDown = async (strikeId: number, missileId: number) => {
    if (incomingBusy) return;
    if (paused) {
      setIncomingStatus((prev) => ({ ...prev, [strikeId]: { tone: 'notice', message: PAUSED_NOTICE } }));
      return;
    }
    setIncomingBusy(`${strikeId}:${missileId}`);
    try {
      const result = await callCombat({ fn: 'intercept_missile', args: { p_interceptor_id: missileId, p_strike_id: strikeId } });
      setIncomingStatus((prev) => ({ ...prev, [strikeId]: result }));
      if (result.tone === 'success') await refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setIncomingStatus((prev) => ({ ...prev, [strikeId]: { tone: 'error', message } }));
    } finally {
      setIncomingBusy(null);
    }
  };

  /**
   * Fire a pair — both of a host's Cruise Missiles at once, at two different incoming missiles, for
   * ONE of its attacks (R2-3, `intercept_missiles`; one of yours for one of theirs since
   * 20261216103000). All or nothing: the server's refusal names the shot.
   */
  const firePair = async (hostKey: string, shots: { missileId: number; strikeId: number }[]) => {
    if (incomingBusy) return;
    if (paused) {
      setPairStatus((prev) => ({ ...prev, [hostKey]: { tone: 'notice', message: PAUSED_NOTICE } }));
      return;
    }
    setIncomingBusy(pairBusyKey(hostKey));
    try {
      const result = await callCombat(interceptPairCall(shots));
      if (result.tone === 'success') {
        // Both missiles have left their host, so the pair's own form goes with them: the server's
        // sentence is shown under each incoming missile they were fired at instead.
        setPairStatus((prev) => {
          const next = { ...prev };
          delete next[hostKey];
          return next;
        });
        setIncomingStatus((prev) => {
          const next = { ...prev };
          for (const shot of shots) next[shot.strikeId] = result;
          return next;
        });
        await refresh();
      } else {
        setPairStatus((prev) => ({ ...prev, [hostKey]: result }));
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setPairStatus((prev) => ({ ...prev, [hostKey]: { tone: 'error', message } }));
    } finally {
      setIncomingBusy(null);
    }
  };

  // A paused game offers NOTHING to do. The card still names the piece and reports what it holds —
  // looking is the whole point of a pause — but every verb is withheld rather than offered and
  // refused (founder, 2026-11-29). The server refuses them too, whatever the board shows.
  /**
   * "Place on the board" on a base's card: hand the stored unit to the ordinary place-and-
   * confirm flow. Its `PlaceablePiece.base` already limits it to cells touching the base (rule 2),
   * which glow (`baseGlow`); nothing is written until the player confirms.
   */
  const placeStoredUnit = (u: { global_id: number }) => {
    resetShip(); // one flow at a time — this also puts the board back in 'place' mode
    setPending(null);
    setStatus(null);
    setSelectedKey(`unit:${u.global_id}`);
    if (settings.placementCollapsed) updateSettings({ placementCollapsed: false });
    setActionStatus({ tone: 'notice', message: 'Click a glowing cell next to the base, then confirm in the placement panel.' });
  };

  // "Place on the board" from the Military page (src/lib/placeRequest.ts): the dashboard switched
  // here; start that piece's ordinary placement. A stored piece's PlaceablePiece carries its base,
  // so only the cells touching that base glow and accept it (rule 2) — the founder's "make sure
  // they still only place it next to the base" — and place_piece refuses anywhere else regardless.
  const placeStoredUnitRef = useRef(placeStoredUnit);
  // Kept current after each render (not during it), and before the effect below reads it.
  useEffect(() => {
    placeStoredUnitRef.current = placeStoredUnit;
  });
  useEffect(() => {
    const consume = () => {
      const id = peekPlacementRequest();
      if (id === null) return;
      // Wait for this nation's pieces to arrive before deciding; an empty list on a first render
      // is "not loaded yet", not "cannot place".
      if (placeable.length === 0 && (units ?? []).length === 0) return;
      takePlacementRequest();
      if (paused) {
        setActionStatus({ tone: 'notice', message: 'The game is paused, so nothing can be placed right now.' });
      } else if (placeable.some((p) => p.key === `unit:${id}`)) {
        placeStoredUnitRef.current({ global_id: id });
      } else {
        setActionStatus({ tone: 'error', message: 'That piece cannot be placed right now.' });
      }
    };
    consume();
    return subscribePlacementRequest(consume);
  }, [placeable, units, paused]);

  const inspectorActions: InspectorAction[] = [];
  if (paused) {
    // deliberately empty
  } else if (inspectedRow && inspectedRow.nation === nationId && inspectedRow.kind !== 'unit') {
    const target = inspectedRow;
    // Offered only when a shipment can actually be made from here: a carrier of yours stands
    // beside it, and it holds something to send (founder, 2026-12-17: too many buttons).
    const carriersHere = adjacentCarriers(
      { planetId: target.planet_id, q: target.q ?? 0, r: target.r ?? 0 }, boardRows, nationId, carrierTypes,
    );
    const stockRows: readonly { global_id?: number | null }[] =
      target.kind === 'facility' ? own.facilities : target.kind === 'settlement' ? own.settlements : [];
    const holds = storedResources(stockRows.find((x) => x.global_id === target.id) as Record<string, unknown> | undefined, STORED_RESOURCES);
    if (carriersHere.length > 0 && holds.length > 0) {
      inspectorActions.push({ key: 'ship', label: 'Create shipment', onClick: () => startShipFrom(target) });
    }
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
      } else if (inspectedCell && linkPartnerNearby(target, inspectedCell.slot)) {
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
      // Enabling takes a free worker when the facility needs one and has none (`toggleFacility`), so
      // the button says so — and is not shown at all when no worker is free (founder, 2026-12-17:
      // "if no worker is available, the enable button should not appear").
      const plan = facility.is_active ? null : enablePlan(facility, facilityTypes ?? [], own.units);
      if (plan?.kind !== 'no-worker') {
        inspectorActions.push({
          key: 'toggle',
          label: facility.is_active ? 'Disable' : plan?.kind === 'assign-worker' ? 'Enable (assigns a free worker)' : 'Enable',
          onClick: () => void toggleInspected(target),
        });
      }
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
    // A missile, ICBM or radar never moves by itself (rule 3: shipped, or attached and carried), and
    // a unit in a base, on a host or aboard a carrier is not on the board to be moved.
    const ownUnitRow = own.units.find((u) => u.global_id === unit.id);
    if (canMoveOnItsOwn(ownUnitRow, unit.type_key, hostingCompat ?? [])) {
      inspectorActions.push({ key: 'move', label: 'Move / re-route', onClick: () => startMove(unit) });
    }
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
  // The military verbs on your own unit or facility: attach or load a standalone missile/ICBM/radar,
  // store a military unit in the base it stands next to, unload a piece aboard, detach a rider.
  if (!paused && inspectedRow && inspectedRow.nation === nationId && mode !== 'link') {
    for (const verb of militaryCardVerbs(inspectedRow, militaryCtx)) {
      inspectorActions.push(
        'open' in verb
          ? { key: verb.key, label: verb.label, onClick: () => openPicker(verb.open) }
          : { key: verb.key, label: verb.label, onClick: () => void runCardCall(verb.call, verb.cardAfter) },
      );
    }
    // Launch a missile it carries (rules 8, 9); Attack, for a unit that attacks (rule 11). Plain
    // Move stays as it is, above.
    for (const verb of combatCardVerbs(inspectedRow, combatCtx)) {
      inspectorActions.push({ key: verb.key, label: verb.label, onClick: () => openCombat(verb.open), disabled: verb.disabled });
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
    for (const verb of adminVerbsFor({ role: hostControls ? profile?.role : null, piece: row, paused })) {
      inspectorActions.push({
        key: `admin-${verb}`,
        label: verb === 'rotate' && isBridgeType(row.type_key) ? 'Rotate 60°' : ADMIN_LABEL[verb],
        onClick: run[verb],
        disabled: placing,
      });
    }
  }

  const handleCellClick = (slot: number, q: number, r: number, clicks = 1, picked?: { kind: PieceKind; id: number }) => {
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
    // a click on empty ground closes the card. A click on a piece's MODEL names THAT piece — on a
    // crowded cell (`cellCrowd.ts`) the cell alone cannot say which of its pieces was meant.
    const hit = (picked && boardRows.find((b) => b.kind === picked.kind && b.id === picked.id)) || pieceAt(slot, q, r);
    // While PICKING, a click on bare ground must not close the card: it carries Confirm and Cancel,
    // and closing it would strand a half-made selection with no way to finish or abandon it. A
    // military picker keeps the card too: a bare cell is often exactly what is being chosen — and so
    // does a launch being aimed or an attack being chosen.
    if (hit || (mode !== 'link' && !picker && !combatSubject)) setInspected(hit ? { kind: hit.kind, id: hit.id } : null);
    setActionStatus(null);
    setNowTick(gameNow());

    // The HOST is exempt from the pause, and this MUST come before the guard below: the card
    // offers Move while paused (see `adminVerbsFor`), so blocking the follow-up click would offer
    // a verb that silently does nothing. `place_piece` enforces admin server-side regardless.
    if (mode === 'adminMove') {
      void adminMoveTo(slot, q, r);
      return;
    }

    // The host, with their controls on, may place a facility while paused (founder, 2026-12-17).
    if (mode === 'place' && paused && !placeBlocked) {
      previewPlacement(slot, q, r);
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
    if (isMilitaryVerb(mode)) {
      pickOnBoard({ planetId: planetIdForSlot(slot) || null, q, r }, hit);
      return;
    }
    // A launch and an attack both aim at a CELL (R2-6), at the LEVEL the click chose (R3-6): a
    // piece's model clicked → the level it is drawn at (a flyer in the air → the air above its
    // cell); the ground itself → the ground. Empty air cannot be clicked — there is nothing there.
    if (mode === 'launch' || mode === 'attack') {
      const planetId = planetIdForSlot(slot);
      if (planetId) (mode === 'launch' ? aimLaunch : aimAttack)({ planetId, q, r, level: clickedLevel(picked) });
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
    // A craft in open space can be what a picker offers: a carrier to detach a rider onto.
    if (isMilitaryVerb(mode) && !paused) {
      pickOnBoard({ planetId: piece.planetId, q: piece.q, r: piece.r }, { kind: piece.kind, id: piece.globalId });
    }
    // ...or a target: launched at, or attacked, on the cell it is drawn over right now (R2-6).
    if ((mode === 'launch' || mode === 'attack') && !paused) {
      const row = boardRows.find((b) => b.kind === piece.kind && b.id === piece.globalId);
      const drawn = row ? drawnPiece(row, { frames, now: gameNow(), unitTypes }) : null;
      if (drawn?.cell) (mode === 'launch' ? aimLaunch : aimAttack)({ ...drawn.cell, level: drawn.level });
    }
  };

  const handleSpaceClick = (point: { x: number; z: number }) => {
    const cell = travelGrid.fromWorld(point);
    const open = travelGrid.isTravelCell(cell.q, cell.r);
    const hit = open ? spacePieceAt(cell.q, cell.r) : null;
    if (hit || (!picker && !combatSubject)) setInspected(hit ? { kind: hit.kind, id: hit.id } : null);
    setActionStatus(null);
    setNowTick(gameNow());
    if (!open) return;
    if (paused) {
      setActionStatus({ tone: 'notice', message: PAUSED_NOTICE });
      return;
    }
    if (mode === 'ship') handleShipClick(null, cell.q, cell.r);
    else if (mode === 'move') handleMoveClick(null, cell.q, cell.r);
    else if (isMilitaryVerb(mode)) pickOnBoard({ planetId: null, q: cell.q, r: cell.r }, hit);
    // Open space is all air (R3-6).
    else if (mode === 'launch') aimLaunch({ planetId: null, q: cell.q, r: cell.r, level: 'air' });
    else if (mode === 'attack') aimAttack({ planetId: null, q: cell.q, r: cell.r, level: 'air' });
  };

  /**
   * The cells a piece stored in a Military Base may go on — the ones touching its base that the
   * usual rules allow (rule 2) — glowed while it is the piece chosen to place, with the cell it is
   * pending on marked. Null for every other piece.
   */
  const baseGlow = (() => {
    const base = selected?.base;
    if (mode !== 'place' || !base?.planetId) return null;
    const slot = slotOfPlanet.get(base.planetId);
    if (slot === undefined || !maps[slot]) return null;
    const cells = baseCellsFor({
      piece: selected,
      nationId,
      slot,
      planets: dbPlanets,
      map: maps[slot],
      pieces: liveBySlot[slot] ?? [],
      facing: placeFacing,
      cellOwner: cellOwnerFor(slot),
      buildRights,
    });
    const at = pending && pending.slot === slot ? { q: pending.q, r: pending.r } : null;
    return { slot, cells, selected: at };
  })();

  /** What to glow on one tile while the player is choosing a spot on it, if anything. */
  const pickHintFor = (slot: number): { cells: readonly Axial[]; selected: Axial | null } | null => {
    if (picker) return pickGlow.get(planetIdForSlot(slot)) ?? null;
    if (combatHint) return combatHint.get(planetIdForSlot(slot)) ?? null;
    return baseGlow && baseGlow.slot === slot ? baseGlow : null;
  };

  /** The targets marked on one tile (R3-6). */
  const targetsOnTile = (slot: number) => {
    const planetId = planetIdForSlot(slot);
    return planetId ? targetMarks.filter((m) => m.planetId === planetId) : [];
  };

  /**
   * The level a click aims at (R3-6): the level the clicked piece is drawn at — a flyer in the air
   * means the air above its cell — or the ground when the ground itself was clicked.
   */
  const clickedLevel = (picked: { kind: PieceKind; id: number } | undefined): AttackLevel => {
    if (!picked) return 'ground';
    const row = boardRows.find((b) => b.kind === picked.kind && b.id === picked.id);
    return (row && drawnPiece(row, { frames, now: gameNow(), unitTypes })?.level) ?? 'ground';
  };

  /** The hit flash on one tile (R2-9): its cells and ghosts, or null when nothing there is flashing. */
  const hitFlashFor = (slot: number) => {
    const planetId = planetIdForSlot(slot);
    if (!planetId) return null;
    const here = flashIn(ghosts.plan, planetId);
    return here.cells.length + here.ghosts.length > 0 ? { ...here, reducedMotion } : null;
  };
  /** The hit flash in open space. */
  const spaceFlash = flashIn(ghosts.plan, null);
  /** Destroyed pieces drawn where they were drawn: on a tile, on a flight, or parked in open space. */
  const ghostsOnTile = (slot: number) =>
    ghosts.pieces.filter((p) => p.slot === slot && p.planetId !== null && !p.crossJourney);
  const ghostFlights = ghosts.pieces.filter((p) => p.crossJourney);
  const ghostsInSpace = ghosts.pieces.filter((p) => p.planetId === null && !p.crossJourney);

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
        {/* Key light (well above the board) casts the pieces' shadows onto the planets. */}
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
              live={withHits(drawnBySlot[tile.slot] ?? [], flashPlan.tinted)}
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
              clickMap={cellPainting.painting ? computedMaps[tile.slot] : undefined}
              wasteland={wastelandBySlot[tile.slot]}
              links={linksFor(planetIdForSlot(tile.slot))}
              linkHint={linkHint && linkHint.slot === tile.slot ? linkHint : null}
              pickHint={pickHintFor(tile.slot)}
              targets={targetsOnTile(tile.slot)}
              reducedMotion={reducedMotion}
              hitFlash={hitFlashFor(tile.slot)}
              hitGhosts={ghostsOnTile(tile.slot)}
              {...clock}
            />
          );
        })}
        {/* Units FLYING between planets live in world space, not on any one spinning tile. */}
        {withHits(flights, flashPlan.tinted).map((p) => (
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
        {/* Just destroyed in flight (R2-9): red, held where it was flying when it was hit. */}
        {ghostFlights.map((p) => (
          <FlightPiece
            key={`ghost:${p.key}`}
            piece={p}
            flight={p.crossJourney!}
            pointAt={worldPointAt}
            manifest={manifest}
            gameNow={heldAt(p.frozenAt ?? 0)}
          />
        ))}
        {/* ...and so do craft PARKED out there, between the planets. */}
        {withHits(parkedInSpace, flashPlan.tinted).map((p) => (
          <LivePieceMarker
            key={p.key}
            piece={p}
            pos={hovering(worldPointOf({ p: null, q: p.q, r: p.r, ...p.point }), p.hover)}
            manifest={manifest}
            onPick={() => pickPiece(p)}
          />
        ))}
        {ghostsInSpace.map((p) => (
          <LivePieceMarker
            key={`ghost:${p.key}`}
            piece={p}
            pos={hovering(worldPointOf({ p: null, q: p.q, r: p.r, ...p.point }), p.hover)}
            manifest={manifest}
          />
        ))}
        {/* A target aimed at in open space (R3-6: open space is all air) — drawn on the plane, where its craft are. */}
        {targetMarks
          .filter((t) => t.planetId === null)
          .map((t) => (
            <TargetHighlight
              key={`target:${t.q}:${t.r}`}
              pos={worldPointOf({ p: null, q: t.q, r: t.r })}
              cellSize={CELL}
              level={t.level}
              airLift={0}
              reducedMotion={reducedMotion}
            />
          ))}
        {/* Cells of open space just hit (R2-9) — open space never turns, so world space is its frame. */}
        {spaceFlash.cells.length + spaceFlash.ghosts.length > 0 && (
          <HitFlash
            cells={spaceFlash.cells}
            ghosts={spaceFlash.ghosts}
            cellPos={(q: number, r: number) => worldPointOf({ p: null, q, r })}
            cellSize={CELL}
            manifest={manifest}
            reducedMotion={reducedMotion}
          />
        )}
        {previewFlight && (
          <FlightPreview journey={previewFlight.journey} pointAt={worldPointAt} now={previewFlight.now} />
        )}
        {/* Every nation's missiles in the air, own included (rule 12). */}
        <MissilesInFlight
          strikes={missileStrikes}
          pointAt={worldPointAt}
          manifest={manifest}
          gameNow={gameNow}
          colorFor={(nation) => pieceColor(nation, chosenColors)}
          launchYFor={missileLaunchYFor}
        />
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
        storage={
          /* Your own Military Base: ONE Storage section — its pieces, then resources (founder,
             2026-12-17). A rival's never lists its pieces: the list reads your
             own `units` rows only, which RLS limits to your nation anyway. */
          inspectedRow &&
          nationId &&
          inspectedRow.nation === nationId &&
          inspectedRow.kind === 'facility' &&
          inspectedRow.type_key === MILITARY_BASE_TYPE &&
          mode !== 'link' ? (
            <BaseStoredSection
              baseId={inspectedRow.id}
              paused={paused}
              resources={report?.stock ?? []}
              canPlace={(unitId) => placeable.some((p) => p.key === `unit:${unitId}`)}
              onPlaceOutside={placeStoredUnit}
            />
          ) : undefined
        }
      />
      <SettingsMenu
        settings={settings}
        onChange={updateSettings}
        onResetView={resetView}
        onPaintCells={hostControls && !cellPainting.painting ? cellPainting.start : undefined}
        showAdminControls={isHost}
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
      {picker && (
        <MilitaryPickerPanel
          title={picker.title}
          instructions={picker.instructions}
          groups={pickerGroups(picker)}
          empty={picker.empty}
          selectedKey={pickChosen?.key ?? null}
          onSelect={(key) => {
            setPickChoice(key);
            setPickStatus(null);
          }}
          confirmLabel={pickChosen?.confirm ?? 'Confirm'}
          onConfirm={() => void confirmPick()}
          onCancel={closePicker}
          status={pickStatus}
          busy={pickBusy}
          paused={paused}
          pausedNotice={PAUSED_NOTICE}
          // A split asks how many first (R2-7); the picker is rebuilt from the subject with it.
          count={
            picker.count
              ? {
                  ...picker.count,
                  onChange: (count: number) => {
                    setPickSubject((prev) => (prev ? { ...prev, count } : prev));
                    setPickStatus(null);
                  },
                }
              : undefined
          }
        />
      )}
      {launch && (
        <LaunchPanel
          title={salvo?.title ?? launch.title}
          subtitle={launch.subtitle}
          blocker={launch.blocker}
          suggestions={launchList}
          selectedKey={
            launchList.find(
              (s) => aimedTarget && s.spot.planetId === aimedTarget.planetId && s.spot.q === aimedTarget.q && s.spot.r === aimedTarget.r,
            )?.key ?? null
          }
          onSelect={(key) => {
            const chosen = launchList.find((s) => s.key === key);
            if (chosen) aimLaunch(chosen.spot);
          }}
          target={launch.target ? { where: launch.target.where, hits: launch.target.hits } : null}
          verdict={launch.verdict}
          canLaunch={launchCall !== null}
          onLaunch={() => void confirmLaunch()}
          onCancel={closeCombat}
          status={combatStatus}
          busy={combatBusy}
          paused={paused}
          pausedNotice={PAUSED_NOTICE}
          salvo={
            launchMissile && partner
              ? {
                  firstLabel: unitName(launchMissile),
                  partnerLabel: unitName(partner),
                  mode: salvo ? launchMode : 'one',
                  onMode: chooseLaunchMode,
                  aimingSecond,
                  onAimSecond: setAimSecond,
                  secondTarget: salvo?.secondTarget ? { where: salvo.secondTarget.where, hits: salvo.secondTarget.hits } : null,
                  secondVerdict: salvo?.secondVerdict ?? null,
                  note: salvo?.note ?? null,
                }
              : null
          }
        />
      )}
      {attack && (
        <AttackPanel
          title={attack.title}
          subtitle={attack.subtitle}
          blocker={attack.blocker}
          candidates={attack.candidates}
          selectedKey={attack.target ? spotKey(attack.target.spot) : null}
          onSelect={(key) => {
            const chosen = attack.candidates.find((c) => c.key === key);
            if (chosen) aimAttack(chosen.spot);
          }}
          target={attack.target ? { where: attack.target.where, hits: attack.target.hits } : null}
          warning={attack.warning}
          verdict={attack.verdict}
          canAttack={attack.call !== null}
          onAttack={() => void confirmAttack()}
          onCancel={closeCombat}
          status={combatStatus}
          busy={combatBusy}
          paused={paused}
          pausedNotice={PAUSED_NOTICE}
        />
      )}
      <HitAnnouncer flashing={flashing} planets={dbPlanets} nationId={nationId ?? null} />
      <IncomingMissilesLive
        strikes={missileStrikes}
        ctx={combatBase}
        gameNow={gameNow}
        intervalMs={clock.intervalMs}
        onShootDown={(strikeId, missileId) => void shootDown(strikeId, missileId)}
        statusByStrike={incomingStatus}
        onFirePair={(hostKey, shots) => void firePair(hostKey, shots)}
        statusByPair={pairStatus}
        busyKey={incomingBusy}
        paused={paused}
        pausedNotice={PAUSED_NOTICE}
      />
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
        <CellPaintPanel {...cellPainting.panel} chosenColors={chosenColors} heights={planetHeights.statuses} />
      ) : (
      <PlacementBar
        mode={mode}
        facing={placeFacing}
        onRotate={() => setFacing((f) => (selectedIsBridge ? nextBridgeFacing(bridgeFacingOf(f)) : nextFacing(f)))}
        rotateStep={selectedIsBridge ? 60 : 90}
        pendingPlacement={pending !== null}
        onConfirmPlacement={confirmPlacement}
        onCancelPlacement={() => {
          setPending(null);
          setStatus(null);
        }}
        pendingWarning={pendingWarning}
        preview={
          selected ? (
            <PiecePreview
              kind={selected.kind}
              typeKey={selected.typeKey}
              // A unit is always previewed at 0°. It cannot be turned before placing (its heading
              // comes from its route), so showing it at the facing the player last chose for a
              // BUILDING would be showing them something the board is not about to do.
              facing={selected.kind === 'unit' ? 0 : placeFacing}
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
        status={showsPausedNotice({ paused, hostControls, kind: selected?.kind }) ? { tone: 'notice', message: PAUSED_NOTICE } : status}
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
          // The bar says a picker is open and how to stop it; closing the bar stops it too.
          if (v && isMilitaryVerb(mode)) closePicker();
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

