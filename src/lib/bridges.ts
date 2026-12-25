/**
 * bridges.ts — the rules of the Bridge piece (founder, 2026-12-24/25; `BRIDGE_PLAN.md`).
 *
 * A bridge is built ONE SECTION at a time; a section is a facility of type {@link BRIDGE_TYPE} that
 * stands on one cell, facing one of the six hex directions. Sections on neighbouring cells that face
 * along the same line JOIN into one bridge, up to {@link MAX_BRIDGE_SECTIONS} long.
 *
 *   - A bridge carries traffic only when it is COMPLETE: the cell past each end, along its line, is
 *     land (a cell of the planet that is not water and has no bridge section of its own).
 *   - Anyone's driving pieces may use a complete bridge, getting on and off at its ENDS only — never
 *     from the side — and crossing it costs a flat step per cell, with no climb (founder: "climbing
 *     here should not cost anything").
 *   - Boats pass under it as a rule; nothing about a bridge changes how a boat moves.
 *   - Each end of a section is drawn as a RAMP where it meets land, joins seamlessly where the next
 *     section continues the line, and is BROKEN off where neither is there (a gap left by a destroyed
 *     section, or a bridge not yet finished).
 *
 * Pure: no React, no three.js, no DB. The server enforces placement (`place_piece`) and destruction
 * (`apply_damage`); movement, like all movement, is checked here in the client.
 */
import { axialAdd, type Axial } from './hex';
import type { PlanetMap } from './mapData';
import { isWater } from './terrain';

/** The facility type key of one bridge section (`facility_types.facility_type`). */
export const BRIDGE_TYPE = 'Bridge';

/** The most sections one bridge may join (founder: "min is one cell and max is 3"). */
export const MAX_BRIDGE_SECTIONS = 3;

/**
 * The six facings a section may take, in degrees — the six hex directions of the board's flat-topped
 * grid. A facing `f` points the model's long axis along planet-local `(cos f, sin f)` in (x, z)
 * (`facingRotationY` draws it at `rotation.y = -f`), which for these six is exactly a neighbour.
 * Other structures still turn in 90° steps.
 */
export const BRIDGE_FACINGS: readonly number[] = [30, 90, 150, 210, 270, 330];

/** True when `typeKey` is a bridge section. */
export const isBridgeType = (typeKey: string | null | undefined): boolean => typeKey === BRIDGE_TYPE;

/** True when `facing` is one of the six legal bridge facings. */
export const isBridgeFacing = (facing: number): boolean => BRIDGE_FACINGS.includes(facing);

/**
 * The next facing on the placement bar's rotate button for a bridge: round the six directions.
 * Anything not already a bridge facing (a building's quarter turn, carried over) starts at 30.
 */
export function nextBridgeFacing(facing: number): number {
  const i = BRIDGE_FACINGS.indexOf(facing);
  return i === -1 ? BRIDGE_FACINGS[0] : BRIDGE_FACINGS[(i + 1) % BRIDGE_FACINGS.length];
}

/** A legal bridge facing for whatever the bar holds: kept if it already is one, else the first. */
export const bridgeFacingOf = (facing: number): number => (isBridgeFacing(facing) ? facing : BRIDGE_FACINGS[0]);

/**
 * The step along a section's line, for a facing. A bridge is the same both ways round, so facings
 * 180° apart share an axis: 30/210 → (1,0), 90/270 → (0,1), 150/330 → (−1,1). Null for a facing that
 * is not a bridge facing.
 */
export function bridgeAxis(facing: number): Axial | null {
  if (!isBridgeFacing(facing)) return null;
  switch (facing % 180) {
    case 30:
      return { q: 1, r: 0 };
    case 90:
      return { q: 0, r: 1 };
    default:
      return { q: -1, r: 1 };
  }
}

/** One placed (or being placed) section, as the board knows it. */
export interface BridgeSectionInput {
  key: string;
  q: number;
  r: number;
  facing: number;
}

/** How one end of a section is drawn and behaves. */
export type BridgeEnd = 'ramp' | 'join' | 'broken';

/** Everything the board needs about one section. */
export interface BridgeSectionInfo {
  key: string;
  q: number;
  r: number;
  facing: number;
  /** One step along the line (see {@link bridgeAxis}). */
  axis: Axial;
  /** Identifies the bridge this section belongs to; equal for every section of one bridge. */
  chainId: string;
  /** The bridge's cells in order along `axis`, from the `minus` end to the `plus` end. */
  chain: readonly Axial[];
  /** Land at both ends — the bridge carries traffic. */
  complete: boolean;
  /** This section's two ends: toward `-axis` and toward `+axis`. */
  ends: { minus: BridgeEnd; plus: BridgeEnd };
  /** The land cells the bridge's two ends touch, where there is land. */
  landEnds: readonly Axial[];
}

/** The sections of one planet, looked up by cell. */
export interface BridgeIndex {
  /** The section on `(q, r)`, or undefined. */
  at(q: number, r: number): BridgeSectionInfo | undefined;
  readonly sections: readonly BridgeSectionInfo[];
}

const key = (q: number, r: number): string => `${q},${r}`;
const sub = (a: Axial, b: Axial): Axial => ({ q: a.q - b.q, r: a.r - b.r });
const neg = (a: Axial): Axial => ({ q: -a.q, r: -a.r });
const same = (a: Axial, b: Axial): boolean => a.q === b.q && a.r === b.r;

/** An empty index — a planet with no bridges. */
export const NO_BRIDGES: BridgeIndex = { at: () => undefined, sections: [] };

/**
 * Join the sections on one planet into bridges and work out each one's ends.
 *
 * `map` supplies the terrain that decides whether a bridge's end touches land. A section whose facing
 * is not a bridge facing is skipped (it cannot be drawn or joined; the server never stores one).
 */
export function buildBridgeIndex(sections: readonly BridgeSectionInput[], map: PlanetMap | null): BridgeIndex {
  const byCell = new Map<string, BridgeSectionInput & { axis: Axial }>();
  for (const s of sections) {
    const axis = bridgeAxis(s.facing);
    if (!axis) continue;
    byCell.set(key(s.q, s.r), { ...s, axis });
  }
  if (byCell.size === 0) return NO_BRIDGES;

  /** A section at `cell` facing along the same line as `axis`. */
  const along = (cell: Axial, axis: Axial) => {
    const s = byCell.get(key(cell.q, cell.r));
    return s && same(s.axis, axis) ? s : undefined;
  };
  /** Land: a cell of the planet, not water, with no section of its own. */
  const isLand = (cell: Axial): boolean => {
    if (byCell.has(key(cell.q, cell.r))) return false;
    const tile = map?.tileAt(cell.q, cell.r);
    return tile !== undefined && !isWater(tile.type);
  };

  const info = new Map<string, BridgeSectionInfo>();
  for (const s of byCell.values()) {
    if (info.has(key(s.q, s.r))) continue;
    // Walk to the minus end, then collect the chain toward plus.
    let start: Axial = { q: s.q, r: s.r };
    for (;;) {
      const prev = axialAdd(start, neg(s.axis));
      if (!along(prev, s.axis)) break;
      start = prev;
    }
    const chain: Axial[] = [];
    for (let c: Axial = start; along(c, s.axis); c = axialAdd(c, s.axis)) chain.push(c);

    const beforeStart = axialAdd(chain[0], neg(s.axis));
    const afterEnd = axialAdd(chain[chain.length - 1], s.axis);
    const minusLand = isLand(beforeStart);
    const plusLand = isLand(afterEnd);
    const landEnds = [...(minusLand ? [beforeStart] : []), ...(plusLand ? [afterEnd] : [])];
    const chainId = chain.map((c) => key(c.q, c.r)).join('>');

    chain.forEach((c, i) => {
      const at = byCell.get(key(c.q, c.r))!;
      info.set(key(c.q, c.r), {
        key: at.key,
        q: c.q,
        r: c.r,
        facing: at.facing,
        axis: s.axis,
        chainId,
        chain,
        complete: minusLand && plusLand,
        ends: {
          minus: i > 0 ? 'join' : minusLand ? 'ramp' : 'broken',
          plus: i < chain.length - 1 ? 'join' : plusLand ? 'ramp' : 'broken',
        },
        landEnds,
      });
    });
  }

  const all = [...info.values()];
  return { at: (q, r) => info.get(key(q, r)), sections: all };
}

/**
 * How many sections the bridge through `(q, r)` would have if a section facing `facing` stood there —
 * the server's own count (`place_piece`), so a 4th section is refused on the click. `except` names a
 * section to leave out (the one being re-oriented on its own cell).
 */
export function chainLengthIfPlaced(
  sections: readonly BridgeSectionInput[],
  q: number,
  r: number,
  facing: number,
  except?: string,
): number {
  const axis = bridgeAxis(facing);
  if (!axis) return 1;
  const cells = new Set(
    sections
      .filter((s) => s.key !== except && bridgeAxis(s.facing) !== null && same(bridgeAxis(s.facing)!, axis))
      .map((s) => key(s.q, s.r)),
  );
  let n = 1;
  for (const dir of [axis, neg(axis)]) {
    for (let c = axialAdd({ q, r }, dir); cells.has(key(c.q, c.r)); c = axialAdd(c, dir)) n += 1;
  }
  return n;
}

/**
 * What the bridges say about a DRIVING piece stepping from `from` to the neighbouring `to`:
 *
 *   - `null` — neither cell has a section; terrain decides as usual.
 *   - `'free'` — a step along a complete bridge: on at an end, across, or off at an end. It costs one
 *     flat step whatever the terrain or height (the deck is level, and getting on is free).
 *   - `'blocked'` — anything else touching a section: onto or off it from the side, or onto a bridge
 *     that is not complete.
 *
 * Only driving pieces ask; boats pass under and flyers pass over.
 */
export function bridgeStep(index: BridgeIndex, from: Axial, to: Axial): 'free' | 'blocked' | null {
  const toB = index.at(to.q, to.r);
  const fromB = index.at(from.q, from.r);
  if (!toB && !fromB) return null;
  const d = sub(to, from);
  if (toB) {
    const alongLine = same(d, toB.axis) || same(d, neg(toB.axis));
    const sameBridge = !fromB || fromB.chainId === toB.chainId;
    return toB.complete && alongLine && sameBridge ? 'free' : 'blocked';
  }
  const alongLine = same(d, fromB!.axis) || same(d, neg(fromB!.axis));
  return fromB!.complete && alongLine ? 'free' : 'blocked';
}

/** True when a driving piece may stand on `(q, r)` because a complete bridge's deck is there. */
export function onBridgeDeck(index: BridgeIndex, q: number, r: number): boolean {
  return index.at(q, r)?.complete === true;
}
