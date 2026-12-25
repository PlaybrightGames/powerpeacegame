import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BRIDGE_DEMO_WIDTH, BridgeDemoRow } from './BridgeDemo';
import type { CSSProperties } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Grid, Html, OrbitControls, useProgress } from '@react-three/drei';
import { Vector3 } from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { usePackManifest } from './AssetModel';
import { DEFAULT_POLAR, fitPose } from './cameraFraming';
import { FittedModel } from './FittedModel';
import { cellSpan, PIECE_WORLD_SCALE, TALLEST_PIECE_WORLD_HEIGHT } from './pieceScale';
import { isTabled } from '../lib/tabledTypes';
import {
  groupLineup,
  lineup,
  lineupId,
  missingArt,
  stepIndex,
  type PieceFacts,
  type TypeKey,
} from './pieceLineup';
import {
  AboutPanel,
  FocusNav,
  MissingPanel,
  PieceCard,
  RotateControl,
  TeamColorPicker,
  YAW_STEPS,
} from './PieceDemoPanels';
import { DEFAULT_HEX_CELL_SIZE } from '../lib/planetPresets';
import type { PackManifest } from '../lib/assetResolver';
import { nationColors } from '../styleConstants';
import { supabase } from '../supabaseClient';
import { PiecePreview } from './PiecePreview';

/**
 * `/piece-demo` — the **piece lineup**: every distinct piece of art the pack ships, standing on
 * its own hex cell at the size the board would draw it.
 *
 * The planet lineup (`/asset-demo`) answers *does this read as a planet next to the others?*; this
 * answers what decides whether a piece is usable, none of which is visible in a modelling app:
 *
 *   • **does it fit its cell** — every piece is drawn at the one shared art scale
 *     (`pieceScale.ts`), so a piece authored off that scale is too big for its hex or too small to
 *     see, and the card says the percentage outright;
 *   • **does it carry its own colour** — the lineup is drawn in one nation's colour, pickable in
 *     the corner, so the team-coloured regions of the art show (`teamColor.ts`). A piece with no
 *     `#CCCCCC` marker simply shows none, which is itself the thing worth seeing;
 *   • **did we draw it ourselves** — an in-house placeholder is marked as such, shown ONCE however
 *     many types share it, and kept in its own group at the end, so the lineup cannot flatter
 *     itself;
 *   • **what is not here at all** — the missing panel reads the live `*_types` tables.
 *
 * Nothing here names a file. Pieces come from the manifest, keyed by their DB primary key, so
 * dropping a `.glb` in the pack and naming it in `manifest.json` puts it in this scene — the same
 * "no code change" contract `/asset-demo` gives planets, and the same one `Board.tsx` honours.
 * `packAssets.integration.test.ts` holds both halves of that contract: every manifest entry is a
 * file, and every piece file is in the manifest, so art that lands and is never wired up fails a
 * test instead of being quietly invisible here.
 *
 * Pieces are laid out in **families** (`groupLineup`) rather than manifest order, and clicking one
 * brings it to the middle on its own with arrows to step through the rest — both asked for by the
 * founder on 2026-12-03, and both in service of the same thing: a lineup you can read.
 *
 * The hex under each piece is a REAL board cell — flat-top, `DEFAULT_HEX_CELL_SIZE`, the same one
 * `planetLayout` tiles a planet with. Flat-top hexes are 3.00 world units corner to corner and
 * only 2.60 flat to flat, so an eye judging "does this fit" from a screenshot judges the wrong
 * axis half the time.
 *
 * Read-only: it reads the type tables to know what is missing, and writes nothing.
 */

/** Gap between neighbouring cells, in world units. */
const GAP = DEFAULT_HEX_CELL_SIZE * 1.6;

/** Pieces per row before a group wraps. A single row of two dozen needs too much zooming. */
const PER_ROW = 6;

/** Row pitch as a multiple of the cell pitch — the slack is where a group's heading sits. */
const ROW_PITCH = 1.3;

/** Rows of space between the last family and the bridge sections. */
const BRIDGE_ROW_GAP = 1.5;

/**
 * Closest the orbit controls allow, and the floor on any computed pose, so the two agree.
 *
 * It used to be 2.5 — roughly one cell away — which meant a piece that fills a quarter of its
 * cell could not be brought close enough to see AT ALL, by the viewer or by hand: "I am not
 * seeing any art for fishing boat or transport. it shows a blank cell" (founder, 2026-12-03). The
 * art was there and correct; the camera simply refused to approach it.
 */
const MIN_ORBIT = 0.5;

/** How far down the frame the lineup sits, as a fraction of its depth, to clear the notes panel. */
const OVERVIEW_DROP = 0.1;

/**
 * How high a group's heading floats, in world units.
 *
 * Set so the heading clears the tallest piece on screen: the City is 3.04 units high and reached
 * up through a label drawn at 0.4.
 */
const HEADING_HEIGHT = 1.0;

interface Slot extends PieceFacts {
  x: number;
  z: number;
  /** Position in the lineup as laid out, which is the order the viewer's arrows walk. */
  index: number;
}

/** A group's name, anchored above the first row of that group. */
interface Heading {
  title: string;
  count: number;
  x: number;
  z: number;
}

/** The laid-out lineup, plus the ground it covers so the camera can frame it. */
interface Layout {
  slots: Slot[];
  headings: Heading[];
  /** Full width (X) of everything drawn, headings included, in world units. */
  width: number;
  /** Full depth (Z). Much the larger of the two: the lineup is rows, not a square. */
  depth: number;
  /** Where the row of bridge sections ({@link BridgeDemoRow}) runs, below the last family. */
  bridgeZ: number;
}

/**
 * The lineup, one family per labelled row (wrapping at {@link PER_ROW}), centred on the origin.
 *
 * `index` is assigned in layout order rather than manifest order, so "next piece" means the next
 * one along the page.
 */
function layOut(manifest: PackManifest | null): Layout {
  const groups = groupLineup(lineup(manifest));
  const step = DEFAULT_HEX_CELL_SIZE * 2 + GAP;
  const rowStep = step * ROW_PITCH;
  const rows = groups.reduce((n, g) => n + Math.ceil(g.pieces.length / PER_ROW), 0);
  // One more row and a half below the families, for the bridge sections.
  const depth = Math.max(rows - 1, 0) * rowStep + BRIDGE_ROW_GAP * rowStep;

  const slots: Slot[] = [];
  const headings: Heading[] = [];
  let firstRow = 0;
  let index = 0;

  for (const group of groups) {
    group.pieces.forEach((piece, i) => {
      const row = Math.floor(i / PER_ROW);
      const col = i % PER_ROW;
      const inRow = Math.min(PER_ROW, group.pieces.length - row * PER_ROW);
      const width = Math.max(inRow - 1, 0) * step;
      slots.push({
        ...piece,
        x: col * step - width / 2,
        z: (firstRow + row) * rowStep - depth / 2,
        index: index++,
      });
    });
    headings.push({
      title: group.title,
      count: group.pieces.length,
      x: 0,
      z: firstRow * rowStep - depth / 2 - step * 0.62,
    });
    firstRow += Math.ceil(group.pieces.length / PER_ROW);
  }

  // What the camera has to fit: the rows, the heading above the first of them, and the half-cell
  // sticking out at each edge. Measured rather than guessed, so adding a family re-frames the
  // opening view instead of pushing a row off the bottom of the screen.
  const widest = Math.min(PER_ROW, Math.max(1, ...groups.map((g) => g.pieces.length)));
  return {
    slots,
    headings,
    bridgeZ: depth / 2,
    width: Math.max((widest - 1) * step + DEFAULT_HEX_CELL_SIZE * 2, DEFAULT_HEX_CELL_SIZE * 2, BRIDGE_DEMO_WIDTH),
    depth: Math.max(
      depth + step * 0.62 * 2 + DEFAULT_HEX_CELL_SIZE * 2,
      DEFAULT_HEX_CELL_SIZE * 2,
    ),
  };
}

/**
 * Every type key the database holds, for the missing-art list.
 *
 * Read live rather than kept in a list here: the three `*_types` tables are the game's own
 * inventory of things that can stand on the board, so a type added to the game shows up as
 * missing art without anyone remembering to update this page.
 */
function useTypeKeys(): { keys: TypeKey[]; error: string | null } {
  const [keys, setKeys] = useState<TypeKey[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([
      supabase.from('unit_types').select('unit_type'),
      // Every column, not a named list: `is_available` arrived later, and naming a column the
      // database does not have yet would fail the whole page instead of just showing no tabling.
      supabase.from('facility_types').select('*'),
      supabase.from('settlement_types').select('settlement_type'),
    ])
      .then(([units, facilities, settlements]) => {
        if (!alive) return;
        const failed = [units, facilities, settlements].find((r) => r.error);
        if (failed?.error) {
          setError(failed.error.message);
          return;
        }
        setError(null);
        setKeys([
          ...(units.data ?? []).map((r) => ({ category: 'unit_types' as const, key: r.unit_type })),
          ...(facilities.data ?? []).map((r) => ({
            category: 'facility_types' as const,
            key: r.facility_type,
            tabled: isTabled(r),
          })),
          ...(settlements.data ?? []).map((r) => ({
            category: 'settlement_types' as const,
            key: r.settlement_type,
          })),
        ]);
      })
      .catch((err: unknown) => alive && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, []);

  return { keys, error };
}

// ── Camera ───────────────────────────────────────────────────────────────────

/**
 * Looking at ONE piece: more side-on than the overview.
 *
 * A lineup is read from above — you are comparing footprints. A single piece is read from the
 * side, because that is where its height, its silhouette and its team colour are.
 */
const PIECE_POLAR = (62 * Math.PI) / 180;

/**
 * What the viewer frames: **the cell**, the same one for every piece.
 *
 * Deliberately NOT the piece's own measured size. Fitting each piece individually was tried on
 * 2026-12-03 and the founder's verdict was that "that zoom in was unnecessary, and looks bad" —
 * it also meant every step along the lineup jumped the camera to a different distance, so nothing
 * could be compared against anything. One pose for all of them keeps the whole point of the page:
 * a piece that fills a quarter of its cell LOOKS like a piece that fills a quarter of its cell.
 *
 * Getting closer is the viewer's to do, by hand: `MIN_ORBIT` is low enough to scroll right in.
 */
const PIECE_SUBJECT = {
  extent: Math.max(cellSpan().x, cellSpan().z) * 1.15,
  height: TALLEST_PIECE_WORLD_HEIGHT,
};

interface Goal {
  position: Vector3;
  target: Vector3;
}

/**
 * Ease the camera between the whole lineup and one piece.
 *
 * Both poses are **computed, not typed in** (`cameraFraming.fitPose`, the same exact fit the board
 * opens on), from the live window and the extent the layout reports — so adding a family re-frames
 * the opening view instead of pushing a row off the bottom, and a phone's tall narrow window pulls
 * back far enough on its own.
 *
 * The rig follows `focused`, **not which piece is focused**: stepping from one piece to the next
 * keeps whatever angle you had turned to, so you can walk the whole lineup comparing the same
 * face. Re-framing on every step would undo the look you just set up.
 *
 * The piece itself is never scaled up — the camera comes in. Blowing the model up would make it
 * big on screen at the cost of the one thing this page exists to show, which is how it measures
 * against a real cell.
 */
function CameraRig({
  focused,
  width,
  depth,
  controls,
}: {
  /** Is one piece being viewed on its own? */
  focused: boolean;
  /** Ground the whole lineup covers, from {@link layOut}. */
  width: number;
  depth: number;
  controls: React.RefObject<OrbitControlsImpl | null>;
}) {
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  const goal = useRef<Goal | null>(null);

  const aspect = size.width > 0 && size.height > 0 ? size.width / size.height : 1.5;
  const fovDeg = 'fov' in camera ? (camera as { fov: number }).fov : 50;

  useEffect(() => {
    const pose = focused
      ? fitPose({ x: 0, z: 0 }, PIECE_SUBJECT, {
          fovDeg,
          aspect,
          polar: PIECE_POLAR,
          margin: 1.1,
          minDistance: MIN_ORBIT,
        })
      : fitPose(
          // Centred a little BEHIND the lineup, which drops the whole thing lower in the frame
          // and leaves the top band of the canvas to the notes panel. Without it the first family
          // sits under the notes, which is where it was on 2026-12-03.
          { x: 0, z: -depth * OVERVIEW_DROP },
          { extent: width, depth, height: TALLEST_PIECE_WORLD_HEIGHT },
          // The same wider margin the board opens on: the notes, the controls and the card all
          // sit over the corners of the canvas, so a row pressed to the frame edge is half-hidden.
          { fovDeg, aspect, polar: DEFAULT_POLAR, margin: 1.2, minDistance: MIN_ORBIT },
        );
    goal.current = {
      position: new Vector3(...pose.position),
      target: new Vector3(...pose.target),
    };
    // Deliberately NOT re-framing on every window resize: that would yank the camera out of the
    // viewer's hands mid-gesture. A resize is picked up the next time the view changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused, width, depth]);

  useFrame((_, delta) => {
    const want = goal.current;
    const c = controls.current;
    if (!want || !c) return;
    // Frame-rate independent ease: the same fraction of the remaining distance per second,
    // whatever the frame rate, so a fast machine does not arrive on a different curve.
    const k = 1 - Math.pow(0.0015, Math.min(delta, 0.1));
    camera.position.lerp(want.position, k);
    c.target.lerp(want.target, k);
    c.update();
    // Stop steering once it has arrived, or the viewer could never orbit away from the pose.
    if (camera.position.distanceTo(want.position) < 0.03) goal.current = null;
  });

  return null;
}

// ── Scene ────────────────────────────────────────────────────────────────────

function LineupScene({
  slots,
  headings,
  width,
  depth,
  bridgeZ,
  manifest,
  teamColor,
  yawDeg,
  focused,
  onSelect,
  onMeasure,
  controls,
}: {
  slots: Slot[];
  headings: Heading[];
  /** Where the row of bridge sections runs. */
  bridgeZ: number;
  /** How much ground the lineup covers, so the camera can frame all of it. */
  width: number;
  depth: number;
  /** The manifest the slots came from — `FittedModel` resolves the file through it. */
  manifest: PackManifest | null;
  teamColor: string;
  yawDeg: number;
  /** The piece being viewed on its own, or null for the whole lineup. */
  focused: Slot | null;
  onSelect: (index: number) => void;
  onMeasure: (assetRef: string, mesh: { x: number; z: number }) => void;
  controls: React.RefObject<OrbitControlsImpl | null>;
}) {
  const yaw = (yawDeg * Math.PI) / 180;
  // In the viewer the piece stands at the origin, so the camera pose is the same for every piece
  // and stepping through them does not drag the view across the board.
  const shown: Slot[] = focused ? [{ ...focused, x: 0, z: 0 }] : slots;

  return (
    <>
      <ambientLight intensity={0.75} />
      <directionalLight position={[8, 14, 10]} intensity={1.5} castShadow />
      <directionalLight position={[-12, 6, -8]} intensity={0.45} />
      <Grid
        args={[200, 200]}
        cellSize={DEFAULT_HEX_CELL_SIZE}
        sectionSize={DEFAULT_HEX_CELL_SIZE * 6}
        cellColor="#1d2b3a"
        sectionColor="#2c4257"
        fadeDistance={90}
        infiniteGrid
      />

      {/* Family headings: the lineup's index, so "all the factories" is a row you can point at
          rather than something you reconstruct by reading names. Hidden in the viewer, where
          there is one piece and the card already names its group's subject. */}
      {!focused &&
        headings.map((h) => (
          <Html
            key={h.title}
            center
            position={[h.x, HEADING_HEIGHT, h.z]}
            pointerEvents="none"
            // Both, deliberately: the prop alone leaves a DOM div over the canvas that swallows
            // clicks, which is why the City — tall enough to reach up behind its own heading —
            // could not be clicked at all. Board.tsx carries the same pair for the same reason.
            style={{ pointerEvents: 'none' }}
          >
            <div style={GROUP_LABEL}>
              {h.title} <span style={GROUP_COUNT}>({h.count})</span>
            </div>
          </Html>
        ))}

      {shown.map((s) => (
        <group
          key={lineupId(s)}
          position={[s.x, 0, s.z]}
          // The whole slot takes the click, model included. The cell alone used to, which meant a
          // tall piece swallowed its own clicks: the City is twice as high as it is wide, so
          // aiming at the City missed it and aiming beside it worked.
          onClick={(e) => {
            e.stopPropagation();
            onSelect(s.index);
          }}
        >
          {/* One REAL cell: flat-top, so its corners run along X exactly as the board tiles them.
              It is also a click target in its own right — a piece can be a thin mast with almost
              nothing to hit. */}
          <mesh position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <circleGeometry args={[DEFAULT_HEX_CELL_SIZE, 6]} />
            <meshBasicMaterial
              color={focused ? '#4ea8ff' : '#2a6fb0'}
              transparent
              opacity={focused ? 0.5 : 0.28}
            />
          </mesh>
          {/* The whole lineup turns together, so a quarter turn compares the same face of every
              piece rather than scrambling the row. */}
          <group rotation={[0, yaw, 0]}>
            <FittedModel
              assetRef={s.assetRef}
              manifest={manifest}
              scale={PIECE_WORLD_SCALE}
              teamColor={teamColor}
              resourceColor={s.resourceColor}
              onMeasure={(m) => onMeasure(s.assetRef, m)}
            />
          </group>
        </group>
      ))}

      {/* The bridge is drawn section by section from one model (lib/bridgeGeometry.ts), so the
          ways a section can look are shown together below the lineup. */}
      {!focused && <BridgeDemoRow manifest={manifest} z={bridgeZ} />}

      <OrbitControls ref={controls} minDistance={MIN_ORBIT} maxDistance={400} makeDefault />
      <CameraRig focused={focused !== null} width={width} depth={depth} controls={controls} />
    </>
  );
}

/** Below this the notes and the controls cannot both have their full width. */
const NARROW_QUERY = '(max-width: 820px)';

/**
 * Is the window too narrow to give three paragraphs of preamble to?
 *
 * A hook rather than a CSS media query because every style on this page is inline, and an inline
 * style beats a stylesheet rule without `!important` — a media query here looked right and did
 * nothing (2026-12-03). Driving it from JS keeps one source of truth for the layout.
 */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.(NARROW_QUERY).matches,
  );
  useEffect(() => {
    const mq = window.matchMedia?.(NARROW_QUERY);
    if (!mq) return;
    const onChange = () => setNarrow(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return narrow;
}

/**
 * Which `PiecePreview` kind an art category belongs to — the reverse of `PIECE_CATEGORY`.
 * `loadouts` has no kind: it is a combination of pieces, not a placeable type of its own.
 */
function previewKind(category: string): 'unit' | 'facility' | 'settlement' | null {
  if (category === 'unit_types') return 'unit';
  if (category === 'facility_types') return 'facility';
  if (category === 'settlement_types') return 'settlement';
  return null;
}

export default function PieceDemo() {
  const { active, progress, item } = useProgress();
  const manifest = usePackManifest('base');
  const { keys, error } = useTypeKeys();
  const [nation, setNation] = useState('A');
  const [yawStep, setYawStep] = useState(0);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const narrow = useNarrow();
  const [showAbout, setShowAbout] = useState(!narrow);
  const [mesh, setMesh] = useState<Record<string, { x: number; z: number }>>({});
  const controls = useRef<OrbitControlsImpl | null>(null);

  const onMeasure = useCallback(
    (ref: string, m: { x: number; z: number }) => setMesh((prev) => ({ ...prev, [ref]: m })),
    [],
  );
  // Folded away on a phone and open on a desktop, and it follows the window across that line —
  // a sidebar that opens itself when there is room is less surprising than one that does not.
  // Adjusted during render when the window crosses the line (not in an effect).
  const [narrowWas, setNarrowWas] = useState(narrow);
  if (narrow !== narrowWas) {
    setNarrowWas(narrow);
    setShowAbout(!narrow);
  }

  const { slots, headings, width, depth, bridgeZ } = useMemo(() => layOut(manifest), [manifest]);
  const report = useMemo(() => missingArt(manifest, keys), [manifest, keys]);
  const yawDeg = YAW_STEPS[yawStep % YAW_STEPS.length];
  const focused = focusIndex === null ? null : (slots[focusIndex] ?? null);

  const step = useCallback(
    (delta: number) =>
      setFocusIndex((i) => (i === null ? null : stepIndex(i, delta, slots.length))),
    [slots.length],
  );

  // Arrow keys and Escape, because stepping through two dozen pieces with the mouse is a chore.
  // Ignored while a form control has focus, or the nation picker could not be driven by keyboard.
  useEffect(() => {
    if (focusIndex === null) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'Escape') setFocusIndex(null);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusIndex, step]);

  return (
    <div style={ROOT}>
      {/* These are only the values the first frame is built with — `CameraRig` computes the real
          opening pose from the layout and the window as soon as it runs. */}
      <Canvas shadows camera={{ position: [0, 26, 30], fov: 50, near: 0.1, far: 800 }}>
        <LineupScene
          slots={slots}
          headings={headings}
          width={width}
          depth={depth}
          bridgeZ={bridgeZ}
          manifest={manifest}
          teamColor={nationColors[nation]}
          yawDeg={yawDeg}
          focused={focused}
          onSelect={setFocusIndex}
          onMeasure={onMeasure}
          controls={controls}
        />
      </Canvas>

      <div style={narrow ? ABOUT_SLOT_NARROW : ABOUT_SLOT}>
        <AboutPanel
          open={showAbout}
          compact={narrow}
          onToggle={() => setShowAbout((v) => !v)}
        />
        {active && (
          <div style={LOADING}>
            loading {Math.round(progress)}% — <code>{item.split('/').pop()}</code>
          </div>
        )}
      </div>

      {/* Card and arrows stack in one corner rather than floating over the piece: a label big
          enough to say everything is big enough to hide the model it describes. */}
      {focused && (
        <div style={VIEWER_SLOT}>
          <PieceCard piece={focused} authored={mesh[focused.assetRef]} />
          {/*
            * The REAL placement thumbnail, same component the placement bar renders. It lives here
            * so it can be looked at without signing in and picking an unplaced piece — the reason
            * two broken versions of it shipped unseen.
            */}
          {previewKind(focused.category) && (
            <div style={{ width: 240 }}>
              <PiecePreview
                kind={previewKind(focused.category)!}
                typeKey={focused.key}
                facing={(yawStep % 4) * 90}
                nationId={nation}
                manifest={manifest}
              />
            </div>
          )}
          <FocusNav
            label={focused.label}
            position={focused.index + 1}
            total={slots.length}
            onPrev={() => step(-1)}
            onNext={() => step(1)}
            onExit={() => setFocusIndex(null)}
          />
        </div>
      )}

      <div style={narrow ? CONTROLS_NARROW : CONTROLS}>
        <TeamColorPicker value={nation} onChange={setNation} />
        <RotateControl yawDeg={yawDeg} onRotate={() => setYawStep((s) => s + 1)} />
        <MissingPanel report={report} total={keys.length} error={error} />
      </div>
    </div>
  );
}

// ── Styles ───────────────────────────────────────────────────────────────────
const ROOT: CSSProperties = {
  position: 'relative',
  width: '100vw',
  height: '100vh',
  background: 'radial-gradient(circle at 50% 40%, #0b1a2b 0%, #050608 70%)',
  overflow: 'hidden',
};

/** Top left and bounded, so it can never run under the controls column on the right. */
const ABOUT_SLOT: CSSProperties = {
  position: 'absolute',
  top: 16,
  left: 16,
  maxWidth: 'min(560px, calc(100vw - 300px))',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
};

/**
 * On a phone the notes are a button until they are wanted, and then they take the width — reading
 * them is the whole job at that moment, so covering the controls for a few seconds is right.
 */
const ABOUT_SLOT_NARROW: CSSProperties = {
  ...ABOUT_SLOT,
  maxWidth: 'calc(100vw - 32px)',
  zIndex: 2,
};

const LOADING: CSSProperties = {
  marginTop: 6,
  color: '#8fa3b8',
  fontSize: 11,
  textShadow: '0 1px 3px rgba(0,0,0,0.9)',
};

/** Bottom left: the card, with the step arrows under it. */
const VIEWER_SLOT: CSSProperties = {
  position: 'absolute',
  left: 16,
  bottom: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
};

/** The corner the founder asked for the colour picker in; rotate and missing stack under it. */
const CONTROLS: CSSProperties = {
  position: 'absolute',
  top: 16,
  right: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  width: 260,
};

/** Narrow enough to sit beside the notes button on a 375px screen, rather than under it. */
const CONTROLS_NARROW: CSSProperties = {
  ...CONTROLS,
  width: 'min(260px, calc(100vw - 150px))',
};

/** A family's name, floating above its row. Never a click target — the pieces are. */
const GROUP_LABEL: CSSProperties = {
  color: '#cfe0f0',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  fontSize: 12,
  letterSpacing: 1.2,
  textTransform: 'uppercase',
  whiteSpace: 'nowrap',
  textShadow: '0 1px 4px rgba(0,0,0,0.95)',
};

const GROUP_COUNT: CSSProperties = { color: '#7f93a8' };
