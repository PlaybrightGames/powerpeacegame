/**
 * hitFlash.ts — which hit cells the board flashes red, for how long, and what it draws there
 * (founder, 2026-12-16: "To indicate a piece/cell got hit, the piece/cell should turn red for a few
 * seconds, then if its damage is enough to destroy it, it will disappear. If the cell that got hit
 * has no piece, only the cell should turn red for a few seconds." — `MILITARY_DESIGN.md` §8.1 R2-9).
 *
 * Every hit is a `board_hits` row, visible to every player (rule 12): an attack's cell, a missile's,
 * and each cell an ICBM's blast touched. For each NEW one the board, for {@link HIT_FLASH_MS}:
 *   - flashes the cell red (a pulse; a steady red outline under `prefers-reduced-motion`);
 *   - tints every piece the hit landed on that is still standing;
 *   - draws a red GHOST of every piece it destroyed, where it was drawn when it was hit — its row is
 *     already gone — then lets it disappear (on its cell, when the board never drew it).
 * An empty cell flashes alone.
 *
 * "New" is judged on this device: a flash starts when the board first SEES a hit, so a read that
 * arrives a second late still gives the full few seconds. A hit already older than
 * {@link HIT_FRESH_MS} when first seen (the board was opened after it) does not flash at all.
 *
 * Pure: no React, no three.js, no I/O. The clock comes in as an argument.
 */
import type { BoardHit, BoardHitPiece, Planet } from '../types';
import type { LivePiece, PieceKind } from './livePieces';

/** How long a hit stays red: the founder's "a few seconds". */
export const HIT_FLASH_MS = 3000;
/** A hit first seen later than this after it happened is history, not news: it does not flash. */
export const HIT_FRESH_MS = 10_000;
/**
 * One pulse of a flashing cell. Well under three flashes a second (WCAG 2.1 2.3.1, Three Flashes):
 * 800 ms is 1.25 a second.
 */
export const HIT_PULSE_MS = 800;
/** The red of a hit: the cell, the tint on a piece, and a destroyed piece's ghost. */
export const HIT_RED = '#ff3b30';

const PIECE_KINDS: readonly PieceKind[] = ['unit', 'facility', 'settlement'];

// ── Reading a hit ────────────────────────────────────────────────────────────────────────────────

/**
 * A hit's `pieces` as well-formed entries. The column is `jsonb`, so it is read defensively: an
 * entry without a known kind or a whole-number id is dropped rather than drawn wrong.
 */
export function hitPieces(raw: unknown): BoardHitPiece[] {
  if (!Array.isArray(raw)) return [];
  const out: BoardHitPiece[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const kind = p.kind;
    const id = typeof p.id === 'string' ? Number(p.id) : p.id;
    if (typeof kind !== 'string' || !(PIECE_KINDS as readonly string[]).includes(kind)) continue;
    if (typeof id !== 'number' || !Number.isInteger(id)) continue;
    const facing = typeof p.facing === 'string' ? Number(p.facing) : p.facing;
    out.push({
      kind: kind as PieceKind,
      id,
      piece_type: typeof p.piece_type === 'string' && p.piece_type !== '' ? p.piece_type : null,
      nation: typeof p.nation === 'string' ? p.nation : null,
      layer: typeof p.layer === 'number' && Number.isFinite(p.layer) ? p.layer : null,
      facing: typeof facing === 'number' && Number.isFinite(facing) ? facing : null,
      destroyed: p.destroyed === true,
    });
  }
  return out;
}

/** The piece a hit entry names, as the board keys pieces: `kind:id` (`LivePiece.key`). */
export const hitPieceKey = (p: Pick<BoardHitPiece, 'kind' | 'id'>): string => `${p.kind}:${p.id}`;

// ── When a hit flashes ───────────────────────────────────────────────────────────────────────────

/** A hit and the moment (this device's clock, ms) its flash began. */
export interface FlashingHit {
  hit: BoardHit;
  startedAt: number;
}

/**
 * Record when each hit was first seen: `nowMs` for a hit seen fresh, `-Infinity` for one already
 * older than `freshMs` (it never flashes). Hits seen before keep their start; hits no longer read
 * (out of the read window) are forgotten. Returns a new map; `prev` is not changed.
 *
 * Age is `created_at` on this device's clock — which the game clock already trusts. A `created_at`
 * that cannot be read counts as fresh: showing a flash beats losing one.
 */
export function noteHits(
  prev: ReadonlyMap<number, number>,
  hits: readonly BoardHit[],
  nowMs: number,
  freshMs: number = HIT_FRESH_MS,
): Map<number, number> {
  const next = new Map<number, number>();
  for (const hit of hits) {
    const known = prev.get(hit.id);
    if (known !== undefined) {
      next.set(hit.id, known);
      continue;
    }
    const age = nowMs - Date.parse(hit.created_at);
    next.set(hit.id, Number.isFinite(age) && age > freshMs ? -Infinity : nowMs);
  }
  return next;
}

/** The hits flashing at `nowMs`: started, and not yet {@link HIT_FLASH_MS} old. Oldest first. */
export function flashingHits(
  hits: readonly BoardHit[],
  starts: ReadonlyMap<number, number>,
  nowMs: number,
  durationMs: number = HIT_FLASH_MS,
): FlashingHit[] {
  const out: FlashingHit[] = [];
  for (const hit of hits) {
    const startedAt = starts.get(hit.id);
    if (startedAt === undefined || !Number.isFinite(startedAt)) continue;
    const elapsed = nowMs - startedAt;
    if (elapsed >= 0 && elapsed < durationMs) out.push({ hit, startedAt });
  }
  return out.sort((a, b) => a.startedAt - b.startedAt || a.hit.id - b.hit.id);
}

/** When the next of these flashes ends (ms), or null when none is flashing — when to look again. */
export function nextFlashEnd(flashing: readonly FlashingHit[], durationMs: number = HIT_FLASH_MS): number | null {
  if (flashing.length === 0) return null;
  return Math.min(...flashing.map((f) => f.startedAt + durationMs));
}

/** Two lists of flashes that draw the same: the same hits, started at the same moments. */
export function sameFlashing(a: readonly FlashingHit[], b: readonly FlashingHit[]): boolean {
  return a.length === b.length && a.every((f, i) => f.hit.id === b[i].hit.id && f.startedAt === b[i].startedAt);
}

// ── What a flash draws ───────────────────────────────────────────────────────────────────────────

/** A cell to flash red — on the ground, or at sky height for a hit on the air above it (R3-6). */
export interface FlashCell {
  /** For React; never shown. */
  key: string;
  planetId: string | null;
  q: number;
  r: number;
  /** The level hit: the ground tile, or the air above it (drawn at sky height). */
  level: 'ground' | 'air';
  /** When its flash began — what the pulse is timed from. */
  startedAt: number;
}

/** A red ghost of a destroyed piece, where it stood when it was hit. */
export interface HitGhost {
  /** `kind:id` of the piece that is gone. */
  key: string;
  planetId: string | null;
  q: number;
  r: number;
  kind: PieceKind;
  /** The level it was hit at: a flyer's ghost is drawn at sky height. */
  level: 'ground' | 'air';
  /** The art-manifest key of its type. */
  typeKey: string;
  /** Planet-local quarter-turn, degrees. */
  facing: number;
  startedAt: number;
}

/** Everything flashing right now. */
export interface HitFlashPlan {
  cells: FlashCell[];
  ghosts: HitGhost[];
  /** `kind:id` of each piece hit that is still standing: drawn red until its flash ends. */
  tinted: ReadonlySet<string>;
}

const cellKey = (planetId: string | null, q: number, r: number, level: string): string => `${planetId ?? 'space'}:${q}:${r}:${level}`;

/** The level a hit is at: open space is all air; a planet row from before R3-6 has none — the ground. */
const hitLevel = (planetId: string | null, level: unknown): 'ground' | 'air' =>
  planetId === null || level === 'air' ? 'air' : 'ground';

/**
 * What the board draws for the hits flashing now. A cell level hit twice flashes once, from its
 * latest hit (its pulse starts again); the ground and the air above it flash apart (R3-6). A
 * destroyed piece leaves one ghost, and is never also tinted.
 */
export function hitFlashPlan(flashing: readonly FlashingHit[]): HitFlashPlan {
  const cells = new Map<string, FlashCell>();
  const ghosts = new Map<string, HitGhost>();
  const hitStanding = new Set<string>();
  for (const { hit, startedAt } of flashing) {
    if (!Number.isInteger(hit.q) || !Number.isInteger(hit.r)) continue;
    const planetId = hit.planet_id ?? null;
    const level = hitLevel(planetId, hit.level);
    const key = cellKey(planetId, hit.q, hit.r, level);
    const cell = cells.get(key);
    if (!cell || cell.startedAt <= startedAt) cells.set(key, { key, planetId, q: hit.q, r: hit.r, level, startedAt });
    for (const piece of hitPieces(hit.pieces)) {
      const pieceKey = hitPieceKey(piece);
      if (!piece.destroyed) {
        hitStanding.add(pieceKey);
        continue;
      }
      if (!piece.piece_type) continue; // nothing to draw it with
      const ghost = ghosts.get(pieceKey);
      if (ghost && ghost.startedAt > startedAt) continue;
      ghosts.set(pieceKey, {
        key: pieceKey,
        planetId,
        q: hit.q,
        r: hit.r,
        kind: piece.kind,
        level: hitLevel(hit.planet_id ?? null, piece.level ?? hit.level),
        typeKey: piece.piece_type,
        facing: piece.facing ?? 0,
        startedAt,
      });
    }
  }
  const tinted = new Set([...hitStanding].filter((k) => !ghosts.has(k)));
  return { cells: [...cells.values()], ghosts: [...ghosts.values()], tinted };
}

// ── A ghost where the piece was drawn ────────────────────────────────────────────────────────────

/**
 * When each destroyed piece was hit, by `kind:id`: the GAME time `toGameTime` reads from the latest
 * hit that names it destroyed (`created_at` is the server's moment of the hit). A hit whose time
 * cannot be read gives none.
 */
export function destroyedAt(hits: readonly BoardHit[], toGameTime: (wallMs: number) => number): Map<string, number> {
  const out = new Map<string, number>();
  for (const hit of hits) {
    const wall = Date.parse(hit.created_at);
    if (!Number.isFinite(wall)) continue;
    const at = toGameTime(wall);
    if (!Number.isFinite(at)) continue;
    for (const piece of hitPieces(hit.pieces)) {
      if (!piece.destroyed) continue;
      const key = hitPieceKey(piece);
      out.set(key, Math.max(out.get(key) ?? -Infinity, at));
    }
  }
  return out;
}

/**
 * The destroyed pieces the board keeps drawing, red, WHERE THEY WERE DRAWN when they were hit (review,
 * 2026-12-16): a flyer at its height, a unit part-way down its road, a paused flight hovering, a craft
 * in open space. A ghost built from the hit alone knows only the cell, and dropped a flyer onto the
 * ground.
 *
 * `before` and `after` are the board's pieces at its last look and now. A piece in `before` that is
 * gone from `after`, and that a hit names destroyed (`destroyed`, from {@link destroyedAt}), is
 * remembered as a copy marked `hit` and held at the game time it was hit (`frozenAt`). A remembered
 * piece is forgotten once no hit read names it destroyed. Returns `prev` itself when nothing changed.
 */
export function rememberDestroyed<P extends LivePiece>(
  prev: ReadonlyMap<string, P>,
  before: readonly P[],
  after: readonly P[],
  destroyed: ReadonlyMap<string, number>,
): ReadonlyMap<string, P> {
  let changed = false;
  const next = new Map<string, P>();
  for (const [key, piece] of prev) {
    if (destroyed.has(key)) next.set(key, piece);
    else changed = true;
  }
  const still = new Set(after.map((p) => p.key));
  for (const piece of before) {
    const at = destroyed.get(piece.key);
    if (at === undefined || still.has(piece.key) || next.has(piece.key)) continue;
    next.set(piece.key, { ...piece, hit: true, frozenAt: at });
    changed = true;
  }
  return changed ? next : prev;
}

/**
 * A plan's ghosts split two ways: the pieces the board remembers ({@link rememberDestroyed}) are
 * drawn as they were drawn (`pieces`); the rest — a piece the board never drew, say it opened just
 * after — keep the ghost on its cell (`plan`). The SAME plan when none is remembered.
 */
export function ghostsAsDrawn<P extends LivePiece>(
  plan: HitFlashPlan,
  remembered: ReadonlyMap<string, P>,
): { pieces: P[]; plan: HitFlashPlan } {
  const pieces = plan.ghosts.map((g) => remembered.get(g.key)).filter((p): p is P => p !== undefined);
  if (pieces.length === 0) return { pieces, plan };
  return { pieces, plan: { ...plan, ghosts: plan.ghosts.filter((g) => !remembered.has(g.key)) } };
}

/** The part of a plan on one planet (`planetId`), or in open space (`null`). */
export function flashIn(plan: HitFlashPlan, planetId: string | null): { cells: FlashCell[]; ghosts: HitGhost[] } {
  return {
    cells: plan.cells.filter((c) => c.planetId === planetId),
    ghosts: plan.ghosts.filter((g) => g.planetId === planetId),
  };
}

/**
 * Pieces to draw, each just-hit one marked `hit` so it is drawn red. The SAME array when none of
 * them is tinted, so a board with nothing flashing re-renders nothing for it.
 */
export function withHits<P extends Pick<LivePiece, 'key' | 'hit'>>(pieces: P[], tinted: ReadonlySet<string>): P[] {
  if (tinted.size === 0 || !pieces.some((p) => tinted.has(p.key))) return pieces;
  return pieces.map((p) => (tinted.has(p.key) ? { ...p, hit: true } : p));
}

/**
 * How strongly a flashing cell is drawn `elapsedMs` into its flash: a fill that pulses
 * ({@link HIT_PULSE_MS}) under a steady outline — or, under `prefers-reduced-motion`, the steady red
 * outline alone, no pulse (R2-9). Both 0 once the flash is over.
 */
export function flashOpacity(elapsedMs: number, reducedMotion: boolean, durationMs: number = HIT_FLASH_MS): { fill: number; ring: number } {
  if (!(elapsedMs >= 0) || elapsedMs >= durationMs) return { fill: 0, ring: 0 };
  if (reducedMotion) return { fill: 0, ring: 0.95 };
  const wave = 0.5 + 0.5 * Math.cos((2 * Math.PI * elapsedMs) / HIT_PULSE_MS);
  return { fill: 0.2 + 0.45 * wave, ring: 0.95 };
}

// ── In words ─────────────────────────────────────────────────────────────────────────────────────

const CAUSE_WORDS: Record<string, string> = {
  attack: 'was attacked',
  missile: 'was struck by a missile',
  blast: 'was caught in a missile’s blast',
};

/**
 * A hit in one sentence, for players who cannot see the flash (it is announced politely): where,
 * how, and what happened to each piece — never the cell's coordinates (founder). "A cell on Acra was
 * struck by a missile: Tank (Nation B) destroyed; Tier I Factory (yours) hit."
 */
export function hitSentence(
  hit: BoardHit,
  ctx: { planets: readonly Pick<Planet, 'planet_id' | 'name'>[]; nationId: string | null },
): string {
  const planet = ctx.planets.find((p) => p.planet_id === hit.planet_id)?.name ?? 'a planet';
  const where =
    hit.planet_id == null
      ? 'A cell of open space'
      : hit.level === 'air'
        ? `The air above a cell on ${planet}`
        : `A cell on ${planet}`;
  const how = CAUSE_WORDS[hit.cause] ?? 'was hit';
  const pieces = hitPieces(hit.pieces);
  if (pieces.length === 0) return `${where} ${how}: nothing was ${hit.planet_id != null && hit.level === 'air' ? 'flying' : 'standing'} there.`;
  const what = pieces
    .map((p) => {
      const owner = p.nation == null ? '' : p.nation === ctx.nationId ? ' (yours)' : ` (Nation ${p.nation})`;
      return `${p.piece_type ?? p.kind}${owner} ${p.destroyed ? 'destroyed' : 'hit'}`;
    })
    .join('; ');
  return `${where} ${how}: ${what}.`;
}
