import React, { useMemo, useState, useRef, useEffect, useCallback, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { Facility, Unit, UnitType } from '../../types';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import { InfoTooltip } from '../InfoTooltip';

interface GameDataContext {
  units: Unit[];
  unitTypes: UnitType[];
  facilities?: Facility[];
  refreshData?: () => Promise<void>;
}

/** `toggle_unit` only accepts a facility of exactly this type as a demobilization target. */
const MILITARY_BASE_TYPE = 'Military Base';

const TYPE_COLORS: Record<string, string> = {
  Troops: '#4caf50', 
  Tank: '#e53935'
};

// Helper to check for "High Stakes" units
const isStrategicUnit = (type: string) => 
  ['Cruise Missile', 'ICBM', 'Nuclear Warhead'].includes(type);

const getHealthColor = (pct: number): string =>
  pct >= 70 ? '#03da3c' : pct >= 35 ? '#ffb300' : '#cf6679';

/* ─────────────────────────── Corps attack (multiselect) ───────────────────────
 * Playtest: "Multiselect: group units into corps, which can all attack a target
 * at once."
 *
 * There is NO batch RPC. `attack_piece` is per aggressor:
 *   attack_piece(p_aggressor_nation, p_victim_nation, p_aggressor_type_id,
 *                p_aggressor_piece_type, p_victim_type_id, p_victim_piece_type)
 * so a corps attack is N separate calls, and PARTIAL SUCCESS IS THE NORMAL CASE:
 * a unit may be out of attacks, the target may die halfway through the volley,
 * and `attack_piece` RAISES on an authorization failure (it does not return a
 * status string) so a single call can blow up on its own.
 *
 * Consequences baked into the code below:
 *   - the volley never aborts on the first failure — every unit is attempted;
 *   - nothing is fired-and-forgotten — every unit ends with a recorded outcome;
 *   - the player is shown how many attacked and exactly which ones did not, and
 *     why, before the modal can be dismissed.
 *
 * The logic is pure / dependency-injected so it is unit-testable without
 * rendering the table or touching Supabase.
 * ───────────────────────────────────────────────────────────────────────────── */

/** The only unit fields the corps logic needs — keeps it testable with plain objects. */
export interface CorpsUnit {
  global_id: number;
  type_id: number;
  unit_type: string;
  nation_id: string;
  is_active?: boolean;
  attacks_remaining?: number | null;
}

export type CorpsAttackStatus =
  /** the RPC accepted the attack */
  | 'attacked'
  /** never sent — the unit could not attack in the first place */
  | 'blocked'
  /** sent, and the server rejected it or threw */
  | 'failed';

export interface CorpsAttackOutcome {
  globalId: number;
  label: string;
  status: CorpsAttackStatus;
  reason?: string;
}

export interface CorpsAttackSummary {
  total: number;
  attacked: number;
  blocked: number;
  failed: number;
  /** 'success' = every unit attacked; 'partial' = some did; 'none' = none did. */
  severity: 'success' | 'partial' | 'none';
  headline: string;
  attackedLabels: string[];
  /** One "<unit> — <why>" line per unit that did NOT attack. */
  problems: string[];
  /** Units that did not attack, so the selection can be narrowed to a retry set. */
  retryIds: number[];
}

export const unitLabel = (u: Pick<CorpsUnit, 'unit_type' | 'type_id'>): string =>
  `${u.unit_type} #${u.type_id}`;

const messageOf = (err: unknown): string => {
  if (err && typeof err === 'object' && 'message' in err) {
    const m = (err as { message?: unknown }).message;
    if (typeof m === 'string' && m.length > 0) return m;
  }
  if (typeof err === 'string' && err.length > 0) return err;
  return 'Unknown error';
};

/**
 * Pre-flight. Splits the selected units into the ones worth sending to
 * `attack_piece` and the ones already known to be unable to attack, so the
 * player sees the blockers BEFORE firing rather than as mystery failures after.
 * Pure.
 */
export function planCorpsAttack(
  units: CorpsUnit[],
  selectedIds: Iterable<number>,
): { attackers: CorpsUnit[]; blocked: CorpsAttackOutcome[] } {
  const wanted = new Set(selectedIds);
  const attackers: CorpsUnit[] = [];
  const blocked: CorpsAttackOutcome[] = [];

  for (const u of units || []) {
    if (!wanted.has(u.global_id)) continue;
    const entry = { globalId: u.global_id, label: unitLabel(u) };
    if (u.is_active === false) {
      blocked.push({ ...entry, status: 'blocked', reason: 'Unit is no longer active' });
    } else if ((u.attacks_remaining ?? 0) <= 0) {
      blocked.push({ ...entry, status: 'blocked', reason: 'No attacks remaining this interval' });
    } else {
      attackers.push(u);
    }
  }
  return { attackers, blocked };
}

/**
 * Fire the volley: one `attack_piece` call per attacker, SEQUENTIALLY (the calls
 * contend for the same victim, so ordering them keeps each unit's outcome
 * attributable instead of a pile of races), continuing past every failure.
 *
 * `attack` is injected: it may resolve `{ error }` (PostgREST's shape) or throw
 * (what a RAISE surfaces as) — both are recorded as that unit's failure.
 */
export async function runCorpsAttack(
  attackers: CorpsUnit[],
  blocked: CorpsAttackOutcome[],
  // PromiseLike, not Promise: supabase's `.rpc()` hands back a thenable query
  // builder rather than a real Promise, and it is awaited here as-is.
  attack: (unit: CorpsUnit) => PromiseLike<{ error?: unknown } | null | void>,
): Promise<CorpsAttackOutcome[]> {
  const outcomes: CorpsAttackOutcome[] = [];

  for (const unit of attackers) {
    const entry = { globalId: unit.global_id, label: unitLabel(unit) };
    try {
      const result = await attack(unit);
      const rpcError = result?.error;
      if (rpcError) {
        outcomes.push({ ...entry, status: 'failed', reason: messageOf(rpcError) });
      } else {
        outcomes.push({ ...entry, status: 'attacked' });
      }
    } catch (err) {
      outcomes.push({ ...entry, status: 'failed', reason: messageOf(err) });
    }
  }

  return [...outcomes, ...blocked];
}

/** Aggregate per-unit outcomes into the message the player actually reads. Pure. */
export function summarizeCorpsAttack(
  outcomes: CorpsAttackOutcome[],
  targetLabel: string,
): CorpsAttackSummary {
  const total = outcomes.length;
  const attackedOutcomes = outcomes.filter(o => o.status === 'attacked');
  const attacked = attackedOutcomes.length;
  const blocked = outcomes.filter(o => o.status === 'blocked').length;
  const failed = outcomes.filter(o => o.status === 'failed').length;
  const missed = total - attacked;
  const noun = total === 1 ? 'unit' : 'units';

  const severity: CorpsAttackSummary['severity'] =
    total > 0 && attacked === total ? 'success' : attacked > 0 ? 'partial' : 'none';

  let headline: string;
  if (total === 0) {
    headline = 'No units were selected, so nothing was sent.';
  } else if (severity === 'success') {
    headline = `All ${total} ${noun} attacked ${targetLabel}.`;
  } else if (severity === 'partial') {
    headline = `${attacked} of ${total} units attacked ${targetLabel} — ${missed} did not.`;
  } else {
    headline = `No attack was made on ${targetLabel}: all ${total} ${noun} were stopped.`;
  }

  return {
    total,
    attacked,
    blocked,
    failed,
    severity,
    headline,
    attackedLabels: attackedOutcomes.map(o => o.label),
    problems: outcomes
      .filter(o => o.status !== 'attacked')
      .map(o => `${o.label} — ${o.reason || 'Unknown error'}`),
    retryIds: outcomes.filter(o => o.status !== 'attacked').map(o => o.globalId),
  };
}

/**
 * True when a unit's TYPE is a cargo carrier rather than a combat asset.
 *
 * This is the single rule that decides whether a unit belongs to the combat table or to
 * the Shipping Fleet in Economy → Shipments. It is deliberately the same
 * `is_shipment_enabled` flag those surfaces use, so a unit cannot fall between them and
 * vanish from both. An unknown type is treated as NOT shipping — a unit we cannot classify
 * is better shown among combat units than silently hidden everywhere.
 */
export function isShippingUnit(
  unit: { unit_type: string },
  unitTypes: readonly { unit_type: string; is_shipment_enabled?: boolean }[],
): boolean {
  return !!unitTypes.find(t => t.unit_type === unit.unit_type)?.is_shipment_enabled;
}

export function ActiveUnitsTable() {
  const { units, unitTypes, facilities, refreshData } = useGameData() as GameDataContext;

  const [modalUnit, setModalUnit] = useState<Unit | null>(null);
  const [baseTypeId, setBaseTypeId] = useState<string>('');

  const [attackModalUnit, setAttackModalUnit] = useState<Unit | null>(null);
  const [victimData, setVictimData] = useState({ nation: '', typeId: '', unitType: '' });

  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [isBulkMode, setIsBulkMode] = useState(false);

  // Corps attack: the same `selectedIds` selection that drives bulk demobilize,
  // pointed at one victim instead of a base.
  const [isCorpsMode, setIsCorpsMode] = useState(false);
  const [corpsResult, setCorpsResult] = useState<CorpsAttackSummary | null>(null);

  const filteredUnits = useMemo(() => {
    return (units || [])
      .filter(u => u.is_active && u.unit_type !== 'Worker')
      // Playtest: "Move shipping units out of the active combat units." Trucks and barges
      // are not combat assets — they cluttered this table and were hidden from where a
      // player actually manages logistics. They now live in the Shipping Fleet section of
      // Economy → Shipments. Keyed on the SAME `is_shipment_enabled` flag that decides what
      // may carry a shipment, so a unit can never be missing from both places.
      .filter(u => !isShippingUnit(u, unitTypes || []))
      .filter(u => {
        const query = searchQuery.toLowerCase();
        return (
          u.unit_type.toLowerCase().includes(query) ||
          u.type_id.toString().includes(query)
        );
      });
  }, [units, unitTypes, searchQuery]);

  const typeStatsMap = useMemo(() => {
    const map: Record<string, UnitType> = {};
    (unitTypes || []).forEach(t => { map[t.unit_type] = t; });
    return map;
  }, [unitTypes]);

  // Playtest feedback: "Dropdowns … for piece/facility ID numbers". Demobilizing used
  // to make the player recall and type a Military Base's type_id; now they pick the
  // base by name. Inactive bases are listed but disabled, because `toggle_unit`
  // rejects them ("Cannot demobilize unit: Military Base is inactive").
  const militaryBases = useMemo(() => {
    return (facilities || [])
      .filter(f => f.facility_type === MILITARY_BASE_TYPE)
      .map(f => ({
        type_id: Number(f.type_id),
        is_active: !!f.is_active,
        display_name: `${MILITARY_BASE_TYPE} #${f.type_id}`,
      }))
      .sort((a, b) => a.type_id - b.type_id);
  }, [facilities]);

  const toggleSelection = (globalId: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(globalId)) next.delete(globalId);
      else next.add(globalId);
      return next;
    });
  };

  // Selection has to be reachable without a mouse (WCAG 2.1.1), so each row owns a
  // labelled checkbox and the header owns a select-all; clicking the row itself is
  // kept as a shortcut on top of that, not as the only way in.
  const visibleIds = useMemo(() => filteredUnits.map(u => u.global_id), [filteredUnits]);
  const selectedVisibleCount = useMemo(
    () => visibleIds.filter(id => selectedIds.has(id)).length,
    [visibleIds, selectedIds],
  );
  const allVisibleSelected = visibleIds.length > 0 && selectedVisibleCount === visibleIds.length;
  const selectAllRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = selectedVisibleCount > 0 && !allVisibleSelected;
    }
  }, [selectedVisibleCount, allVisibleSelected]);

  const toggleSelectAll = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (allVisibleSelected) visibleIds.forEach(id => next.delete(id));
      else visibleIds.forEach(id => next.add(id));
      return next;
    });
  };

  // Pre-flight for the corps modal, so blockers are visible before firing.
  const corpsPlan = useMemo(
    () => planCorpsAttack((units || []) as CorpsUnit[], selectedIds),
    [units, selectedIds],
  );

  const openCorpsAttack = () => {
    setIsCorpsMode(true);
    setCorpsResult(null);
    setVictimData({ nation: '', typeId: '', unitType: '' });
    setError(null);
  };

  const closeAttackModal = () => {
    setAttackModalUnit(null);
    setIsCorpsMode(false);
    setCorpsResult(null);
    setVictimData({ nation: '', typeId: '', unitType: '' });
    setError(null);
  };

  const handleDemobilize = async (): Promise<void> => {
    const unitsToProcess = isBulkMode 
        ? (units || []).filter(u => selectedIds.has(u.global_id))
        : modalUnit ? [modalUnit] : [];

    if (unitsToProcess.length === 0) {
      console.warn("Demobilize aborted: No units selected to process.");
      return;
    }
    if (!baseTypeId) {
      console.warn("Demobilize aborted: Base Type ID is missing.");
      setError("Please enter a target Base ID.");
      return;
    }
    
    setLoading(true);
    setError(null);

    console.group(`=== RPC DEBUG: Demobilizing ${unitsToProcess.length} Unit(s) ===`);
    console.log("Target Military Base Type ID:", parseInt(baseTypeId, 10));

    try {
      // Execute RPC calls and trap individual payloads
      const results = await Promise.all(
        unitsToProcess.map(async (unit) => {
          const payload = {
            p_type_id: unit.type_id,
            p_unit_type: unit.unit_type,
            p_military_base_type_id: parseInt(baseTypeId, 10),
            p_nation_id: unit.nation_id
          };
          
          console.log(`Sending RPC 'toggle_unit' for Unit ID #${unit.type_id}:`, payload);
          
          const { data, error: rpcError } = await supabase.rpc('toggle_unit', payload);
          
          return { unitId: unit.type_id, data, rpcError };
        })
      );

      // Check if any of the network operations resulted in an RPC/DB failure
      const failedRequests = results.filter(r => r.rpcError !== null);

      if (failedRequests.length > 0) {
        console.error("RPC Errors encountered during batch process:", failedRequests);
        
        // Collate the errors into a readable string for your UI error state
        const errorMessages = failedRequests
          .map(f => `Unit #${f.unitId}: ${f.rpcError?.message || 'Unknown DB error'}`)
          .join(' | ');
          
        throw new Error(`RPC Failures: ${errorMessages}`);
      }

      console.log("All RPC requests completed successfully:", results);
      console.groupEnd();

      // UI updates upon clean success
      setModalUnit(null);
      setBaseTypeId('');
      setSelectedIds(new Set());
      setIsBulkMode(false);
      
      if (refreshData) {
        console.log("Triggering UI data refresh...");
        await refreshData(); 
      }
    } catch (err: any) {
      console.error("Demobilization Exception Caught:", err);
      console.groupEnd();
      setError(err.message || 'Check Base ID and try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleAttack = async (): Promise<void> => {
    if (!attackModalUnit || !victimData.nation || !victimData.typeId || !victimData.unitType) return;
    if ((attackModalUnit.attacks_remaining ?? 0) <= 0) {
        setError("Unit has no attacks remaining.");
        return;
    }

    setLoading(true);
    setError(null);

    try {
      const { error: rpcError } = await supabase.rpc('attack_piece', {
        p_aggressor_nation: attackModalUnit.nation_id,
        p_victim_nation: victimData.nation,
        p_aggressor_type_id: attackModalUnit.type_id,
        p_aggressor_piece_type: attackModalUnit.unit_type, 
        p_victim_type_id: parseInt(victimData.typeId, 10),
        p_victim_piece_type: victimData.unitType         
      });

      if (rpcError) throw rpcError;
      setAttackModalUnit(null);
      setVictimData({ nation: '', typeId: '', unitType: '' });
      if (refreshData) await refreshData(); 
    } catch (err: any) {
      setError(err.message || 'Attack failed.');
    } finally {
      setLoading(false);
    }
  };

  // One `attack_piece` call per selected unit. Deliberately does NOT bail out on
  // the first failure and never closes itself on completion: the result panel
  // stays up until the player dismisses it, so a partial volley can't be mistaken
  // for a clean one (or for nothing having happened at all).
  const handleCorpsAttack = async (): Promise<void> => {
    if (!victimData.nation || !victimData.typeId || !victimData.unitType) return;

    const victimTypeId = parseInt(victimData.typeId, 10);
    if (Number.isNaN(victimTypeId)) {
      setError('Enter a numeric Victim Type ID.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const outcomes = await runCorpsAttack(corpsPlan.attackers, corpsPlan.blocked, unit =>
        supabase.rpc('attack_piece', {
          p_aggressor_nation: unit.nation_id,
          p_victim_nation: victimData.nation,
          p_aggressor_type_id: unit.type_id,
          p_aggressor_piece_type: unit.unit_type,
          p_victim_type_id: victimTypeId,
          p_victim_piece_type: victimData.unitType,
        }),
      );

      const summary = summarizeCorpsAttack(outcomes, `${victimData.unitType} #${victimTypeId}`);
      setCorpsResult(summary);
      // Narrow the selection to whatever did not fire, so a retry is one click away.
      setSelectedIds(new Set(summary.retryIds));

      if (summary.attacked > 0 && refreshData) await refreshData();
    } finally {
      setLoading(false);
    }
  };

  return (
    <section style={s.container}>
      <style>{`
        .menu-btn:hover { background: #333 !important; }
        .menu-item:hover:not(:disabled) { background: #3d3d3d !important; color: #fff !important; }
        .menu-item:focus-visible { outline: 2px solid #bb86fc; outline-offset: -2px; }
        .search-input::placeholder { color: #555; }
        .unit-row { cursor: pointer; transition: background 0.2s; }
        .unit-row:hover { background: #1a1a1a; }
        .unit-row.selected { background: #1a237e !important; }
      `}</style>
      
      <div style={s.header}>
        <div>
          <div style={s.title}>Active Combat Units</div>
          <div style={{ fontSize: '0.85rem', color: '#666', display: 'flex', gap: '10px' }}>
            <span>{filteredUnits.length} Visible</span>
            {selectedIds.size > 0 && (
                <span style={{ color: '#bb86fc', fontWeight: 'bold' }}>
                    {selectedIds.size} Selected
                </span>
            )}
          </div>
        </div>
        
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
          {selectedIds.size > 0 && (
            <button
                type="button"
                onClick={openCorpsAttack}
                style={{ ...s.confirmBtn, background: '#e53935', padding: '6px 12px', fontSize: '0.75rem' }}
            >
                Attack with Selected
            </button>
          )}
          {selectedIds.size > 0 && (
            <button
                type="button"
                onClick={() => { setIsBulkMode(true); setBaseTypeId(''); setError(null); }}
                style={{ ...s.confirmBtn, background: '#cf6679', padding: '6px 12px', fontSize: '0.75rem' }}
            >
                Demobilize Selected
            </button>
          )}
          <input 
            type="text"
            placeholder="Search type or ID..."
            aria-label="Search units by type or ID"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="search-input"
            style={s.searchField}
          />
        </div>
      </div>

      <div style={s.tableWrap}>
        {filteredUnits.length > 0 ? (
          <table style={s.table}>
            <thead>
              <tr>
                <th style={s.th}>
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    aria-label="Select all visible units"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAll}
                    style={s.checkbox}
                  />
                </th>
                {['Unit', 'Type ID', 'Health', 'Attacks', 'Stats', 'Actions'].map(h => (
                  <th key={h} style={s.th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredUnits.map((u) => {
                const isSelected = selectedIds.has(u.global_id);
                const stats = typeStatsMap[u.unit_type];
                const maxHealth = stats?.max_health || u.max_health || 100;
                const pct = Math.max(0, Math.min(100, (u.health / maxHealth) * 100));
                const hColor = getHealthColor(pct);
                const isStrategic = isStrategicUnit(u.unit_type);

                return (
                  <tr 
                    key={u.global_id} 
                    className={`unit-row ${isSelected ? 'selected' : ''}`}
                    onClick={() => toggleSelection(u.global_id)}
                  >
                    <td style={s.td} onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${u.unit_type} #${u.type_id}`}
                        checked={isSelected}
                        onChange={() => toggleSelection(u.global_id)}
                        style={s.checkbox}
                      />
                    </td>
                    <td style={s.td}>
                      <span style={{ ...s.badge, color: TYPE_COLORS[u.unit_type] || '#bb86fc' }}>
                        {u.unit_type}
                      </span>
                    </td>
                    <td style={s.td}><span style={{ color: '#aaa' }}>#{u.type_id}</span></td>
                    <td style={s.td}>
                      {isStrategic ? (
                        <span style={{ color: '#03da3c', fontWeight: 'bold', fontSize: '0.8rem', textTransform: 'uppercase' }}>Intact</span>
                      ) : (
                        <div style={{ width: '130px' }}>
                          <div style={s.hpLabel}>
                            <span>{u.health} / {maxHealth}</span>
                            <span style={{ color: hColor, fontWeight: 'bold' }}>{pct.toFixed(0)}%</span>
                          </div>
                          <div style={s.barBg}>
                            <div style={{ ...s.barFill, width: `${pct}%`, background: hColor }} />
                          </div>
                        </div>
                      )}
                    </td>
                    <td style={s.td}>
                      {isStrategic ? (
                        <span style={{ color: '#03da3c', fontWeight: 'bold', fontSize: '0.8rem', textTransform: 'uppercase' }}>Ready</span>
                      ) : (
                        <div style={{ display: 'flex', alignItems: 'center' }}>
                          {[...Array(stats?.num_attacks || 1)].map((_, idx) => (
                            <span key={idx} style={{ color: idx < (u.attacks_remaining ?? 0) ? '#e53935' : '#333', marginRight: '2px' }}>⚔</span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td style={s.td}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <StatCluster stats={stats} />
                        <InfoIcon stats={stats} label={`Full stats for ${u.unit_type} #${u.type_id}`} />
                      </div>
                    </td>
                    <td style={s.td} onClick={(e) => e.stopPropagation()}>
                        <ActionMenu 
                            unit={u} 
                            onDemobilize={() => { setModalUnit(u); setIsBulkMode(false); }} 
                            onAttack={() => setAttackModalUnit(u)}
                        />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : <div style={s.empty}>No matching units found.</div>}
      </div>

      {/* Demobilize Modal */}
      {(modalUnit || isBulkMode) && (
        <div style={s.modalOverlay}>
          <div style={s.modalContent}>
            <h3 style={{ marginTop: 0, fontSize: '1.1rem' }}>
                {isBulkMode ? `Demobilize ${selectedIds.size} Units` : `Demobilize ${modalUnit?.unit_type}`}
            </h3>
            <p style={{ fontSize: '0.8rem', color: '#bbb', lineHeight: '1.4' }}>
              Assigning {isBulkMode ? 'selected units' : `Unit #${modalUnit?.type_id}`} to reserve. 
            </p>
            <label htmlFor="demobilize-base" style={s.fieldLabel}>Target Military Base</label>
            <select
              id="demobilize-base"
              value={baseTypeId}
              onChange={(e) => setBaseTypeId(e.target.value)}
              style={s.input}
              autoFocus
            >
              <option value="">
                {militaryBases.length > 0 ? 'Select a base…' : 'No military bases available'}
              </option>
              {militaryBases.map(base => (
                <option key={base.type_id} value={base.type_id} disabled={!base.is_active}>
                  {base.display_name}{base.is_active ? '' : ' (inactive)'}
                </option>
              ))}
            </select>
            {error && <div style={s.error}>{error}</div>}
            <div style={s.modalActions}>
              <button onClick={() => { setModalUnit(null); setIsBulkMode(false); setError(null); setBaseTypeId(''); }} style={s.cancelBtn}>Cancel</button>
              <button onClick={handleDemobilize} disabled={loading || !baseTypeId} style={s.confirmBtn}>
                {loading ? 'Processing...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Attack Modal — one unit, or a multi-selected corps against one target */}
      {(attackModalUnit || isCorpsMode) && (
        <div style={s.modalOverlay}>
          <div style={s.modalContent} role="dialog" aria-modal="true" aria-labelledby="attack-modal-title">
            <h3 id="attack-modal-title" style={{ marginTop: 0, fontSize: '1.1rem', color: '#e53935' }}>
              {isCorpsMode
                ? 'Command Corps Attack'
                : isStrategicUnit(attackModalUnit!.unit_type) ? 'Initialize Launch' : 'Command Attack'}
            </h3>

            {isCorpsMode ? (
              <>
                <p style={{ fontSize: '0.8rem', color: '#bbb' }}>
                  Corps: {corpsPlan.attackers.length} of {corpsPlan.attackers.length + corpsPlan.blocked.length} selected
                  {' '}units can attack.
                </p>
                {corpsPlan.attackers.length > 0 && (
                  <p style={s.corpsList}>{corpsPlan.attackers.map(unitLabel).join(', ')}</p>
                )}
                {corpsPlan.blocked.length > 0 && (
                  <p style={s.corpsWarn}>
                    Will not fire: {corpsPlan.blocked.map(b => `${b.label} (${b.reason})`).join('; ')}
                  </p>
                )}
              </>
            ) : (
              <p style={{ fontSize: '0.8rem', color: '#bbb' }}>
                Aggressor: {attackModalUnit!.unit_type} #{attackModalUnit!.type_id}
              </p>
            )}

            {/* The volley is N independent RPCs, so the player is told per unit what
                happened.
                 - Mounted for the whole corps flow (empty until the volley resolves):
                   a live region has to pre-exist its content to be announced, so this
                   must not appear at the same moment the summary does.
                 - The role stays `status` rather than flipping to `alert` on failure.
                   React commits a host node's children before its own attributes, so a
                   swapped role announces at the OLD politeness anyway — and a finished
                   operation reporting its result is a status, not an emergency. The
                   partial/failed cases are distinguished by the headline text (and
                   colour as a secondary cue, never the only one). */}
            {isCorpsMode && (
              <div
                role="status"
                style={corpsResult
                  ? (corpsResult.severity === 'success' ? s.corpsOk : s.corpsProblem)
                  : undefined}
              >
                {corpsResult && (
                  <>
                    <div style={{ fontWeight: 'bold' }}>{corpsResult.headline}</div>
                    {corpsResult.attackedLabels.length > 0 && (
                      <div style={s.corpsDetail}>Attacked: {corpsResult.attackedLabels.join(', ')}</div>
                    )}
                    {corpsResult.problems.length > 0 && (
                      <ul style={s.corpsProblemList}>
                        {corpsResult.problems.map(p => <li key={p}>{p}</li>)}
                      </ul>
                    )}
                  </>
                )}
              </div>
            )}

            {!corpsResult && (
              <>
                <input aria-label="Victim Nation ID" placeholder="Victim Nation ID" value={victimData.nation} onChange={(e) => setVictimData({...victimData, nation: e.target.value})} style={s.input} />
                <input aria-label="Victim Piece Type" placeholder="Victim Piece Type" value={victimData.unitType} onChange={(e) => setVictimData({...victimData, unitType: e.target.value})} style={s.input} />
                <input aria-label="Victim Type ID" type="number" placeholder="Victim Type ID" value={victimData.typeId} onChange={(e) => setVictimData({...victimData, typeId: e.target.value})} style={s.input} />
              </>
            )}
            {error && <div style={s.error}>{error}</div>}
            <div style={s.modalActions}>
              {corpsResult ? (
                <button type="button" onClick={closeAttackModal} style={{ ...s.confirmBtn, background: '#444' }}>Done</button>
              ) : (
                <>
                  <button type="button" onClick={closeAttackModal} style={s.cancelBtn}>Cancel</button>
                  {isCorpsMode ? (
                    <button
                      type="button"
                      onClick={handleCorpsAttack}
                      disabled={loading || !victimData.nation || !victimData.typeId || !victimData.unitType}
                      style={{ ...s.confirmBtn, background: '#e53935' }}
                    >
                      {loading ? 'Processing...' : `Execute Corps Attack (${corpsPlan.attackers.length})`}
                    </button>
                  ) : (
                    <button type="button" onClick={handleAttack} disabled={loading || !victimData.nation || !victimData.typeId} style={{ ...s.confirmBtn, background: '#e53935' }}>
                      {loading ? 'Processing...' : (isStrategicUnit(attackModalUnit!.unit_type) ? 'Confirm Launch' : 'Execute Attack')}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

// The action menu is rendered into `document.body` rather than inside the table.
//
// Why: the table lives in a <section>, and the global rule in App.css
// (`section { overflow-x: auto }`) makes that section a scroll container — per the
// CSS overflow spec, `overflow-x: auto` with `overflow-y: visible` computes to
// `auto` on BOTH axes. So an absolutely-positioned popover opening *downwards* out
// of the last row was clipped by the section's box, which is exactly the reported
// bug: "the bottom unit ... has their demobilize button cut off".
//
// A portal takes the menu out of every ancestor's overflow, and fixed coordinates
// (flipping above the button when there isn't room below) keep it on screen no
// matter which row it belongs to. Same pattern already used by the tooltips in
// NationalResourceFlowTable.tsx.
const MENU_WIDTH = 160;
const MENU_GAP = 4;
const MENU_FALLBACK_HEIGHT = 84; // used only before the menu has been measured

const ActionMenu = ({ unit, onDemobilize, onAttack }: { unit: Unit, onDemobilize: () => void, onAttack: () => void }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const canAttack = (unit.attacks_remaining ?? 0) > 0;
  const isStrategic = isStrategicUnit(unit.unit_type);

  // Position against the viewport, flipping above the button when the space below
  // it is too small (which is what happens to the bottom rows of a long table).
  const place = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const menuHeight = menuRef.current?.offsetHeight || MENU_FALLBACK_HEIGHT;
    const spaceBelow = window.innerHeight - rect.bottom;
    const flipUp = spaceBelow < menuHeight + MENU_GAP && rect.top > spaceBelow;

    const top = flipUp
      ? Math.max(MENU_GAP, rect.top - menuHeight - MENU_GAP)
      : Math.min(rect.bottom + MENU_GAP, Math.max(MENU_GAP, window.innerHeight - menuHeight - MENU_GAP));
    const left = Math.max(
      MENU_GAP,
      Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - MENU_GAP),
    );
    setCoords({ top, left });
  }, []);

  // Measure + place once the menu is actually in the DOM.
  useLayoutEffect(() => {
    if (isOpen) place();
  }, [isOpen, place]);

  useEffect(() => {
    if (!isOpen) return;

    // The menu is portalled, so "outside" has to be tested against BOTH the anchor
    // and the portal node — testing the anchor alone would tear the menu down on
    // mousedown and swallow the click on the menu item.
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (anchorRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
        anchorRef.current?.focus();
      }
    };
    // Fixed coordinates don't follow a scrolling ancestor, so close on scroll
    // (capture: true catches scrolls on the inner containers too).
    const handleReflow = () => setIsOpen(false);

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleReflow, true);
    window.addEventListener('resize', handleReflow);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleReflow, true);
      window.removeEventListener('resize', handleReflow);
    };
  }, [isOpen]);

  const menu = (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Actions for ${unit.unit_type} #${unit.type_id}`}
      style={{ ...s.popover, top: coords?.top ?? 0, left: coords?.left ?? 0, visibility: coords ? 'visible' : 'hidden' }}
    >
      <button
        type="button"
        role="menuitem"
        className="menu-item"
        disabled={!canAttack}
        style={{ ...s.menuItem, opacity: canAttack ? 1 : 0.5, cursor: canAttack ? 'pointer' : 'not-allowed' }}
        onClick={() => { onAttack(); setIsOpen(false); }}
      >
        <span aria-hidden="true" style={{ color: !canAttack ? '#444' : '#e53935', marginRight: '8px' }}>
          {isStrategic ? '🚀' : '⚔'}
        </span>
        {canAttack ? (isStrategic ? 'Launch' : 'Attack Target') : 'All attacks used'}
      </button>
      <button
        type="button"
        role="menuitem"
        className="menu-item"
        style={s.menuItem}
        onClick={() => { onDemobilize(); setIsOpen(false); }}
      >
        <span aria-hidden="true" style={{ color: '#aaa', marginRight: '8px' }}>⚑</span> Demobilize
      </button>
    </div>
  );

  return (
    <div style={{ position: 'relative' }}>
      <button
        ref={anchorRef}
        type="button"
        className="menu-btn"
        aria-label={`Actions for ${unit.unit_type} #${unit.type_id}`}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(o => !o)}
        style={s.actionBtn}
      >
        <span aria-hidden="true">•••</span>
      </button>
      {isOpen && createPortal(menu, document.body)}
    </div>
  );
};

// Playtest feedback: "Military page, show stats instead of hovering over those things
// to see them." Unit stats used to live only inside the hover tooltip, so a player had
// to hover every row one at a time to compare units. They are now printed inline as a
// compact 2x2 cluster of abbreviated chips — the cluster is deliberately narrow
// (~120px) so the row still fits a laptop viewport without a new column per stat.
// The tooltip stays, and now spells the abbreviations out in full.
const StatCluster = ({ stats }: { stats?: UnitType }) => {
  if (!stats) return <span style={s.statMissing}>No data</span>;
  return (
    <div style={s.statCluster}>
      <span style={s.statChip}>DMG <b style={s.statValue}>{stats.damage}</b></span>
      <span style={s.statChip}>RNG <b style={s.statValue}>{stats.attack_range}</b></span>
      <span style={s.statChip}>SPD <b style={s.statValue}>{stats.speed}</b></span>
      <span style={s.statChip}>ATK <b style={s.statValue}>{stats.num_attacks}</b></span>
    </div>
  );
};

/**
 * The stats explanation. It was a hover-only `<div>` whose panel was `position: absolute`, so it
 * was cut off along with its own icon: the stats column sits mid-row, and `tableWrap`'s
 * `overflow-x: auto` computes to `auto` on BOTH axes, which clips anything positioned out of it
 * (founder, 2026-12-03). `InfoTooltip` portals the panel to <body> and clamps it to the viewport,
 * and is a real button, so it also works by keyboard and on a phone, where hover does not exist.
 */
const InfoIcon = ({ stats, label }: { stats?: UnitType; label: string }) => (
  <InfoTooltip label={label} maxWidth={240}>
    {stats ? (
      <>
        <div style={s.statRow}><span>Damage</span> <b>{stats.damage}</b></div>
        <div style={s.statRow}><span>Attack range</span> <b>{stats.attack_range}</b></div>
        <div style={s.statRow}><span>Speed</span> <b>{stats.speed}</b></div>
        <div style={s.statRow}><span>Attacks / interval</span> <b>{stats.num_attacks}</b></div>
        <div style={s.statRow}><span>Max health</span> <b>{stats.max_health}</b></div>
      </>
    ) : <div style={{ fontSize: '0.7rem' }}>No data</div>}
  </InfoTooltip>
);

const s: Record<string, React.CSSProperties> = {
  /**
   * Full width, so the two rosters are the same size whether or not they have rows in them
   * (founder, 2026-12-03). `fit-content` sized each card to its own content, so an empty reserve
   * card sat half the width of the active one directly beneath it.
   */
  container: { backgroundColor: '#121212', color: '#e0e0e0', padding: '1.25rem', borderRadius: '8px', border: '1px solid #333', width: '100%', boxSizing: 'border-box' },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', borderBottom: '1px solid #333', paddingBottom: '1rem' },
  searchField: { background: '#1a1a1a', border: '1px solid #333', borderRadius: '4px', padding: '6px 12px', color: '#fff', fontSize: '0.8rem', outline: 'none', width: '180px' },
  title: { fontSize: '0.9rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' },
  // The table scrolls sideways on its own rather than dragging the whole panel with it. Safe to
  // make a scroll container HERE — and only here — because this table's action menu is portalled
  // to <body> (see the note above MENU_WIDTH), so nothing inside it needs to escape the box.
  tableWrap: { overflowX: 'auto' },
  table: { borderCollapse: 'collapse', width: '100%' },
  th: { textAlign: 'center', padding: '0.6rem 1rem', fontSize: '0.7rem', textTransform: 'uppercase', color: '#555', borderBottom: '1px solid #333' },
  td: { padding: '0.8rem 1rem', borderBottom: '1px solid #222', fontSize: '0.9rem', verticalAlign: 'middle' },
  badge: { backgroundColor: '#1a1a1a', border: '1px solid #333', borderRadius: '4px', padding: '3px 8px', fontWeight: 600, fontSize: '0.8rem' },
  hpLabel: { display: 'flex', justifyContent: 'space-between', marginBottom: '4px', fontSize: '0.7rem', color: '#999' },
  barBg: { height: '4px', background: '#222', borderRadius: '2px', overflow: 'hidden' },
  barFill: { height: '100%', transition: 'width .3s' },
  statRow: { display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', color: '#bbb', margin: '2px 0' },
  statCluster: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '2px 8px', width: '120px' },
  statChip: { fontSize: '0.65rem', letterSpacing: '0.04em', color: '#777', whiteSpace: 'nowrap' },
  statValue: { color: '#e0e0e0', fontSize: '0.75rem' },
  statMissing: { fontSize: '0.7rem', color: '#666' },
  checkbox: { accentColor: '#bb86fc', width: '15px', height: '15px', cursor: 'pointer', margin: 0 },
  corpsList: { fontSize: '0.75rem', color: '#bb86fc', margin: '4px 0 0', lineHeight: 1.4 },
  corpsWarn: { fontSize: '0.75rem', color: '#ffb300', margin: '8px 0 0', lineHeight: 1.4 },
  corpsOk: { marginTop: '12px', padding: '10px', borderRadius: '4px', fontSize: '0.8rem', color: '#c8f7d0', background: 'rgba(3,218,60,0.12)', border: '1px solid #2e7d32' },
  corpsProblem: { marginTop: '12px', padding: '10px', borderRadius: '4px', fontSize: '0.8rem', color: '#ffe0b2', background: 'rgba(255,179,0,0.12)', border: '1px solid #ffb300' },
  corpsDetail: { marginTop: '6px', color: '#ddd' },
  corpsProblemList: { margin: '6px 0 0', paddingLeft: '18px', lineHeight: 1.5 },
  empty: { padding: '2rem', color: '#555', textAlign: 'center' },
  actionBtn: { background: '#222', border: '1px solid #444', color: '#ccc', borderRadius: '4px', cursor: 'pointer', padding: '4px 8px' },
  popover: { position: 'fixed', backgroundColor: '#1e1e1e', border: '1px solid #444', borderRadius: '4px', zIndex: 1500, width: `${MENU_WIDTH}px`, boxShadow: '0 4px 12px rgba(0,0,0,0.5)', overflow: 'hidden' },
  menuItem: { width: '100%', boxSizing: 'border-box', background: 'transparent', border: 'none', textAlign: 'left', font: 'inherit', padding: '10px', fontSize: '0.8rem', cursor: 'pointer', display: 'flex', alignItems: 'center', color: '#bbb' },
  modalOverlay: { position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.85)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 2000 },
  modalContent: { background: '#1e1e1e', padding: '24px', borderRadius: '8px', border: '1px solid #444', width: '320px' },
  input: { width: '100%', padding: '12px', marginTop: '12px', background: '#121212', border: '1px solid #444', color: '#fff', borderRadius: '4px', boxSizing: 'border-box', outline: 'none' },
  fieldLabel: { display: 'block', marginTop: '12px', fontSize: '0.75rem', color: '#bbb', textTransform: 'uppercase', letterSpacing: '0.05em' },
  error: { color: '#ff5252', fontSize: '0.75rem', marginTop: '12px', background: 'rgba(255,82,82,0.1)', padding: '8px', borderRadius: '4px' },
  modalActions: { display: 'flex', justifyContent: 'flex-end', gap: '12px', marginTop: '24px' },
  cancelBtn: { background: 'transparent', border: 'none', color: '#777', cursor: 'pointer' },
  confirmBtn: { background: '#4caf50', color: '#fff', border: 'none', padding: '8px 20px', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }
};