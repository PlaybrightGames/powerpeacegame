/**
 * bakedPlanets.ts — load baked planet art and hand it to the board as a `GeneratedPlanet`.
 *
 * The board's four planets come from `generatePlanet` (procedural). A slot listed in
 * {@link BAKED_SLOTS} instead renders **authored art**, loaded as a continuous field
 * (`src/lib/planetField.ts`) and wrapped in the same interface — so `BiomePlanet`, placement,
 * pathfinding and `toMapData` all carry on unchanged. Art and procedure are interchangeable.
 *
 * Loading is async where generation is synchronous, which is the one real seam: the board renders
 * the procedural planet for that slot until the field arrives, then swaps. A failed or malformed
 * fetch logs and leaves the procedural planet in place, so a missing bake degrades to the old
 * board rather than an empty one.
 */
import { useEffect, useState } from 'react';
import { fieldPlanet, loadPlanetField, type FieldPlanetOptions } from '../lib/planetField';
import type { GeneratedPlanet } from '../lib/generatePlanet';

/** Board slot → the baked planet key in `public/packs/base/maps/<key>.field.json`. */
export const BAKED_SLOTS: Readonly<Record<number, string>> = {
  0: 'acra_test',     // Planet Acra
  1: 'magister_test', // Planet Magister
  // Slot 2 is Planet Quoron — no art yet, so it draws the procedural planet.
  3: 'zy_test',       // Moon Zy: the moon and the open frontier (planets.p3)
};

/** Where a baked field lives, honouring Vite's `base` the same way the pack manifest does. */
export function fieldUrl(key: string, baseUrl: string = import.meta.env.BASE_URL): string {
  const b = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${b}packs/base/maps/${key}.field.json`;
}

/**
 * A baked slot: the planet the rules read, plus how far its ART has to be lowered to agree with it.
 *
 * They are handed over together because they are two halves of one fact. The field's zero is the
 * lowest surface a ray reached; the renderer seats the art by its lowest geometry. Anywhere those
 * differ, a piece drawn at a field height stands inside the ground unless the art moves down by
 * `artSinkY`. See `PlanetFieldData.baseOffset`.
 */
export interface BakedSlot {
  planet: GeneratedPlanet;
  /** World units to lower this slot's art by. 0 when art and data already share a ground plane. */
  artSinkY: number;
}

const cache = new Map<string, Promise<BakedSlot>>();

function fetchPlanet(key: string, options: FieldPlanetOptions, baseUrl: string): Promise<BakedSlot> {
  const url = fieldUrl(key, baseUrl);
  let pending = cache.get(url);
  if (!pending) {
    pending = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`baked planet "${key}": ${res.status} at ${url}`);
        return res.json();
      })
      .then((raw) => {
        const data = loadPlanetField(raw);
        return {
          planet: fieldPlanet(data, options),
          // `baseOffset` is normalised by the radius, exactly like `heights`, so it scales with
          // whatever radius this slot renders at rather than the one it was baked at.
          artSinkY: data.baseOffset * (options.worldRadius ?? 0),
        };
      });
    pending.catch(() => cache.delete(url)); // don't cache a transient failure
    cache.set(url, pending);
  }
  return pending;
}

/**
 * Load every planet in {@link BAKED_SLOTS}, keyed by slot. Slots still loading (or failed) are
 * absent, so the caller falls back to its procedural planet for them.
 */
export function useBakedPlanets(options: FieldPlanetOptions): Record<number, BakedSlot> {
  const { worldRadius, cellSize, reliefScale, profile } = options;
  const [slots, setSlots] = useState<Record<number, BakedSlot>>({});

  useEffect(() => {
    let alive = true;
    const opts: FieldPlanetOptions = { worldRadius, cellSize, reliefScale, profile };
    for (const [slot, key] of Object.entries(BAKED_SLOTS)) {
      fetchPlanet(key, opts, import.meta.env.BASE_URL)
        .then((baked) => {
          if (alive) setSlots((prev) => ({ ...prev, [Number(slot)]: baked }));
        })
        .catch((err) => console.error('[bakedPlanets]', err));
    }
    return () => {
      alive = false;
    };
  }, [worldRadius, cellSize, reliefScale, profile]);

  return slots;
}
