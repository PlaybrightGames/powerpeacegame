/**
 * Send Energy (founder, 2026-12-26): energy moves instantly from one of a nation's own pieces to any
 * settlement or facility on the board — its own or another nation's — like treasury moves between
 * nations. Both must be on the SAME planet, except energy sent straight out of a Snow Cell Power
 * Plant, which may go to any planet. The server (`send_energy`, 20261227051956) enforces all of this;
 * this module only builds the choices the dialog offers, so a player is never offered a send the
 * server would refuse. Pure: no React, no DB.
 */

/** The facility type whose energy may cross between planets. */
export const SNOW_CELL_TYPE = 'Snow Cell Power Plant';

export type EnergyPieceKind = 'settlement' | 'facility';

/** One of the sender's own pieces that can send energy now. */
export interface EnergySource {
  kind: EnergyPieceKind;
  id: number;
  label: string;
  planetId: string;
  energy: number;
  /** Energy from this piece may go to another planet (a Snow Cell Power Plant). */
  crossPlanet: boolean;
}

/** A piece energy may be sent to. */
export interface EnergyTarget {
  kind: EnergyPieceKind;
  id: number;
  label: string;
  nation: string | null;
  planetId: string;
}

interface OwnSettlement {
  global_id: number;
  owner_nation?: string | null;
  name?: string | null;
  settlement_type?: string | null;
  planet_id?: string | null;
  energy?: number | string | null;
}
interface OwnFacility {
  global_id: number;
  owner_nation?: string | null;
  facility_type?: string | null;
  type_id?: number | string | null;
  custom_name?: string | null;
  planet_id?: string | null;
  energy?: number | string | null;
}
interface BoardRow {
  kind: string;
  id: number;
  nation: string | null;
  type_key: string | null;
  type_id?: number | null;
  planet_id: string | null;
}

const num = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0) || 0);

/** The sender's own pieces on the board holding energy, most energy first. */
export function energySources(
  nationId: string | null | undefined,
  settlements: readonly OwnSettlement[],
  facilities: readonly OwnFacility[],
): EnergySource[] {
  if (!nationId) return [];
  const out: EnergySource[] = [];
  for (const s of settlements) {
    if (s.owner_nation !== nationId || !s.planet_id || num(s.energy) <= 0) continue;
    out.push({
      kind: 'settlement',
      id: s.global_id,
      label: s.name?.trim() || `${s.settlement_type ?? 'Settlement'}`,
      planetId: s.planet_id,
      energy: num(s.energy),
      crossPlanet: false,
    });
  }
  for (const f of facilities) {
    if (f.owner_nation !== nationId || !f.planet_id || num(f.energy) <= 0) continue;
    const generated = `${f.facility_type ?? 'Facility'} #${f.type_id ?? '?'}`;
    const name = f.custom_name?.trim();
    out.push({
      kind: 'facility',
      id: f.global_id,
      label: name ? `${name} (${generated})` : generated,
      planetId: f.planet_id,
      energy: num(f.energy),
      crossPlanet: f.facility_type === SNOW_CELL_TYPE,
    });
  }
  return out.sort((a, b) => b.energy - a.energy || a.label.localeCompare(b.label));
}

/**
 * Where `source` may send energy: every settlement and facility on the board on its planet (any
 * planet, for a Snow Cell Power Plant), except itself and facility types that hold no resources.
 * Own pieces first, then by nation.
 */
export function energyTargets(
  source: Pick<EnergySource, 'kind' | 'id' | 'planetId' | 'crossPlanet'> | null,
  board: readonly BoardRow[],
  nationId: string | null | undefined,
  noResourceTypes: ReadonlySet<string>,
  planetName: (planetId: string) => string,
): EnergyTarget[] {
  if (!source) return [];
  const out: EnergyTarget[] = [];
  for (const p of board) {
    if (p.kind !== 'settlement' && p.kind !== 'facility') continue;
    if (!p.planet_id) continue;
    if (p.kind === source.kind && p.id === source.id) continue;
    if (!source.crossPlanet && p.planet_id !== source.planetId) continue;
    if (p.kind === 'facility' && p.type_key && noResourceTypes.has(p.type_key)) continue;
    const who = p.nation === nationId ? 'Yours' : `Nation ${p.nation ?? '?'}`;
    const where = source.crossPlanet ? ` · ${planetName(p.planet_id)}` : '';
    out.push({
      kind: p.kind,
      id: p.id,
      nation: p.nation,
      planetId: p.planet_id,
      label: `${who} · ${p.type_key ?? p.kind} #${p.type_id ?? '?'}${where}`,
    });
  }
  const mine = (t: EnergyTarget) => (t.nation === nationId ? 0 : 1);
  return out.sort((a, b) => mine(a) - mine(b) || (a.nation ?? '').localeCompare(b.nation ?? '') || a.label.localeCompare(b.label));
}
