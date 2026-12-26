/**
 * incomingList.ts — the incoming missiles the Military screen lists (`MILITARY_DESIGN.md` §5.2 E2:
 * "the military dashboard lists incoming missiles too (same helper)").
 *
 * WHICH missiles are incoming is decided by `incomingStrikes` and `radarCoverage` in
 * `src/lib/combat.ts`, the same helpers the board's Incoming missiles panel uses, so the two
 * screens never disagree: another nation's strike still in the air whose target a radar of yours
 * watches — planet-wide for a radar on any placed host, everywhere for one on a Missile Satellite
 * (rule 7; D13). This module only words them for a list: where it is aimed, when it lands, what it
 * does, and which of your pieces stand where it will land.
 *
 * Pure: no React, no I/O.
 */
import type { Facility, MissileStrike, Planet, Settlement, Unit } from '../../types';
import { incomingStrikes, type IncomingStrike, type RadarCoverage } from '../../lib/combat';
import { formatIntervals } from '../../lib/gameClock';
import { axialDistance } from '../../lib/hex';
import { isParked, unitState } from '../../lib/militaryState';
import { facilityNameWithType, unitNameWithType } from '../../lib/pieceNames';
import { effectiveLevel, levelCellPhrase, type AttackLevel } from '../../lib/attackLevels';
import { withCapitalArticle } from '../../lib/lineOfSight';
import { leavesWasteland } from '../../lib/wasteland';

type PlanetLike = Pick<Planet, 'planet_id' | 'name'>;

/** One incoming missile, in words. */
export interface IncomingRow {
  id: number;
  /** "Cruise Missile" / "ICBM" / "Nuclear Warhead". */
  missile: string;
  /** "Nation B". */
  from: string;
  /** "a cell on Acra" / "the air above a cell on Acra" / "a cell of open space" — never the cell's coordinates (founder). */
  target: string;
  /** Intervals until it lands (never negative). */
  landsIn: number;
  impactInterval: number;
  /** A Cruise Missile can be shot down; an ICBM always hits (D14). */
  interceptable: boolean;
  /** "25 damage" / "100 damage on the cell, 25 to each piece in the cells touching it". */
  effect: string;
  /** Your pieces standing where it will hit (the cell, and for an ICBM the cells around it). */
  yoursThere: string[];
}

/** "Acra" — or the planet's id while it has no name. */
function planetName(planets: readonly PlanetLike[], planetId: string): string {
  return planets.find((p) => p.planet_id === planetId)?.name?.trim() || planetId;
}

/** The level a strike hits (R3-7): the one it was aimed at; open space is all air. */
const strikeLevel = (strike: Pick<MissileStrike, 'planet_id' | 'level'>): AttackLevel =>
  effectiveLevel(strike.planet_id ?? null, strike.level);

/**
 * Where a strike is aimed, as a player reads it: "a cell on Acra" / "the air above a cell on Acra"
 * (R3-7) / "a cell of open space". Players are never shown a cell's coordinates (founder; review
 * 2026-12-15, F6) — the board shows the cell.
 */
export function strikeTargetLabel(strike: Pick<MissileStrike, 'planet_id' | 'level'>, planets: readonly PlanetLike[]): string {
  return levelCellPhrase(strike.planet_id ? planetName(planets, strike.planet_id) : null, strikeLevel(strike));
}

/**
 * A unit held mid-air (a paused flight: no clock, its first step marked "a", or in open space) — at
 * the AIR level (R3-6). A parked unit otherwise stands on the ground.
 */
function heldInAir(u: Pick<Unit, 'route' | 'departed_interval' | 'arrives_interval'>): boolean {
  const route = u.route;
  if (!Array.isArray(route) || route.length < 2) return false;
  if (u.departed_interval != null || u.arrives_interval != null) return false;
  const first = route[0] as { p?: string | null; a?: boolean } | undefined;
  return !!first && (first.a === true || first.p === null);
}

/** What it does when it lands (rules 8 and 9). */
export function strikeEffect(
  strike: Pick<MissileStrike, 'damage' | 'splash_damage' | 'splash_radius'> &
    Partial<Pick<MissileStrike, 'missile_type' | 'planet_id' | 'level'>>,
): string {
  const damage = Number(strike.damage ?? 0);
  const splash = Number(strike.splash_damage ?? 0);
  const radius = Number(strike.splash_radius ?? 0);
  const main = `${Number.isFinite(damage) ? damage : 0} damage`;
  // A Nuclear Warhead on a planet's ground leaves it unusable for good — the one thing worth knowing
  // before it lands (2026-12-25).
  const waste = leavesWasteland(strike) ? '; that ground becomes nuclear wasteland for the rest of the game' : '';
  if (!(splash > 0) || !(radius > 0)) return main + waste;
  const around = radius === 1 ? 'the cells touching it' : `the cells within ${radius} of it`;
  return `${main} on the cell, ${splash} to each piece in ${around}${waste}`;
}

/** The nation's own rows, for "your pieces there". */
export interface OwnBoardPieces {
  units: readonly Unit[];
  facilities: readonly Facility[];
  settlements: readonly Settlement[];
}

/** "Mine (Settlement #2)". */
function settlementLabel(s: Pick<Settlement, 'settlement_type' | 'type_id' | 'name'>): string {
  const generated = `${s.settlement_type ?? 'Settlement'} #${s.type_id ?? '?'}`;
  const name = s.name?.trim();
  return name && name !== generated ? `${name} (${generated})` : generated;
}

/**
 * Your pieces standing where a strike will hit: on its target cell, or — for a missile that
 * splashes (an ICBM) — within its splash radius, in the same frame (the same planet, or open space).
 *
 * Only pieces that STAND there: facilities, settlements, and units parked on the cell at game time
 * `t`. A unit on the move is hit where it is drawn at the moment of impact (founder, 2026-12-15,
 * Q4), which a list cannot promise, so it is left out rather than guessed at. Riders and stored
 * units are not on the board and are not listed (a combo is named by its host).
 *
 * R3-7: only the LEVEL it was aimed at — a ground strike on a planet never names a flyer held in
 * the air there, and an air strike names only those (open space is all air).
 */
export function ownPiecesInReach(
  strike: Pick<MissileStrike, 'planet_id' | 'q' | 'r' | 'splash_damage' | 'splash_radius' | 'level'>,
  own: OwnBoardPieces,
  t: number | null,
): string[] {
  if (!Number.isInteger(strike.q) || !Number.isInteger(strike.r)) return [];
  const target = { q: strike.q as number, r: strike.r as number };
  const radius = Number(strike.splash_damage ?? 0) > 0 ? Math.max(0, Number(strike.splash_radius ?? 0)) : 0;
  const frame = strike.planet_id ?? null;
  const within = (p: { planet_id: string | null; q: number | null; r: number | null }) =>
    (p.planet_id ?? null) === frame &&
    Number.isInteger(p.q) &&
    Number.isInteger(p.r) &&
    axialDistance({ q: p.q as number, r: p.r as number }, target) <= radius;

  const level = strikeLevel(strike);
  const onPlanet = frame !== null;
  const out: string[] = [];
  if (!onPlanet || level === 'ground') {
    for (const s of own.settlements) if (within(s)) out.push(settlementLabel(s));
    for (const f of own.facilities) if (within(f)) out.push(facilityNameWithType(f));
  }
  for (const u of own.units) {
    if (unitState(u) !== 'placed' || !isParked(u, t)) continue;
    if (onPlanet && heldInAir(u) !== (level === 'air')) continue;
    if (within(u)) out.push(unitNameWithType(u));
  }
  return out;
}

/**
 * The incoming missiles a nation's radar sees at game time `t`, soonest first, worded for a list.
 * Empty when the radar covers nothing (no radar on a placed host) or nothing is in the air.
 */
export function incomingRows(
  strikes: readonly MissileStrike[],
  nationId: string | null,
  coverage: RadarCoverage,
  t: number,
  planets: readonly PlanetLike[],
  own: OwnBoardPieces,
): IncomingRow[] {
  return incomingStrikes(strikes, nationId, coverage, t).map((inc: IncomingStrike) => ({
    id: inc.strike.id,
    missile: inc.strike.missile_type,
    from: `Nation ${inc.strike.nation_id}`,
    target: strikeTargetLabel(inc.strike, planets),
    landsIn: Math.max(0, inc.impactInterval - t),
    impactInterval: inc.impactInterval,
    interceptable: inc.interceptable,
    effect: strikeEffect(inc.strike),
    yoursThere: ownPiecesInReach(inc.strike, own, t),
  }));
}

/**
 * How a listed missile can be stopped, for the Military screen (founder, 2026-12-16, R2-1/R2-2):
 * only a Cruise Missile is shot down, only by a Cruise Missile, and shooting down uses one of the
 * interceptor's host's attacks for the interval — "any combat even if 'defensive' still counts as
 * attack". Firing it is done on the board, where the interceptors and their reach are drawn.
 */
export function shootDownNote(interceptable: boolean, missile = 'ICBM'): string {
  return interceptable
    ? 'Can be shot down by one of your Cruise Missiles in range; it uses one of its host’s attacks this interval. Use Incoming missiles on the board.'
    : `${withCapitalArticle(missile)} cannot be shot down.`;
}

/** True when the nation's radar watches anything at all. */
export function coversAnything(coverage: RadarCoverage): boolean {
  return coverage.everywhere || coverage.planets.size > 0;
}

/** "everywhere" / "Acra and Magister" — what the radar watches, for the panel's lead line. */
export function coverageLabel(coverage: RadarCoverage, planets: readonly PlanetLike[]): string {
  if (coverage.everywhere) return 'every planet and open space';
  const names = [...coverage.planets].map((id) => planetName(planets, id)).sort((a, b) => a.localeCompare(b));
  if (names.length <= 1) return names[0] ?? 'nothing';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * "Lands in 1.4 intervals (about 6 min)" — the minutes only while the clock runs; a paused game is
 * frozen and so is every missile in it.
 */
export function landsInLabel(landsIn: number, intervalMs: number, running: boolean): string {
  const intervals = formatIntervals(landsIn);
  const base = landsIn <= 0 ? 'Landing now' : `Lands in ${intervals}`;
  if (!running) return landsIn <= 0 ? base : `${base} (game paused)`;
  if (landsIn <= 0 || !(intervalMs > 0)) return base;
  const minutes = (landsIn * intervalMs) / 60_000;
  const about = minutes < 1 ? 'under a minute' : `about ${Math.ceil(minutes)} min`;
  return `${base} (${about})`;
}
