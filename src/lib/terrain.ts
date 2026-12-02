/**
 * terrain.ts — the terrain-TYPE (biome) layer and movement DOMAINS.
 *
 * Type is the second per-hex data layer (`ART_SPEC.md` §3), orthogonal to elevation:
 * type = *what kind of ground*, layer = *how high*. It is authored as an invisible
 * vertex-colour layer in Blender and baked into `mapData` (see `./mapData.ts`).
 *
 * ⚠️ PLACEHOLDER: this `TerrainType` set is illustrative. The canonical list (and the
 * vertex-colour → type mapping) come from the type dictionary, still pending game-design.
 * Nothing depends on these exact names except the placeholder tables in `./tuning.ts`.
 */

/**
 * Terrain/biome kind of a hex. PLACEHOLDER set — final list comes from the dictionary.
 *
 * Chosen to cover the biomes visible on the physical boards: open water (`ocean`), green
 * lowlands (`plain`) and denser green (`forest`), dry tan land (`desert`), rising ground
 * (`hill`) up to grey rock (`mountain`), white caps (`snow`), plus `swamp` (soft/slow flat
 * ground) and `space` (off-planet). A barren moon reuses plain/hill/mountain with a grey
 * render palette rather than its own type.
 */
export type TerrainType =
  | 'ocean'
  | 'plain'
  | 'forest'
  | 'desert'
  | 'hill'
  | 'mountain'
  | 'snow'
  | 'swamp'
  | 'space';

/** All terrain types, stable order. */
/**
 * Water a piece cannot come to rest on.
 *
 * Flyers CROSS water freely — the passability table lets air into every terrain, and it has to:
 * the planets are mostly ocean and a route that could not cross it would barely move. What a
 * flyer may not do is STOP there: a plane parked on the sea is as wrong as a truck driving into
 * it (founder, 2026-11-29). Trucks need no such rule because water is simply impassable to them.
 */
export function isWater(type: TerrainType): boolean {
  return type === 'ocean';
}

export const TERRAIN_TYPES: readonly TerrainType[] = [
  'ocean',
  'plain',
  'forest',
  'desert',
  'hill',
  'mountain',
  'snow',
  'swamp',
  'space',
] as const;

/**
 * The movement domain a piece operates in — decides which types it may enter: land, water, or air.
 *
 * There is deliberately **no separate `space` domain.** The founder's "air" and "space" units move
 * by identical rules; their only difference is REACH — whether the flyer may leave its planet — which
 * is orthogonal to the movement domain and is modelled as a per-unit **capability** (a
 * `can_leave_planet` flag on `unit_types`, consumed only by the cross-planet router), not by
 * splitting the domain. So `air` covers every flyer; the Plane is just an `air` unit whose
 * `can_leave_planet` is false.
 */
export type Domain = 'surface' | 'sea' | 'air';

/** All domains, stable order. */
export const DOMAINS: readonly Domain[] = ['surface', 'sea', 'air'] as const;

/** True for the flying domain — pieces that fly over terrain (ignore ground surcharge/elevation). */
export function isFlying(domain: Domain): boolean {
  return domain === 'air';
}
