import { useState, useMemo, useEffect, useId, useRef, type CSSProperties } from 'react';
import { useRememberedScroll, CONSTRUCT_LIST_SCROLL_KEY } from '../useRememberedScroll';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import '../../styles/storeStyles.css';
import { resourceColors } from '../../styleConstants';
import { InfoTooltip } from '../InfoTooltip';
import { isTabled } from '../../lib/tabledTypes';
import { effectiveBuildTime, formatIntervals } from '../../lib/buildTime';
import { canGoToBase, deliveryBaseOptions, freeWorkers } from '../militaryDashboard/militaryRoster';
import type { FacilityType, UnitType } from '../../types';

const COST_KEYS = [
  'treasury_cost', 'steel_cost', 'aluminum_cost', 'copper_cost', 
  'platinum_cost', 'titanium_cost', 'gold_cost', 'diamond_cost', 'uranium_cost'
];

// Updated keys to map from underscore case cost keys
const RESOURCE_MAP: Record<string, string> = {
  treasury_cost: 'Treasury',
  steel_cost: 'Steel',
  aluminum_cost: 'Aluminum',
  copper_cost: 'Copper',
  platinum_cost: 'Platinum',
  titanium_cost: 'Titanium',
  gold_cost: 'Gold',
  diamond_cost: 'Diamond', 
  uranium_cost: 'Uranium'
};

// Styles for the confirm window's "when it is built" choice. Inline because storeStyles.css is
// shared; text colours are at least 4.5:1 on the window's #1e1e1e (WCAG 1.4.3).
const DELIVER_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '6px', margin: '12px 0 0' };
const DELIVER_LABEL_STYLE: CSSProperties = { fontSize: '0.75rem', color: '#bbb', textTransform: 'uppercase', letterSpacing: '0.05em' };
const DELIVER_HELP_STYLE: CSSProperties = { margin: 0, fontSize: '0.8rem', color: '#bbb', lineHeight: 1.4 };
const ERROR_STYLE: CSSProperties = { color: '#ffcdd2', fontSize: '0.85rem', margin: '12px 0 0', background: 'rgba(198,40,40,0.15)', padding: '8px', borderRadius: '4px' };

// --- View persistence -------------------------------------------------------
// The Store is unmounted whenever the player switches game tabs (Dashboard.tsx
// renders each panel conditionally), so plain component state was lost every time
// and the player was dropped back on "unit" at the first factory. We keep the two
// view selections in sessionStorage so the same tab restores what the player was
// looking at. sessionStorage (not localStorage) on purpose: this is ephemeral view
// state that should not outlive the browser session.
export const STORE_VIEW_STORAGE_KEY = 'pnp:store-view';

export type StoreView = {
  selectedType: 'unit' | 'facility';
  selectedFactoryId: number | null;
};

const DEFAULT_STORE_VIEW: StoreView = { selectedType: 'unit', selectedFactoryId: null };

function viewStorage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null; // storage can throw when disabled/blocked (private mode, iframe)
  }
}

/** Read the persisted Store view, falling back to defaults on anything unusable. */
export function readStoreView(storage: Storage | null = viewStorage()): StoreView {
  if (!storage) return { ...DEFAULT_STORE_VIEW };
  try {
    const raw = storage.getItem(STORE_VIEW_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STORE_VIEW };
    const parsed = JSON.parse(raw) as Partial<StoreView>;
    const selectedType = parsed?.selectedType === 'facility' ? 'facility' : 'unit';
    const id = Number(parsed?.selectedFactoryId);
    return {
      selectedType,
      selectedFactoryId: Number.isFinite(id) && parsed?.selectedFactoryId !== null ? id : null,
    };
  } catch {
    return { ...DEFAULT_STORE_VIEW };
  }
}

/** Persist the Store view. Never throws — a full/blocked quota must not break the UI. */
export function writeStoreView(view: StoreView, storage: Storage | null = viewStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(STORE_VIEW_STORAGE_KEY, JSON.stringify(view));
  } catch {
    /* ignore — persistence is a convenience, not a requirement */
  }
}
// ---------------------------------------------------------------------------

export function FactoryStore() {
  const { facilities, facilityTypes, unitTypes, nation, units } = useGameData();
  // The list of things to build scrolls on its own; come back to the same spot in it.
  const listRef = useRef<HTMLDivElement>(null);
  useRememberedScroll(CONSTRUCT_LIST_SCROLL_KEY, listRef);
  // Workers an order may use up (Troops: 1 Worker -> 2 Troops, founder 2026-12-17).
  const workersFree = useMemo(() => freeWorkers(units ?? []).length, [units]);

  // Lazy initialisers: restore the view the player left behind on this tab.
  const [selectedType, setSelectedType] = useState<'unit' | 'facility'>(() => readStoreView().selectedType);
  const [selectedFactoryId, setSelectedFactoryId] = useState<number | null>(() => readStoreView().selectedFactoryId);
  const [confirmItem, setConfirmItem] = useState<any>(null);
  // Where a military unit goes when it is built: '' = unplaced, to put on the board; otherwise the
  // global_id of one of the nation's Military Bases, where it arrives dormant (founder's rule 1).
  const [deliverTo, setDeliverTo] = useState<string>('');
  const [purchaseError, setPurchaseError] = useState<string | null>(null);
  const [purchasing, setPurchasing] = useState(false);
  const dialogId = useId();

  useEffect(() => {
    writeStoreView({ selectedType, selectedFactoryId });
  }, [selectedType, selectedFactoryId]);

  const availableFactories = useMemo(() => {
    return facilities.filter(f =>
      f.facility_type?.toLowerCase().includes('factory') &&
      f.is_active
    );
  }, [facilities]);

  // Falls back to the first factory both on a fresh view and when the remembered factory has
  // since been destroyed or disabled. While the data has not loaded yet (no factories) the
  // restored id is kept. Adjusted during render, not in an effect, so a factory that no longer
  // exists is never drawn as selected.
  if (
    availableFactories.length > 0 &&
    !availableFactories.some(f => Number(f.global_id) === Number(selectedFactoryId))
  ) {
    setSelectedFactoryId(Number(availableFactories[0].global_id));
  }

  const activeFactory = useMemo(() => {
    return availableFactories.find(f => Number(f.global_id) === Number(selectedFactoryId));
  }, [availableFactories, selectedFactoryId]);

  const activeFactoryType = useMemo(() => {
    return facilityTypes.find(ft => ft.facility_type === activeFactory?.facility_type);
  }, [facilityTypes, activeFactory]);

  const purchasableItems = useMemo(() => {
    if (!activeFactoryType || !nation) return [];
    
    const isUnit = selectedType === 'unit';
    const source = isUnit ? unitTypes : facilityTypes;

    return source.filter(item => {
      const meetLevel = item.factory_lvl <= activeFactoryType.mfg_level;
      // Units too, since the founder's military rules (2026-12-15): a tabled type
      // (`is_available = false`; the Nuclear Warhead was, until 2026-12-25) is not in this game, and a type that is
      // not for sale (`is_purchasable = false`: the Worker) is never offered. A missing flag means
      // it is on sale. Troops are an ordinary build again (founder, 2026-12-17).
      const canBePurchased = item.is_purchasable !== false && !isTabled(item);
      const isNationAuthorized = !item.proprietary_nation || String(item.proprietary_nation) === String(nation.id);

      return meetLevel && canBePurchased && isNationAuthorized && item.unit_type !== 'Worker';
    });
  }, [selectedType, activeFactoryType, unitTypes, facilityTypes, nation]);

  const groupedItems = useMemo(() => {
    const groups: Record<string, any[]> = {};
    const groupKey = selectedType === 'unit' ? 'class' : 'output_type';
    
    purchasableItems.forEach(item => {
      const val = item[groupKey] || 'Other';
      if (!groups[val]) groups[val] = [];
      groups[val].push(item);
    });
    return groups;
  }, [purchasableItems, selectedType]);

  const checkAffordability = (item: any) => {
    if (!activeFactory || !nation) return false;
    for (const key of COST_KEYS) {
      const cost = item[key] || 0;
      if (cost === 0) continue;
      
      const resourceName = RESOURCE_MAP[key];
      
      // Fixed: Checked against consistent lowercase factory keys
      const balance = resourceName === 'Treasury' 
        ? (nation.treasury || 0) 
        : (activeFactory[resourceName.toLowerCase()] || 0);
        
      if (balance < cost) return false;
    }
    if (workersFree < (item.worker_cost || 0)) return false;
    return true;
  };

  // A military unit (any class but Trade and Labor, default D8) can be built straight into a base.
  const offersBase = !!confirmItem && selectedType === 'unit' && canGoToBase(confirmItem.unit_type, unitTypes);
  const baseOptions = useMemo(() => deliveryBaseOptions(facilities), [facilities]);
  // A base that has since gone (or left the board) is not sent; the order falls back to "place on the board".
  const deliverBase = offersBase ? baseOptions.find(b => String(b.id) === deliverTo && !b.unavailable) ?? null : null;

  const openConfirm = (item: UnitType | FacilityType) => {
    setConfirmItem(item);
    setDeliverTo('');
    setPurchaseError(null);
  };

  const closeConfirm = () => {
    setConfirmItem(null);
    setPurchaseError(null);
  };

  const handlePurchase = async () => {
    if (!confirmItem || !activeFactory || !nation) return;
    const pieceType = selectedType === 'unit' ? confirmItem.unit_type : confirmItem.facility_type;

    setPurchasing(true);
    setPurchaseError(null);
    try {
      // `p_base_id` is optional on the server (default null = arrives unplaced), so it is sent only
      // when the player picked a base.
      const { error } = await supabase.rpc('create_order', {
        p_piece_type: pieceType,
        p_nation_id: nation.id,
        p_factory_global_id: activeFactory.global_id,
        ...(deliverBase ? { p_base_id: deliverBase.id } : {}),
      });
      // The server's refusal is shown as it is, inside the window, not in a browser alert.
      if (error) setPurchaseError(error.message);
      else closeConfirm();
    } catch (err) {
      setPurchaseError(err instanceof Error ? err.message : String(err));
    } finally {
      setPurchasing(false);
    }
  };

  return (
    <div className="store-container">
      <header className="store-header">
        Build a 
        <select
          aria-label="What to build"
          className="store-select"
          value={selectedType}
          onChange={(e) => setSelectedType(e.target.value as any)}
        >
          <option value="unit">unit</option>
          <option value="facility">facility</option>
        </select>
        at
        <select
          aria-label="Build location (factory)"
          className="store-select"
          value={selectedFactoryId || ''}
          onChange={(e) => setSelectedFactoryId(Number(e.target.value))}
        >
          {availableFactories.map(f => (
            <option key={f.global_id} value={f.global_id}>
              {`${f.facility_type} #${f.type_id}`}
            </option>
          ))}
        </select>

        <InfoTooltip label="About manufacturing" maxWidth={460}>
              <div>
                Manufacturing is a critical aspect of your nation's economy. Factories are the only facilities 
                that can manufacture - if this screen is empty, you need to build or enable a factory.
              </div>
              <div>
                Switch between units and facilities, and which factory you're using, with the dropdowns at the top of the screen.
              </div>
              <div>
                Pieces you can manufacture are green, while those you don't have enough resources for are red.
              </div>
              <div>
                The build time, in intervals, is displayed in the upper right of each piece card. It is for
                the factory you have chosen: every tier the factory is above the piece's own tier halves it.
              </div>
              <div>
                If your factory is destroyed or disabled, active orders will no longer progress.
              </div>
        </InfoTooltip>
      </header>

      <div className="store-body" ref={listRef}>
        {Object.entries(groupedItems).length === 0 && (
          <p className="no-items">No items available for this factory level.</p>
        )}
        
        {Object.entries(groupedItems).map(([groupName, items]) => (
          <div key={groupName} className="store-row-group">
            <h4 className="row-title">{groupName}</h4>
            <div className="card-grid">
              {items.map((item, idx) => {
                const canAfford = checkAffordability(item);
                const name = selectedType === 'unit' ? item.unit_type : item.facility_type;
                
                return (
                  // Operable from the keyboard as well as the mouse (WCAG 2.1.1): it was a plain
                  // clickable <div>, which Tab never reached. An unaffordable card stays reachable,
                  // marked aria-disabled, so its costs can still be read.
                  <div 
                    key={`${name}-${idx}`} 
                    className={`purchase-card ${!canAfford ? 'disabled' : ''}`}
                    style={{backgroundColor: canAfford ? '#042415'  : '#240404' }}
                    role="button"
                    tabIndex={0}
                    aria-disabled={!canAfford}
                    onClick={() => canAfford && openConfirm(item)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return;
                      e.preventDefault();
                      if (canAfford) openConfirm(item);
                    }}
                  >
                    <span className="card-name" style={{display: 'flex', justifyContent: 'space-between'}}>
                      <div> {name}{(item.units_per_order ?? 1) > 1 ? ` ×${item.units_per_order}` : ''} </div>
                      {/* At THIS factory: halved per tier above the piece's (founder, 2026-12-24). */}
                      <div style={{fontSize: '.7rem', border: '1px solid', borderRadius: '7px', paddingInline: '5px', fontWeight: 'normal', marginLeft: '10px', textAlign: 'center'}}> {formatIntervals(effectiveBuildTime(item.build_time, activeFactoryType?.mfg_level, item.factory_lvl))} </div>
                    </span>
                    <div className="cost-container">
                      {COST_KEYS.map(key => {
                        const cost = item[key];
                        if (!cost) return null;
                        
                        const resName = RESOURCE_MAP[key];
                        const tagColor = resourceColors[resName] || '#000000';
                        
                        // Fixed: Standardized balance/stock calculations to match checkAffordability logic
                        const stock = resName === 'Treasury' 
                          ? (nation?.treasury || 0) 
                          : (activeFactory?.[resName.toLowerCase()] || 0);
        
                        return (
                          <div 
                            key={key} 
                            className={`cost-tag ${stock < cost ? 'insufficient' : ''}`}
                            style={{ borderLeft: `3px solid ${tagColor}` }}
                          >
                            <span style={{ color: tagColor, fontWeight: 'bold' }}>{resName}</span>
                            <span style={{ color: stock < cost ? 'red' : 'lime' }}> 
                              {stock.toLocaleString()} / {cost.toLocaleString()}
                            </span>
                          </div>
                        );
                      })}
                      {/* A unit that uses up Workers (Troops: 1). Only a Worker not working at a
                          facility counts; the server picks which. */}
                      {(item.worker_cost || 0) > 0 && (
                        <div
                          className={`cost-tag ${workersFree < item.worker_cost ? 'insufficient' : ''}`}
                          style={{ borderLeft: '3px solid #bbb' }}
                        >
                          <span style={{ color: '#ddd', fontWeight: 'bold' }}>Workers</span>
                          <span style={{ color: workersFree < item.worker_cost ? 'red' : 'lime' }}>
                            {' '}{workersFree} / {item.worker_cost}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {confirmItem && (
        <div className="modal-overlay">
          <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby={`${dialogId}-title`}>
            <h3 id={`${dialogId}-title`}>Confirm Construction</h3>
            <p>Order {selectedType === 'unit' && (confirmItem.units_per_order ?? 1) > 1 ? `${confirmItem.units_per_order}x` : '1x'} <strong>{selectedType === 'unit' ? confirmItem.unit_type : confirmItem.facility_type}</strong>?</p>
            {selectedType === 'unit' && (confirmItem.worker_cost ?? 0) > 0 && (
              <p style={DELIVER_HELP_STYLE}>
                Uses up {confirmItem.worker_cost} {confirmItem.worker_cost === 1 ? 'Worker' : 'Workers'} not working at a facility.
              </p>
            )}
            {offersBase && (
              // Founder's rule 1: a military piece from the store either goes straight into a
              // Military Base as a dormant unit (off the board), or is placed on the board like any
              // other piece. Once placed, it cannot be picked up and placed somewhere else.
              <div style={DELIVER_STYLE}>
                <label htmlFor={`${dialogId}-deliver`} style={DELIVER_LABEL_STYLE}>When it is built</label>
                <select
                  id={`${dialogId}-deliver`}
                  className="store-select"
                  style={{ width: '100%' }}
                  value={deliverBase ? String(deliverBase.id) : ''}
                  onChange={(e) => setDeliverTo(e.target.value)}
                >
                  <option value="">Place on the board when built</option>
                  {baseOptions.map(b => (
                    <option key={b.id} value={b.id} disabled={!!b.unavailable}>
                      Send to base: {b.label}{b.unavailable ? ` (${b.unavailable})` : ''}
                    </option>
                  ))}
                </select>
                <p style={DELIVER_HELP_STYLE}>
                  {deliverBase
                    ? 'It arrives in the base, off the board, with no upkeep. Place it from there onto a cell next to the base.'
                    : 'It waits, unplaced, for you to put it on the board. Once placed it stays where it is.'}
                </p>
              </div>
            )}
            {purchaseError && <p role="alert" style={ERROR_STYLE}>{purchaseError}</p>}
            <div className="modal-actions">
              <button type="button" className="btn-cancel" onClick={closeConfirm}>Cancel</button>
              <button type="button" className="btn-confirm" onClick={handlePurchase} disabled={purchasing}>
                {purchasing ? 'Ordering…' : 'Authorize Production'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}