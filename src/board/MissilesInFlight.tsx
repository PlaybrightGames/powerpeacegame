/**
 * MissilesInFlight — every missile in the air, every nation's, drawn on the board (founder's rule
 * 12, 2026-12-15: "Missiles should be visible to all players in flight").
 *
 * Each `missile_strikes` row still flying is drawn by the E0 helper `missileFlight`: a strike flies
 * straight from where its host was when it launched to its target cell, read live so it chases the
 * cell round as its planet turns (D28), and comes down on it at `impact_interval`; an intercept flies
 * to the point where it meets its strike. Positions run on GAME time, so a paused game freezes them
 * mid-air like every other journey. Ahead of each one a faint line shows where it is going.
 *
 * Drawn on a smooth, parabola-like ARC over that straight ground track (founder, round 3 — R3-4:
 * "the pointy part needs to face down when its on its way down, and up only when its on its way up,
 * with a smooth turning transition at the peak"): `missileArcAt` lifts it 4·peak·s·(1 − s) above the
 * line (peak a quarter of the distance, clamped — `src/lib/missileArc.ts`) and turns the nose along
 * the arc's exact tangent. The nose LEADS: the model is hung from its tip, so the tip is what traces
 * the arc and touches the target. An interceptor ends at the height its strike is drawn at when
 * they meet (`strikeDrawnHeightAt`), so the two arcs touch in mid-air. Visual only: where a missile
 * is in XZ — what range, interception and hits are measured by — is the unchanged ground track.
 *
 * Like every flight on the board, it moves whatever the player's reduced-motion setting: its place
 * in the air is game state, not decoration.
 *
 * The missile's own art comes from the pack manifest (`unit_types` → "Cruise Missile", "ICBM") at the
 * one shared piece scale, taking its nation's colour; a type with no art is drawn as a small cone in
 * that colour, so nothing in the air is ever invisible. Both are modelled nose-up (+Y), fins at the
 * bottom (`cruise_missile.glb`, `icbm.glb`), which is the axis `noseRotation` turns.
 *
 * Drawn for looking only: a missile cannot be clicked — the Incoming missiles panel is where one is
 * acted on.
 */
import { useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import type { Group } from 'three';
import type { MissileStrike } from '../types';
import { assetRefForKey, type PackManifest } from '../lib/assetResolver';
import { FittedModel } from './FittedModel';
import { AIR_CRUISE_ALTITUDE, PIECE_WORLD_SCALE } from './pieceScale';
import { missileArcAt, missileArcPath, missileFlight, strikeDrawnHeightAt, strikeEndLift, type PointAt } from './journey';
import { missilesToDraw } from './combatBoard';
import { strikeNumber } from '../lib/combat';
import { useGameTick } from './useGameTick';

export interface MissilesInFlightProps {
  /** The provider's flying `missile_strikes` rows, every nation's. */
  strikes: readonly MissileStrike[];
  /** Where a route step is at a game time: the same angles the tiles are drawn at. */
  pointAt: PointAt;
  manifest: PackManifest | null;
  /** The time the GAME is at — frozen while paused. */
  gameNow: () => number;
  /** A nation's piece colour. */
  colorFor: (nationId: string) => string;
}

export function MissilesInFlight({ strikes, pointAt, manifest, gameNow, colorFor }: MissilesInFlightProps) {
  // Its own once-a-second clock, for the lines ahead and for dropping a missile that has landed or
  // been met: ticking the whole board for this would re-render it on every screen (rule 12).
  const now = useGameTick(gameNow, strikes.length > 0);
  const drawn = useMemo(() => missilesToDraw(strikes, now), [strikes, now]);
  if (drawn.length === 0) return null;
  return (
    <group name="missiles-in-flight">
      {drawn.map((s) => (
        <MissileInFlight
          key={s.id}
          strike={s}
          meetY={meetHeight(s, strikes, pointAt)}
          endY={strikeEndLift(s, AIR_CRUISE_ALTITUDE)}
          pointAt={pointAt}
          artRef={manifest ? assetRefForKey(manifest, 'unit_types', s.missile_type) : null}
          manifest={manifest}
          gameNow={gameNow}
          now={now}
          color={colorFor(s.nation_id)}
        />
      ))}
    </group>
  );
}

/**
 * The height an interceptor is drawn meeting its strike at: the strike's own arc height at the
 * meeting time, so the two touch in mid-air. 0 (the ground track) when it is a strike, or its
 * strike is no longer in the rows.
 */
function meetHeight(row: MissileStrike, strikes: readonly MissileStrike[], pointAt: PointAt): number {
  if (row.kind !== 'intercept' || row.target_strike_id == null) return 0;
  const target = strikes.find((s) => s.id === row.target_strike_id);
  const meetAt = strikeNumber(row.meet_interval);
  if (!target || meetAt === null) return 0;
  return strikeDrawnHeightAt(target, meetAt, pointAt, strikeEndLift(target, AIR_CRUISE_ALTITUDE)) ?? 0;
}

/** The small cone a missile with no art is drawn as: pointing along +Y, like the art. */
const MARKER_RADIUS = 0.28;
const MARKER_LENGTH = 1.1;

function MissileInFlight({
  strike,
  meetY,
  endY,
  pointAt,
  artRef,
  manifest,
  gameNow,
  now,
  color,
}: {
  strike: MissileStrike;
  /** An interceptor: the height it meets its strike at. */
  meetY: number;
  /** A strike: how far above its target cell it lands — sky height for an air strike (R3-7). */
  endY: number;
  pointAt: PointAt;
  artRef: string | null;
  manifest: PackManifest | null;
  gameNow: () => number;
  now: number;
  color: string;
}) {
  const ref = useRef<Group>(null);
  /** The art's length in world units, once measured: it hangs this far behind its tip. */
  const [length, setLength] = useState(0);
  const flight = useMemo(() => missileFlight(strike, pointAt, 0, meetY, endY), [strike, pointAt, meetY, endY]);
  const ahead = useMemo(() => (flight ? missileArcPath(flight, now, 32) : []), [flight, now]);

  useFrame(() => {
    const g = ref.current;
    if (!g || !flight) return;
    const at = missileArcAt(flight, gameNow());
    // Landed or met: gone from the air, even before the sweep marks the row.
    g.visible = !at.arrived;
    g.position.set(at.position[0], at.position[1], at.position[2]);
    // Nose along the arc: tipped from upright by (90° − pitch), then turned to the heading.
    g.rotation.set(at.rotation.x, at.rotation.y, 0, 'YXZ');
  });

  if (!flight) return null;
  return (
    <>
      {ahead.length >= 2 && (
        <Line points={ahead} color={color} lineWidth={1.4} dashed dashSize={0.8} gapSize={0.6} transparent opacity={0.55} />
      )}
      <group ref={ref} name={`missile-${strike.id}`}>
        {artRef ? (
          <FittedModel
            assetRef={artRef}
            manifest={manifest}
            scale={PIECE_WORLD_SCALE}
            teamColor={color}
            lift={-length}
            onMeasure={(m) => setLength(m.y * PIECE_WORLD_SCALE)}
          />
        ) : (
          <mesh position={[0, -MARKER_LENGTH / 2, 0]}>
            <coneGeometry args={[MARKER_RADIUS, MARKER_LENGTH, 12]} />
            <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.35} />
          </mesh>
        )}
      </group>
    </>
  );
}
