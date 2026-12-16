import React, { useMemo, useState, useRef, useEffect, useCallback, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { Unit, UnitType } from '../../types';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import { facilityNameWithType, unitName, unitNameWithType, unitTypeLabel } from '../../lib/pieceNames';
import { UNIT_STATE_LABEL, isRiderType, unitState } from '../../lib/militaryState';
import { groupSizeOf, groupSuffix, pooledMaxHealth, readyLabel } from '../../lib/unitGroups';
import { RenamePieceDialog } from '../RenamePieceDialog';
import { UnitStatList } from './UnitStatList';
import { ActionStatusLine } from './ActionStatusLine';
import {
  STORE_NEEDS_NEARBY_BASE,
  activeUnitSections,
  attachedRiders,
  bulkStoreBaseChoices,
  canGoToBase,
  isShippingUnit,
  riderSummary,
  storeBaseChoices,
  storeBlockedReason,
  storeEach,
  type ActionStatus,
  type StoreOutcome,
} from './militaryRoster';

const TYPE_COLORS: Record<string, string> = {
  Troops: '#4caf50', 
  Tank: '#e53935'
};

const getHealthColor = (pct: number): string =>
  pct >= 70 ? '#03da3c' : pct >= 35 ? '#ffb300' : '#cf6679';

/*
 * No attacking from this table (founder, 2026-12-16 — R3-8: "the military page on the dashboard
 * should not have a way to attack at all, its only for activating/deactivating/attaching.
 * Attacking must happen from the board"). The ⚔ marks below only SHOW the attacks a unit has left
 * this interval; attacks and missile launches are made on the board, from a piece's card.
 */

/*
 * Three groups (R3-10, founder 2026-12-16: "Maybe the 'active unit' section on the military dash
 * should have a section for 'in base' and 'placed on board'"):
 *   - In base: stored and ACTIVATED. "Deactivate" puts it to sleep (`set_unit_active`); it stays in
 *     the base. It leaves the base only by being placed on a cell touching it.
 *   - Placed on board: "Store in base" (`store_unit`), offered only from a cell touching one of your
 *     bases, into that base, active or dormant ("From there, it can be stored as an active or
 *     dormant unit").
 *   - Not placed yet: built, never placed, not in a base. "Store in base" into any base (D2).
 * This corrects R3-9, where "Store in base" was renamed "Deactivate" and still called store_unit.
 */

type StoreRpc = (unitId: number) => PromiseLike<{ data?: unknown; error?: { message?: string } | null }>;

export function ActiveUnitsTable() {
  // `refresh` is what the game data provides. These tables used to ask for `refreshData`, which
  // never existed, so nothing re-read the data after a mobilize or demobilize.
  const { units, unitTypes, facilities, hostingCompat, refresh } = useGameData();

  // "Store in base": one unit from its menu, or the selection (placed / not placed yet) in bulk.
  const [storeUnits, setStoreUnits] = useState<Unit[] | null>(null);
  const [storeIsBulk, setStoreIsBulk] = useState(false);
  const [baseId, setBaseId] = useState<string>('');
  // Default dormant (task brief, 2026-12-16): the old behaviour, and the safe one (no upkeep).
  const [storeActive, setStoreActive] = useState<boolean>(false);
  const [storeProblems, setStoreProblems] = useState<StoreOutcome[]>([]);
  // What the last Deactivate did, in the server's words.
  const [status, setStatus] = useState<ActionStatus | null>(null);

  const [loading, setLoading] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [renamingUnit, setRenamingUnit] = useState<Unit | null>(null);

  const filteredUnits = useMemo(() => {
    return (units || [])
      // Only active pieces: on the board, built and not placed yet, or ACTIVATED in a Military Base
      // (R3-10). A DORMANT piece in a base is listed only under its base (BaseStorage), and a rider
      // attached to a host or aboard a carrier goes wherever its host goes, so it is shown on the
      // host's row instead (founder's military rules, 2026-12-15). Keyed on the shared state model.
      .filter(u => {
        const state = unitState(u);
        return state === 'placed' || state === 'roster' || state === 'stored_active';
      })
      .filter(u => u.unit_type !== 'Worker')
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
          (u.custom_name ?? '').toLowerCase().includes(query) ||
          u.type_id.toString().includes(query)
        );
      });
  }, [units, unitTypes, searchQuery]);

  const sections = useMemo(() => activeUnitSections(filteredUnits), [filteredUnits]);

  const typeStatsMap = useMemo(() => {
    const map: Record<string, UnitType> = {};
    (unitTypes || []).forEach(t => { map[t.unit_type] = t; });
    return map;
  }, [unitTypes]);

  const toggleSelection = (globalId: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(globalId)) next.delete(globalId);
      else next.add(globalId);
      return next;
    });
  };

  const setManySelected = (ids: readonly number[], on: boolean) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      ids.forEach(id => (on ? next.add(id) : next.delete(id)));
      return next;
    });
  };

  // The selection, split the way the bulk buttons act on it.
  const selectedInBase = useMemo(
    () => (units || []).filter(u => selectedIds.has(u.global_id) && unitState(u) === 'stored_active'),
    [units, selectedIds],
  );
  const selectedToStore = useMemo(
    () => (units || []).filter(u => {
      const state = unitState(u);
      return selectedIds.has(u.global_id) && (state === 'placed' || state === 'roster');
    }),
    [units, selectedIds],
  );
  // Bulk keeps the single-unit rule: every selected unit on the board must stand next to a base.
  const bulkStoreBlocked = selectedToStore.some(u => storeBlockedReason(u, facilities || []) != null);

  // Playtest feedback: "Dropdowns … for piece/facility ID numbers". The player picks the base by
  // name, and only bases the unit(s) can go into are offered (R3-10).
  const baseChoices = useMemo(() => {
    if (!storeUnits) return [];
    return storeIsBulk
      ? bulkStoreBaseChoices(storeUnits, facilities || [])
      : storeBaseChoices(storeUnits[0], facilities || []);
  }, [storeUnits, storeIsBulk, facilities]);
  const noBaseText = storeIsBulk && storeUnits && storeUnits.length > 1
    ? 'No one base takes every selected unit'
    : 'No military bases available';

  const openStore = (list: Unit[], bulk: boolean) => {
    setStoreUnits(list);
    setStoreIsBulk(bulk);
    setBaseId('');
    setStoreActive(false);
    setStoreProblems([]);
  };

  const closeStoreModal = () => {
    setStoreUnits(null);
    setStoreIsBulk(false);
    setBaseId('');
    setStoreActive(false);
    setStoreProblems([]);
  };

  /**
   * Put the unit(s) in the picked Military Base with `store_unit`, ACTIVE or DORMANT as picked
   * (R3-10). A unit on the board must be in a cell touching the base; one that was never placed can
   * be stored from anywhere (default D2). The server checks that, and only military units can go in
   * a base (default D8). Units are sent one at a time and every refusal is listed with the server's
   * own sentence, so one unit that is refused does not hide the rest.
   */
  const handleStore = async (): Promise<void> => {
    const list = storeUnits ?? [];
    const base = Number(baseId);
    if (list.length === 0 || !baseId || !Number.isFinite(base)) return;

    setLoading(true);
    setStoreProblems([]);
    try {
      const call: StoreRpc = unitId =>
        supabase.rpc('store_unit', { p_unit_id: unitId, p_base_id: base, p_active: storeActive });
      const outcomes = await storeEach(list, call);
      const failed = outcomes.filter(o => !o.ok);
      if (outcomes.length > failed.length) await refresh();
      const done = new Set(outcomes.filter(o => o.ok).map(o => o.unitId));
      if (done.size > 0) setManySelected([...done], false);
      if (failed.length === 0) {
        closeStoreModal();
      } else {
        setStoreProblems(failed);
        // Keep only what did not go in, so a retry is one click away.
        setStoreUnits(list.filter(u => !done.has(u.global_id)));
      }
    } finally {
      setLoading(false);
    }
  };

  /** Deactivate units in a base (`set_unit_active` false): they go dormant and stay in the base. */
  const deactivate = async (list: readonly Unit[]): Promise<void> => {
    if (list.length === 0) return;
    setLoading(true);
    setStatus(null);
    try {
      const outcomes = await storeEach(
        list,
        unitId => supabase.rpc('set_unit_active', { p_unit_id: unitId, p_active: false }),
        label => `${label} is dormant in its base.`,
      );
      const failed = outcomes.filter(o => !o.ok);
      const done = outcomes.filter(o => o.ok);
      if (done.length > 0) {
        await refresh();
        setManySelected(done.map(o => o.unitId), false);
      }
      if (failed.length > 0) {
        setStatus({ tone: 'error', message: failed.map(f => `${f.label}: ${f.message}`).join(' ') });
      } else if (done.length === 1) {
        setStatus({ tone: 'success', message: done[0].message });
      } else {
        setStatus({ tone: 'success', message: `${done.length} units are dormant in their bases.` });
      }
    } finally {
      setLoading(false);
    }
  };

  const baseLabel = (u: Unit): string | null => {
    const base = (facilities || []).find(f => Number(f.global_id) === Number(u.inactive_facility));
    return base ? facilityNameWithType(base) : null;
  };

  const menuFor = (u: Unit, group: 'inBase' | 'placed' | 'notPlaced'): MenuItem[] => {
    const items: MenuItem[] = [];
    if (group === 'inBase') {
      items.push({ key: 'deactivate', icon: '☾', label: 'Deactivate', onSelect: () => { void deactivate([u]); } });
    } else if (canGoToBase(u.unit_type, unitTypes || [])) {
      items.push({
        key: 'store',
        icon: '⚑',
        label: 'Store in base',
        disabledReason: storeBlockedReason(u, facilities || []) ?? undefined,
        onSelect: () => openStore([u], false),
      });
    }
    items.push({ key: 'rename', icon: '✎', label: 'Rename', onSelect: () => setRenamingUnit(u) });
    return items;
  };

  const renderRow = (u: Unit, group: 'inBase' | 'placed' | 'notPlaced') => {
    const isSelected = selectedIds.has(u.global_id);
    const stats = typeStatsMap[u.unit_type];
    // A group of Troops or Space Fighters is one row, "Troops ×4", with POOLED health —
    // size × the type's (founder, 2026-12-16, R2-7).
    const size = groupSizeOf(u);
    const maxHealth = pooledMaxHealth(size, stats?.max_health || u.max_health || 100);
    const pct = Math.max(0, Math.min(100, (u.health / maxHealth) * 100));
    const hColor = getHealthColor(pct);
    // A missile, ICBM or radar on its own: no health to lose (any hit destroys it) and
    // no attack of its own — it is launched or used from a host (rules 3, 9).
    const isRider = isRiderType(hostingCompat || [], u.unit_type);
    const riders = attachedRiders(units || [], { kind: 'unit', id: u.global_id });
    const where = group === 'inBase' && baseLabel(u)
      ? `${UNIT_STATE_LABEL[unitState(u)]} · ${baseLabel(u)}`
      : UNIT_STATE_LABEL[unitState(u)];

    return (
      <tr
        key={u.global_id}
        className={`unit-row ${isSelected ? 'selected' : ''}`}
        onClick={() => toggleSelection(u.global_id)}
      >
        <td style={s.td} onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            aria-label={`Select ${unitName(u)}`}
            checked={isSelected}
            onChange={() => toggleSelection(u.global_id)}
            style={s.checkbox}
          />
        </td>
        <td style={s.td}>
          {u.custom_name?.trim() && <div style={s.unitName}>{u.custom_name.trim()}</div>}
          <span style={{ ...s.badge, color: TYPE_COLORS[u.unit_type] || '#bb86fc' }}>
            {u.unit_type}{groupSuffix(size)}
          </span>
          <div style={s.whereLine}>{where}</div>
          {riders.length > 0 && (
            <div style={s.whereLine}>Carrying: {riderSummary(riders)}</div>
          )}
        </td>
        <td style={s.td}><span style={{ color: '#aaa' }}>#{u.type_id}</span></td>
        <td style={s.td}>
          {isRider ? (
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
          {isRider ? (
            <span style={{ color: '#aaa', fontSize: '0.75rem' }}>Needs a host</span>
          ) : size > 1 ? (
            // A group: one ⚔ per member-attack, lit while that member is still ready this
            // interval, and the count in words (R3-2, founder 2026-12-16: "Count ready
            // members"). A null count is a full one (the refill has not run yet).
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
              {[...Array((stats?.num_attacks || 1) * size)].map((_, idx) => (
                <span key={idx} aria-hidden="true" style={{ color: idx < (u.attacks_remaining ?? (stats?.num_attacks || 1) * size) ? '#e53935' : '#333', marginRight: '2px' }}>⚔</span>
              ))}
              <span style={{ color: '#ccc', fontSize: '0.75rem', marginLeft: '4px' }}>{readyLabel(size, u.attacks_remaining)}</span>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center' }}>
              {[...Array(stats?.num_attacks || 1)].map((_, idx) => (
                <span key={idx} style={{ color: idx < (u.attacks_remaining ?? 0) ? '#e53935' : '#333', marginRight: '2px' }}>⚔</span>
              ))}
            </div>
          )}
        </td>
        <td style={s.td}>
          <UnitStatList stats={stats} groupSize={size} />
        </td>
        <td style={s.td} onClick={(e) => e.stopPropagation()}>
          <ActionMenu unit={u} items={menuFor(u, group)} />
        </td>
      </tr>
    );
  };

  const renderSection = (
    group: 'inBase' | 'placed' | 'notPlaced',
    heading: string,
    hint: string,
    list: Unit[],
    empty: string,
  ) => {
    const headingId = `active-units-${group}`;
    const ids = list.map(u => u.global_id);
    return (
      <div style={s.sectionBlock} key={group}>
        <h3 id={headingId} style={s.sectionTitle}>{heading} <span style={s.sectionCount}>({list.length})</span></h3>
        <p style={s.sectionHint}>{hint}</p>
        {list.length > 0 ? (
          <div style={s.tableWrap}>
            <table style={s.table} aria-labelledby={headingId}>
              <thead>
                <tr>
                  <th style={s.th}>
                    <SelectAll
                      label={`Select all: ${heading}`}
                      ids={ids}
                      selectedIds={selectedIds}
                      onChange={setManySelected}
                    />
                  </th>
                  {['Unit', 'Type ID', 'Health', 'Attacks', 'Stats', 'Actions'].map(h => (
                    <th key={h} style={s.th}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>{list.map(u => renderRow(u, group))}</tbody>
            </table>
          </div>
        ) : <div style={s.emptySmall}>{empty}</div>}
      </div>
    );
  };

  return (
    <section style={s.container}>
      <style>{`
        .menu-btn:hover { background: #333 !important; }
        .menu-item:hover:not([aria-disabled="true"]) { background: #3d3d3d !important; color: #fff !important; }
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

        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
          {selectedInBase.length > 0 && (
            <button
              type="button"
              onClick={() => { void deactivate(selectedInBase); }}
              disabled={loading}
              style={{ ...s.confirmBtn, background: '#6a4c93', padding: '6px 12px', fontSize: '0.75rem' }}
            >
              Deactivate Selected
            </button>
          )}
          {selectedToStore.length > 0 && (
            <button
              type="button"
              aria-disabled={bulkStoreBlocked || undefined}
              aria-describedby={bulkStoreBlocked ? 'bulk-store-blocked' : undefined}
              onClick={() => { if (!bulkStoreBlocked) openStore(selectedToStore, true); }}
              style={{ ...s.confirmBtn, background: '#2e7d32', padding: '6px 12px', fontSize: '0.75rem', ...(bulkStoreBlocked ? s.blockedBtn : null) }}
            >
              Store Selected in Base
            </button>
          )}
          {selectedToStore.length > 0 && bulkStoreBlocked && (
            <span id="bulk-store-blocked" style={s.blockedNote}>
              {STORE_NEEDS_NEARBY_BASE}: every selected unit on the board must touch a base.
            </span>
          )}
          <input
            type="text"
            placeholder="Search name, type or ID..."
            aria-label="Search units by type or ID"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="search-input"
            style={s.searchField}
          />
        </div>
      </div>

      <ActionStatusLine status={status} onDismiss={() => setStatus(null)} />

      {filteredUnits.length > 0 ? (
        <>
          {renderSection(
            'inBase',
            'In base',
            'Activated in a Military Base: ready to be placed on a cell touching its base. Deactivate puts one back to sleep in the same base. Combine, split and attach are in your Military Bases below.',
            sections.inBase,
            'No activated units in a base.',
          )}
          {renderSection(
            'placed',
            'Placed on board',
            'Store in base works from a cell touching one of your Military Bases. Choose whether it goes in active or dormant.',
            sections.placed,
            'No units on the board.',
          )}
          {sections.notPlaced.length > 0 && renderSection(
            'notPlaced',
            'Not placed yet',
            'Built, but never placed and not in a base. It can be stored in any of your Military Bases.',
            sections.notPlaced,
            '',
          )}
        </>
      ) : <div style={s.empty}>No matching units found.</div>}

      {/* Store in base (R3-10): into a base touching the unit, active or dormant. */}
      {storeUnits && (
        <div style={s.modalOverlay}>
          <div style={s.modalContent} role="dialog" aria-modal="true" aria-labelledby="store-modal-title">
            <h3 id="store-modal-title" style={{ marginTop: 0, fontSize: '1.1rem' }}>
                {storeIsBulk ? `Store ${storeUnits.length} Units in a Base` : `Store ${storeUnits[0] ? unitName(storeUnits[0]) : ''} in a Base`}
            </h3>
            <p style={{ fontSize: '0.8rem', color: '#bbb', lineHeight: '1.4' }}>
              {storeIsBulk ? 'The selected units go' : `${storeUnits[0] ? unitNameWithType(storeUnits[0]) : ''} goes`} into the
              base, off the board. A unit on the board goes in from a cell touching the base; one that has
              not been placed yet can go into any base.
            </p>
            <label htmlFor="store-base" style={s.fieldLabel}>Military Base</label>
            <select
              id="store-base"
              value={baseId}
              onChange={(e) => setBaseId(e.target.value)}
              style={s.input}
              autoFocus
            >
              <option value="">
                {baseChoices.some(b => !b.unavailable) ? 'Select a base…' : noBaseText}
              </option>
              {baseChoices.map(base => (
                <option key={base.id} value={base.id} disabled={!!base.unavailable}>
                  {base.label}{base.unavailable ? ` (${base.unavailable})` : ''}
                </option>
              ))}
            </select>
            <fieldset style={s.fieldset}>
              <legend style={s.fieldLabel}>Store as</legend>
              <label style={s.radioLabel}>
                <input
                  type="radio"
                  name="store-mode"
                  value="dormant"
                  checked={!storeActive}
                  onChange={() => setStoreActive(false)}
                  style={s.radio}
                />
                Store dormant
                <span style={s.radioHint}>Switched off in the base.</span>
              </label>
              <label style={s.radioLabel}>
                <input
                  type="radio"
                  name="store-mode"
                  value="active"
                  checked={storeActive}
                  onChange={() => setStoreActive(true)}
                  style={s.radio}
                />
                Store active
                <span style={s.radioHint}>Ready to be placed next to the base again.</span>
              </label>
            </fieldset>
            {/* Each refusal in the server's own words, per unit. */}
            {storeProblems.length > 0 && (
              <div role="alert" style={s.error}>
                <div style={{ fontWeight: 'bold' }}>
                  {storeProblems.length === 1 ? 'Not stored:' : `${storeProblems.length} units were not stored:`}
                </div>
                <ul style={s.problemList}>
                  {storeProblems.map(p => <li key={p.unitId}>{p.label}: {p.message}</li>)}
                </ul>
              </div>
            )}
            <div style={s.modalActions}>
              <button type="button" onClick={closeStoreModal} style={s.cancelBtn}>Cancel</button>
              <button type="button" onClick={handleStore} disabled={loading || !baseId} style={s.confirmBtn}>
                {loading ? 'Processing...' : storeActive ? 'Store active' : 'Store dormant'}
              </button>
            </div>
          </div>
        </div>
      )}

      {renamingUnit && (
        <RenamePieceDialog
          kind="unit"
          id={renamingUnit.global_id}
          customName={renamingUnit.custom_name}
          typeLabel={unitTypeLabel(renamingUnit)}
          onClose={() => setRenamingUnit(null)}
          onSaved={refresh}
        />
      )}
    </section>
  );
}

/** A section's select-all box: checked when all its rows are, mixed when some are (WCAG 2.1.1). */
function SelectAll({ label, ids, selectedIds, onChange }: {
  label: string;
  ids: readonly number[];
  selectedIds: ReadonlySet<number>;
  onChange: (ids: readonly number[], on: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const count = ids.filter(id => selectedIds.has(id)).length;
  const all = ids.length > 0 && count === ids.length;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = count > 0 && !all;
  }, [count, all]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      checked={all}
      onChange={() => onChange(ids, !all)}
      style={s.checkbox}
    />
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
const MENU_FALLBACK_HEIGHT = 120; // used only before the menu has been measured

/**
 * One item of a unit's action menu. With `disabledReason` it is shown greyed out with the reason
 * written under it, and does nothing; it stays focusable (`aria-disabled`, not `disabled`) so a
 * keyboard or screen-reader user can still reach the reason.
 */
interface MenuItem {
  key: string;
  icon: string;
  label: string;
  onSelect: () => void;
  disabledReason?: string;
}

const ActionMenu = ({ unit, items }: { unit: Unit, items: MenuItem[] }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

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
      aria-label={`Actions for ${unitName(unit)}`}
      style={{ ...s.popover, top: coords?.top ?? 0, left: coords?.left ?? 0, visibility: coords ? 'visible' : 'hidden' }}
    >
      {items.map(item => (
        <button
          key={item.key}
          type="button"
          role="menuitem"
          className="menu-item"
          aria-disabled={item.disabledReason ? true : undefined}
          style={item.disabledReason ? { ...s.menuItem, ...s.menuItemDisabled } : s.menuItem}
          onClick={() => {
            if (item.disabledReason) return;
            item.onSelect();
            setIsOpen(false);
          }}
        >
          <span aria-hidden="true" style={{ color: '#aaa', marginRight: '8px' }}>{item.icon}</span>
          <span>
            {item.label}
            {item.disabledReason && <span style={s.menuReason}>{item.disabledReason}</span>}
          </span>
        </button>
      ))}
    </div>
  );

  return (
    <div style={{ position: 'relative' }}>
      <button
        ref={anchorRef}
        type="button"
        className="menu-btn"
        aria-label={`Actions for ${unitName(unit)}`}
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
  unitName: { color: '#e0e0e0', fontWeight: 600, fontSize: '0.9rem', marginBottom: '4px' },
  whereLine: { marginTop: '6px', fontSize: '0.72rem', color: '#aaa', whiteSpace: 'nowrap' },
  checkbox: { accentColor: '#bb86fc', width: '15px', height: '15px', cursor: 'pointer', margin: 0 },
  problemList: { margin: '6px 0 0', paddingLeft: '18px', lineHeight: 1.5 },
  empty: { padding: '2rem', color: '#555', textAlign: 'center' },
  emptySmall: { padding: '0.5rem 0 1rem', color: '#999', fontSize: '0.8rem' },
  sectionBlock: { marginBottom: '1.25rem' },
  sectionTitle: { margin: '0 0 4px', fontSize: '0.8rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#ddd' },
  sectionCount: { color: '#aaa', fontWeight: 400 },
  sectionHint: { margin: '0 0 8px', fontSize: '0.75rem', color: '#aaa', lineHeight: 1.4 },
  menuItemDisabled: { cursor: 'not-allowed', color: '#999' },
  menuReason: { display: 'block', fontSize: '0.7rem', color: '#ffb74d', marginTop: '2px' },
  blockedBtn: { background: '#444', color: '#ddd', cursor: 'not-allowed' },
  blockedNote: { fontSize: '0.72rem', color: '#ffb74d', maxWidth: '220px' },
  fieldset: { border: '1px solid #333', borderRadius: '4px', margin: '12px 0 0', padding: '4px 10px 10px' },
  radioLabel: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', marginTop: '8px', fontSize: '0.85rem', color: '#e0e0e0', cursor: 'pointer' },
  radio: { accentColor: '#bb86fc', margin: 0 },
  radioHint: { flexBasis: '100%', paddingLeft: '20px', fontSize: '0.72rem', color: '#aaa' },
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