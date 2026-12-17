import { STORED_RESOURCES } from '../../lib/inventory';
import { toggleFacility } from './facilityToggle';
import { facilityMaxHealth, refinesLabel } from '../../lib/pieceStats';
import { useState } from 'react';
import { useGameData } from '../../GameContext';
import { Facility } from '../../types'; 
import '../../styles/economyStyles.css';
import { resourceColors } from '../../styleConstants';
import { additiveTextColor } from '../../styleConstants';
import { useMemo } from 'react';
// Single source of truth for resource ordering — see FACILITY_RESOURCE_ORDER below.
import { DISPLAY_RESOURCES } from './NationalResourceFlowTable';
import { InfoTooltip } from '../InfoTooltip';
import { RenamePieceDialog } from '../RenamePieceDialog';
import { facilityName, facilityTypeLabel } from '../../lib/pieceNames';

// The one list, shared with the board's piece card and ship panel (src/lib/inventory.ts).
const STORAGE_RESOURCES = STORED_RESOURCES;

// Helper mapping function to convert UI display names into the new backend keys
const getBackendKey = (resourceName: string): string => {
  const compoundWords: Record<string, string> = {
    'Copper Ore': 'copper_ore',
    'Gold Ore': 'gold_ore',
    'Iron Ore': 'iron_ore',
    'Aluminum Ore': 'aluminum_ore',
    'Titanium Ore': 'titanium_ore',
    'Platinum Ore': 'platinum_ore',
    'Uranium Ore': 'uranium_ore',
    'Diamond Ore': 'diamond_ore'
  };

  if (compoundWords[resourceName]) {
    return compoundWords[resourceName];
  }

  // Single word columns are now lowercase
  return resourceName.toLowerCase();
};

// ---------------------------------------------------------------------------
// Facility display ordering (playtest feedback)
// ---------------------------------------------------------------------------
// Playtest ask: facilities should read in a predictable order instead of "whatever
// order the rows came back in, actives first".
//   1. Factories first, HIGHEST tier first (so Tier IV sits leftmost in the grid).
//   2. Then facilities grouped by the resource they produce, in the SAME order the
//      player already reads in the National Resource Balance table — EXCEPT Energy,
//      which is pinned to the BOTTOM.
// The logic below is pure and exported so it can be unit-tested without rendering.

/**
 * Resource order, DERIVED from the national table's `DISPLAY_RESOURCES` rather than
 * copied. The playtest requirement is that facilities sort in the same order the player
 * already reads there, so the two must agree by construction — a duplicated literal
 * would drift silently the first time a resource is added or reordered.
 *
 * 'Energy' is filtered out rather than reordered: it is pinned last, below even
 * unrecognised outputs (see `facilityResourceRank`).
 */
export const FACILITY_RESOURCE_ORDER = DISPLAY_RESOURCES.filter(r => r !== 'Energy');

/**
 * Facilities mostly produce the RAW form of a resource (a Copper Mine outputs
 * "Copper Ore", not "Copper"), while the national table lists the refined form. Map
 * raw → refined so a mine sorts where the player expects to find it. Mirrors the
 * `convertToRaw` map in NationalResourceFlowTable.tsx, read in the other direction.
 *
 * Coal and Methane have no row of their own in the national table; their only sink is
 * Energy (Coal Power Plant / Gas Power Plant), and Gas — the other energy feedstock —
 * already maps to Energy via `convertToRaw`, so they are grouped with Energy too.
 */
const RAW_TO_DISPLAY_RESOURCE: Record<string, string> = {
  'iron ore': 'Steel',
  'aluminum ore': 'Aluminum',
  'copper ore': 'Copper',
  'platinum ore': 'Platinum',
  'titanium ore': 'Titanium',
  'gold ore': 'Gold',
  'diamond ore': 'Diamond',
  'uranium ore': 'Uranium',
  'oil': 'Fuel',
  'gas': 'Energy',
  'natural gas': 'Energy',
  'coal': 'Energy',
  'methane': 'Energy',
};

const RESOURCE_RANK: Record<string, number> = {};
FACILITY_RESOURCE_ORDER.forEach((res, i) => { RESOURCE_RANK[res.toLowerCase()] = i; });

/** Anything we don't recognise (and anything with no output at all) sorts after the known resources… */
const UNRANKED_RESOURCE_RANK = FACILITY_RESOURCE_ORDER.length;
/** …and Energy sorts after even that, i.e. dead last. */
const ENERGY_RESOURCE_RANK = UNRANKED_RESOURCE_RANK + 1;

const ROMAN_TIERS: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4 };

/**
 * Tier is encoded in the facility_type string ("Tier III Factory"). Returns 1–4, or 0
 * for a facility with no tier. Case- and spacing-insensitive; the alternation is
 * longest-first so "Tier III" is never read as "Tier I".
 */
export function parseFacilityTier(facilityType: string | null | undefined): number {
  if (!facilityType) return 0;
  const match = /\btier[\s-]+(iv|iii|ii|i)\b/i.exec(facilityType);
  return match ? ROMAN_TIERS[match[1].toLowerCase()] : 0;
}

/**
 * Position of a facility's output in the national-table order. Lower sorts earlier.
 * Energy is always last; unknown / absent outputs sit just above it.
 */
export function facilityResourceRank(outputType: string | null | undefined): number {
  const normalized = (outputType ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (!normalized) return UNRANKED_RESOURCE_RANK;

  const mapped = (RAW_TO_DISPLAY_RESOURCE[normalized] ?? normalized).toLowerCase();
  if (mapped === 'energy') return ENERGY_RESOURCE_RANK;
  return RESOURCE_RANK[mapped] ?? UNRANKED_RESOURCE_RANK;
}

/** The only facts about a facility that the display order depends on. */
export interface FacilityOrderKey {
  /** e.g. "Tier III Factory" / "Copper Mine" — tier is parsed out of this. */
  facilityType: string;
  /** The facility TYPE's output_type ("Copper Ore"), or null for non-producers. */
  outputType: string | null;
  isActive: boolean;
  typeId: number;
}

/**
 * Sort comparator: tier (high→low) → resource (national-table order, Energy last) →
 * active before inactive → stable by type name + id.
 */
export function compareFacilityOrder(a: FacilityOrderKey, b: FacilityOrderKey): number {
  const byTier = parseFacilityTier(b.facilityType) - parseFacilityTier(a.facilityType);
  if (byTier !== 0) return byTier;

  const byResource = facilityResourceRank(a.outputType) - facilityResourceRank(b.outputType);
  if (byResource !== 0) return byResource;

  // Same tier and same resource: keep the previous behaviour of showing live
  // facilities before disabled ones…
  if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;

  // …then a deterministic order, so the grid doesn't reshuffle between renders.
  const byName = a.facilityType.localeCompare(b.facilityType);
  return byName !== 0 ? byName : a.typeId - b.typeId;
}

/** Non-mutating sort of any facility-like rows, given a way to read their order key. */
export function orderFacilities<T>(items: T[], keyOf: (item: T) => FacilityOrderKey): T[] {
  return [...items].sort((a, b) => compareFacilityOrder(keyOf(a), keyOf(b)));
}

const containsResource = (facilityGID: number, facilities: Facility[], queryRes: string): boolean => {
  const facility = facilities.find(f => f.global_id === facilityGID);
  if (!facility) return false;

  return STORAGE_RESOURCES.some(res => {
    if (res.toLowerCase().includes(queryRes.toLowerCase())) {
      const backendKey = getBackendKey(res);
      const amount = facility[backendKey as keyof Facility]?? 0;
      
      return amount > 0;
    }
    return false;
  });
};

const getHealthGradient = (percentage: number): string => {
  if (percentage > 60) return 'linear-gradient(90deg, #2e7d32, #4caf50)';
  if (percentage > 30) return 'linear-gradient(90deg, #ff9800, #ffeb3b)';
  return 'linear-gradient(90deg, #c62828, #ef5350)';
};

export function FacilityTable() {
  const { facilities, facilityTypes, units, refresh } = useGameData();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  
  // The facility being renamed (a Military Base or HQ is a facility too).
  const [renamingFacility, setRenamingFacility] = useState<Facility | null>(null);

  const [searchQuery, setSearchQuery] = useState<string>('');

  /**
   * Enable / disable a facility, auto-staffing it if it needs a worker and has none.
   *
   * Every branch REFETCHES on success. It used to rely on the realtime subscription to bring the
   * change back, which is why this looked broken: the RPCs were working and the screen simply never
   * updated. Realtime is not currently delivering (see the board's `place_piece` path, which was
   * changed the same way) — and even once it is, a write made HERE should not wait on a round-trip
   * through the WAL to show its own result.
   */
  const handleToggle = async (facility: Facility) => {
  setErrorMsg(null);
  // One implementation, shared with the board's piece card — see ./facilityToggle.
  const problem = await toggleFacility(facility, facilityTypes, units);
  if (problem) setErrorMsg(problem);
  else await refresh();
};

  const getOperatingCost = (facility: Facility): number => {
    const typeDef = facilityTypes.find((t: any) => t.facility_type === facility.facility_type);
    return Number(typeDef?.oc_interval ?? 0);
  };

  const filteredFacilities = useMemo(() => {
    return (facilities || [])
      .filter(f => {
        const query = searchQuery.toLowerCase();
        const typeDef = facilityTypes.find((t: any) => t.facility_type === f.facility_type);
        return (
          f.facility_type?.toLowerCase().includes(query) ||
          f.type_id?.toString().includes(query) ||
          typeDef?.output_type?.toLowerCase().includes(query) ||
          typeDef?.input_type?.toLowerCase().includes(query) ||
          containsResource(f.global_id, facilities, query)
        );
      });
    // Deps were [units, searchQuery] — the list is built from `facilities`/`facilityTypes`,
    // so it went stale whenever a facility changed without a unit changing.
  }, [facilities, facilityTypes, searchQuery]);

  // Order key for a facility row: tier comes from its own name, the resource it groups
  // under comes from its TYPE's output_type. See compareFacilityOrder above.
  const orderKeyOf = (f: Facility): FacilityOrderKey => ({
    facilityType: f.facility_type ?? '',
    outputType: facilityTypes.find(t => t.facility_type === f.facility_type)?.output_type ?? null,
    isActive: !!f.is_active,
    typeId: Number(f.type_id) || 0,
  });

  const groups = {
    production: orderFacilities(
      filteredFacilities.filter(f => {
        const typeInfo = facilityTypes.find(t => t.facility_type === f.facility_type);
        return typeInfo?.output_type !== null;
      }),
      orderKeyOf,
    ),
    factories: orderFacilities(
      filteredFacilities.filter(f => f.facility_type?.includes("Factory")),
      orderKeyOf,
    ),
    other: orderFacilities(
      filteredFacilities.filter(f => {
        const typeInfo = facilityTypes.find(t => t.facility_type === f.facility_type);
        return typeInfo?.output_type === null && !f.facility_type?.includes("Factory");
      }),
      orderKeyOf,
    ),
  };

  const renderProductionLine = (facility: Facility, typeInfo: any) => {
    const outputAmt = typeInfo?.output_amount_interval;
    const outputType = typeInfo?.output_type;
    const facilityName = facility.facility_type || "";
    const workers = Number(facility.workers_assigned || 0);

    if (!outputType && (!outputAmt || outputAmt === 0)) {
        if (facilityName.includes("Factory")) {
            const refineryText = refinesLabel(facilityName) ?? "";
            return refineryText ? <span className="pos-value" style={{ color: '#4db6ac' }}>{refineryText}</span> : null;
        }
        return null;
    }
    const baseOutput = Number(outputAmt || 0);
    const finalOutput = typeInfo?.is_variable_output ? baseOutput * workers : baseOutput;

    return (
      <>
        <span style={{color: additiveTextColor}} className="pos-value">+{finalOutput.toLocaleString()} {outputType || facilityName}</span>
        <span className="sub-text"> per interval</span>
      </>
    );
  };

  const renderGroup = (title: string, items: Facility[]) => {
    if (items.length === 0) return null;
    return (
      <div className="facility-group-section" style={{ marginBottom: '2rem' }}>
        <h3 className="group-title" style={{ borderBottom: '1px solid #444', paddingBottom: '5px', color: '#aaa' }}>{title}</h3>
        <div className="facility-grid">
          {items.map((facility: Facility) => {
            const typeInfo = facilityTypes.find(t => t.facility_type === facility.facility_type);
            const opCost = getOperatingCost(facility);
            const numWorkers = facility.workers_assigned;
            
            // Filter dynamic items by mapping to the backend schema property string safely
            const availableInStorage = STORAGE_RESOURCES.filter(res => {
              const backendKey = getBackendKey(res);
              return (Number(facility[backendKey as keyof Facility]) || 0) > 0;
            });

            const currentHealth = Number(facility.health) || 0;
            // The type's own full health (facility_types.max_health) — a base is 300 because the
            // database says so, not because this screen does.
            const maxHealth = facilityMaxHealth(facility.facility_type, facilityTypes);
            const healthPercentage = Math.min(Math.max((currentHealth / maxHealth) * 100, 0), 100);

            return (
              <div key={facility.global_id} className="facility-card-wrapper">
                <div 
                  className={`facility-card ${!facility.is_active ? 'inactive-facility' : ''}`}
                >
                  <div className="facility-card-header">
                    <span style={{color: resourceColors[typeInfo?.output_type || '']}}>{facility.custom_name?.trim() || facility.facility_type} {facility.is_active ? '' : <span style={{color: 'darkred'}}>(INACTIVE)</span>}</span>
                    <span className="settlement-id">#{facility.type_id}</span>
                  </div>
                  {/* A named facility still says what it is. */}
                  {facility.custom_name?.trim() && (
                    <div className="sub-text" style={{ padding: '0 4px', marginTop: '-4px' }}>{facility.facility_type}</div>
                  )}

                  <div className="card-body">
                    {/* Storage first, where it is seen (founder, 2026-12-17: "list first instead of hiding it at the bottom"). */}
                    {/* A building that stores nothing (the Launcher) has no Storage section at all. */}
                    {typeInfo?.holds_resources !== false && (
                      <div className="stored-resources-section" style={{ marginTop: 0, marginBottom: '8px' }}>
                        <h5 className="section-title">Storage</h5>
                        <div className="storage-mini-grid">
                          {availableInStorage.map(res => {
                            const backendKey = getBackendKey(res);
                            const value = Number(facility[backendKey as keyof Facility]) || 0;
                            return (
                              <div key={res} className="storage-pill">
                                <span style={{ color: resourceColors[res], marginRight: '4px' }}>●</span>
                                <span className="res-label">{res}:</span> 
                                <span className="res-value">{value.toLocaleString()}</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <div className="facility-health-container" style={{ margin: '2px 0 10px 0', padding: '0 4px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.65rem', marginBottom: '3px', opacity: 0.85 }}>
                        <span style={{ fontWeight: 'bold' }}>{currentHealth} / {maxHealth} HP</span>
                      </div>
                      <div style={{ width: '100%', height: '5px', backgroundColor: '#333', borderRadius: '3px', overflow: 'hidden' }}>
                        <div style={{ 
                          width: `${healthPercentage}%`, 
                          height: '100%', 
                          background: getHealthGradient(healthPercentage),
                          transition: 'width 0.4s ease, background 0.4s ease' 
                        }} />
                      </div>
                    </div>

                    <div className="production-info">{renderProductionLine(facility, typeInfo)}</div>
                    <div className="cost-info" style={{ marginTop: '4px', textAlign: 'center' }}>
                      <span className="sub-text"> operating cost: </span>
                      <span className="neg-value" style={{ color: facility.is_active ? '#ff5252' : '#533', fontWeight: 'bold', textDecoration: facility.is_active ? 'none' : 'line-through' }}>-${opCost.toLocaleString()}</span>
                    </div>

                    <div className="cost-info" style={{ marginTop: '4px', textAlign: 'center' }}>
                      <span className="sub-text"> workers assigned: </span>
                        {
                          typeInfo?.needs_workers ? <span className="neg-value" style={{fontWeight: 'bold' }}>{numWorkers}</span> : <span>N/A</span>
                        }    
                    </div>

                  </div>

                  <div className="card-overlay" style={{ flexDirection: 'column', gap: '6px', padding: '10px' }}>
                    <button onClick={() => handleToggle(facility)} className={facility.is_active ? 'btn-disable' : 'btn-enable'} style={{ width: '90%' }}>
                      {facility.is_active ? 'Disable' : 'Enable'}
                    </button>
                    {/* Shipments are made and delivered on the board only (founder, 2026-12-17). */}
                    <button
                      type="button"
                      onClick={() => setRenamingFacility(facility)}
                      className="btn-secondary"
                      style={{ width: '90%', fontSize: '0.75rem' }}
                      aria-label={`Rename ${facilityName(facility)}`}
                    >
                      Rename
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="summary-container" style={{ paddingLeft: '1rem',  paddingRight: '1rem', height: '87vh'}}>
      {errorMsg && (
        <div className="error-banner" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
          <span>{errorMsg}</span>
          <button onClick={() => setErrorMsg(null)} aria-label="Dismiss" style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: '1.1rem', lineHeight: 1, padding: '0 4px' }}>
            ×
          </button>
        </div>
      )}
    
      <div style={{display: 'flex', paddingTop: '20px', width: '100%', alignItems: 'center', justifyContent: 'space-between', paddingBottom: '10px'}}>
          <input 
            type="text"
            placeholder="Search name, output, or storage..."
            aria-label="Search facilities" value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="search-input search-field" 
            style={{width: '30%', height: '15px'}}
          />

          <InfoTooltip label="About facilities" maxWidth={480}>
                <p>Facilities are the backbone of your economy, responsible for producing and refining 
                  the resources that support your settlements and allow for manufacturing.</p>
                <div>Factories are the only facilities capable of manufacturing. Different factory tiers also allow you to refine exclusive resources:</div>
                <div style={{paddingLeft: '10px', paddingTop: '10px', paddingBottom: '10px', display: 'flex', gap: '5px', flexDirection: 'column'}}>
                    <div>• Tier I: <span style={{ color: resourceColors.Copper }}>Copper</span> & <span style={{ color: resourceColors.Gold }}>Gold</span></div>
                    <div>• Tier II: <span style={{ color: resourceColors.Coal }}>Iron</span> & <span style={{ color: resourceColors.Diamond }}>Diamonds</span></div>
                    <div>• Tier III: <span style={{ color: resourceColors.Aluminum }}>Aluminum</span> & <span style={{ color: resourceColors.Titanium }}>Titanium</span></div>
                    <div>• Tier IV: <span style={{ color: resourceColors.Platinum }}>Platinum</span> & <span style={{ color: resourceColors.Uranium }}>Uranium</span></div>
                </div>
                <div>
                  Resources not refined at factories include:
                  <div style={{paddingLeft: '10px', paddingTop: '10px', paddingBottom: '10px', display: 'flex', gap: '5px', flexDirection: 'column'}}>
                    <div>• <span style={{ color: resourceColors.Oil }}> Oil: </span> refined at Oil Refineries</div>
                    <div>• <span style={{ color: resourceColors.Gas }}> Gas: </span> refined into Methane at Natural Gas Refineries</div>
                  </div>
                </div>
                <div>And finally, some resources are used to generate energy:
                  <div style={{paddingLeft: '10px', paddingTop: '10px', display: 'flex', gap: '5px', flexDirection: 'column'}}>
                    <div>• <span style={{ color: resourceColors.Methane }}> Methane: </span> used by Natural Gas Power Plant</div>
                    <div>• <span style={{ color: resourceColors.Uranium }}> Uranium: </span> used by Nuclear Power Plant</div>
                  </div>
                </div>
          </InfoTooltip>
    </div>

      <div className="scroll-area" style={{overflowY: 'auto' }}>

        {renderGroup("Factories", groups.factories)}
        {renderGroup("Production Facilities", groups.production)}
        {renderGroup("Support & Logistics", groups.other)}
      </div>

      {renamingFacility && (
        <RenamePieceDialog
          kind="facility"
          id={renamingFacility.global_id}
          customName={renamingFacility.custom_name}
          typeLabel={facilityTypeLabel(renamingFacility)}
          onClose={() => setRenamingFacility(null)}
          onSaved={refresh}
        />
      )}

    </div>
  );
}