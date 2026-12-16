/**
 * comboChoices.ts — which pre-attached combinations the host may hand a nation (founder's rule 1,
 * 2026-12-15: "host is allowed to add pre-attached pieces along with regular pieces … no
 * pre-attached pieces can be built").
 *
 * A combination is a manifest `loadouts` entry: a host type carrying a list of riders. The host
 * picks one and the server's `admin_add_combo` creates the host and its riders attached to it. The
 * list offered here is the manifest's, narrowed to what the server would accept, so the host is
 * never shown a combination that can only fail:
 *
 *   • the entry is well formed (a host and a non-empty rider list — {@link isLoadout});
 *   • its host is a unit or facility type in this game, and every rider a unit type in this game
 *     (tabled types are refused by the database — `src/lib/tabledTypes.ts`);
 *   • `hosting_compat` lets that host carry exactly those riders — the `check_unit_hosting`
 *     trigger's rules, read through {@link attachRefusal}, one rider at a time.
 *
 * The server re-checks all of it; when the two disagree, its sentence is what the host sees.
 *
 * Pure: no React, no fetch.
 */
import type { PackManifest } from '../lib/assetResolver';
import { isLoadout, type LoadoutRider } from '../lib/loadouts';
import { MILITARY_BASE_TYPE, attachRefusal, isMilitaryClass } from '../lib/militaryState';
import { isTabled } from '../lib/tabledTypes';
import type { FacilityType, HostingCompat, UnitType } from '../types';

/** One combination the host may add. */
export interface ComboChoice {
  /** The manifest `key` — unique among loadouts. */
  key: string;
  /** What the host reads: the manifest's `display_name`, else its key. */
  label: string;
  /** The host's type key (`unit_types` or `facility_types`). */
  host: string;
  /** Which table the host is a row of. */
  hostKind: 'unit' | 'facility';
  /**
   * True when the host may be put straight into a Military Base, stored dormant: a unit of a
   * military class (default D8). A facility host, or a non-military unit, never can.
   */
  storable: boolean;
  riders: LoadoutRider[];
}

/**
 * Why `riders` cannot all ride on `host` together, or null when they can. Adds them one at a time
 * through {@link attachRefusal}, exactly as attaching them one by one would meet the trigger.
 */
export function comboRefusal(
  compat: readonly HostingCompat[],
  host: string,
  riders: readonly LoadoutRider[],
): string | null {
  const current: LoadoutRider[] = [];
  for (const rider of riders) {
    for (let i = 0; i < rider.count; i++) {
      const refusal = attachRefusal(compat, host, rider.type, current);
      if (refusal) return refusal;
      const held = current.find((r) => r.type === rider.type);
      if (held) held.count += 1;
      else current.push({ type: rider.type, count: 1 });
    }
  }
  return null;
}

/**
 * The combinations the host may add, sorted by label (labels start with the host, so each host's
 * combinations sit together, and "1 Cruise Missile" comes before "2 Cruise Missiles").
 *
 * `compat` empty means `hosting_compat` has not been read (it loads with the other reference
 * tables): the compatibility step is then skipped rather than hiding every combination, and the
 * server's trigger decides.
 */
export function comboChoices(
  manifest: PackManifest | null | undefined,
  unitTypes: readonly Pick<UnitType, 'unit_type' | 'class' | 'is_available'>[],
  facilityTypes: readonly Pick<FacilityType, 'facility_type' | 'is_available'>[],
  compat: readonly HostingCompat[],
): ComboChoice[] {
  if (!manifest) return [];
  const units = new Map(unitTypes.filter((t) => !isTabled(t)).map((t) => [t.unit_type, t]));
  const facilities = new Set(facilityTypes.filter((t) => !isTabled(t)).map((t) => t.facility_type));
  const seen = new Set<string>();
  const out: ComboChoice[] = [];

  for (const entry of manifest.loadouts ?? []) {
    if (!entry || !isLoadout(entry) || seen.has(entry.key)) continue;
    const hostUnit = units.get(entry.host);
    const hostKind = hostUnit ? 'unit' : facilities.has(entry.host) ? 'facility' : null;
    if (!hostKind) continue;
    if (!entry.riders.every((r) => units.has(r.type))) continue;
    if (compat.length > 0 && comboRefusal(compat, entry.host, entry.riders) !== null) continue;
    seen.add(entry.key);
    out.push({
      key: entry.key,
      label: typeof entry.display_name === 'string' && entry.display_name.trim() ? entry.display_name : entry.key,
      host: entry.host,
      hostKind,
      storable: hostKind === 'unit' && isMilitaryClass(hostUnit),
      riders: entry.riders.map((r) => ({ type: r.type, count: r.count })),
    });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
}

/** "2 × Cruise Missile", "1 × Defense Radar and 2 × Cruise Missile" — the panel's `n × Type` style. */
export function ridersText(riders: readonly LoadoutRider[]): string {
  const parts = riders.map((r) => `${r.count} × ${r.type}`);
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** The nation's Military Bases among its pieces — where a storable combination may be put. */
export function militaryBases<T extends { kind: string; piece_type: string }>(pieces: readonly T[] | null): T[] {
  return (pieces ?? []).filter((p) => p.kind === 'facility' && p.piece_type === MILITARY_BASE_TYPE);
}
