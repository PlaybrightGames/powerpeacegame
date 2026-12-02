import React, { useState, useEffect, useMemo } from 'react';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import '../../styles/economyStyles.css';
import { manifestFor, manifestLabel, carriedAmount } from './shipmentManifest';

// Resource options helper
export const RESOURCE_OPTIONS = [
  'Energy', 'Gas', 'Coal', 'Fuel', 'Water', 'Food', 'Oxygen', 'Steel', 
  'Aluminum', 'Copper', 'Platinum', 'Titanium', 'Gold', 'Diamond', 
  'Uranium', 'Oil', 'Methane', 'Copper Ore', 'Gold Ore', 
  'Iron Ore', 'Aluminum Ore', 'Titanium Ore', 'Platinum Ore', 'Uranium Ore'
].map(res => ({
  value: res,
  label: res.replace(/([A-Z])/g, ' $1').trim() 
}));

interface ShippingUnit {
  id: number;
  unit_type: string;
  type_id: number;
  display_name: string;
}

// ---------------------------------------------------------------------------
// Piece pickers (playtest feedback: "Dropdowns … for piece/facility ID numbers")
// ---------------------------------------------------------------------------
// `create_shipment` / `complete_shipment` identify a piece by the PAIR
// (type string, type_id) — e.g. ('Steel Mill', 3). The player used to type both by
// hand. A piece is now picked from a list, and the two RPC arguments are decoded from
// the single <option> value.
interface PieceOption {
  /** Group heading in the dropdown. */
  group: 'Settlements' | 'Facilities' | 'Units';
  /** settlement_type / facility_type / unit_type — goes to p_*_type. */
  pieceType: string;
  /** type_id — goes to p_*_id. */
  typeId: number;
  display_name: string;
}

/** Encode/decode a piece as one <option> value, since a piece needs two RPC fields. */
export const encodePieceValue = (pieceType: string, typeId: number | string): string =>
  `${pieceType}|${typeId}`;

export const decodePieceValue = (value: string): { pieceType: string; typeId: string } => {
  const separator = value.lastIndexOf('|');
  if (separator < 0) return { pieceType: '', typeId: '' };
  return { pieceType: value.slice(0, separator), typeId: value.slice(separator + 1) };
};

const PIECE_GROUPS: PieceOption['group'][] = ['Settlements', 'Facilities', 'Units'];

export function ManagementActions() {
  const { shipments, shipmentItems, profile, units, unitTypes, facilities, settlements } = useGameData();
  const [hoveredIcon, setHoveredIcon] = useState<string | null>(null);
  
  const [activeModal, setActiveModal] = useState<'payment' | 'shipment' | 'complete' | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [availableUnits, setAvailableUnits] = useState<ShippingUnit[]>([]);

  const [payNationInput, setPayNationInput] = useState('');
  const [payAmountInput, setPayAmountInput] = useState('');

  const initialShipmentState = {
    resource: '',
    amount: '', 
    originId: '',
    originType: '',
    // The <select> is keyed by the unit's global_id, but the RPC wants its type_id —
    // both are kept so the control still shows the picked unit after selection.
    unitGlobalId: '',
    unitId: '',
    unitType: '',
    destination: '', 
    notes: ''
  };

  const [shipmentForm, setShipmentForm] = useState(initialShipmentState);

  const [completeForm, setCompleteForm] = useState({
    shipmentId: '',
    // Which resource off the manifest is being delivered — a shipment can carry several.
    resource: '',
    amount: '', 
    destinationId: '',
    destinationType: '', 
    destinationNation: ''
  });

  const selectedShipment = shipments?.find(s => s.shipment_id === parseInt(completeForm.shipmentId));

  // Every piece this nation owns that a shipment can start from or be delivered into.
  // Units are limited to active, shipment-enabled ones — the same rule the RPCs enforce.
  const ownPieces: PieceOption[] = useMemo(() => {
    const settlementPieces: PieceOption[] = (settlements || []).map((s: any) => ({
      group: 'Settlements',
      pieceType: s.settlement_type,
      typeId: Number(s.type_id),
      display_name: `${s.name} (${s.settlement_type} #${s.type_id})`,
    }));

    const facilityPieces: PieceOption[] = (facilities || []).map((f: any) => ({
      group: 'Facilities',
      pieceType: f.facility_type,
      typeId: Number(f.type_id),
      display_name: `${f.facility_type} #${f.type_id}`,
    }));

    const unitPieces: PieceOption[] = (units || [])
      .filter((u: any) => {
        const typeData = (unitTypes || []).find(t => t.unit_type === u.unit_type);
        return !!u.is_active && !!typeData?.is_shipment_enabled;
      })
      .map((u: any) => ({
        group: 'Units',
        pieceType: u.unit_type,
        typeId: Number(u.type_id),
        display_name: `${u.unit_type} #${u.type_id}`,
      }));

    return [...settlementPieces, ...facilityPieces, ...unitPieces];
  }, [settlements, facilities, units, unitTypes]);

  // A shipment can be delivered into ANOTHER nation's piece (complete_shipment allows it),
  // but we only hold our own nation's rows — so the picker is offered for our own pieces
  // and the manual type/id fields stay available for a foreign destination.
  const isOwnDestination = !!profile?.nation_id && completeForm.destinationNation === profile.nation_id;

  const renderPieceOptions = () => PIECE_GROUPS.map(group => {
    const options = ownPieces.filter(p => p.group === group);
    if (options.length === 0) return null;
    return (
      <optgroup key={group} label={group}>
        {options.map(p => (
          <option key={`${p.pieceType}-${p.typeId}`} value={encodePieceValue(p.pieceType, p.typeId)}>
            {p.display_name}
          </option>
        ))}
      </optgroup>
    );
  });

  const openModal = (kind: 'payment' | 'shipment' | 'complete') => {
    setErrorMessage('');
    // Default a delivery to our own nation so the piece picker is available immediately.
    if (kind === 'complete') {
      setCompleteForm(prev => ({ ...prev, destinationNation: profile?.nation_id ?? '' }));
    }
    setActiveModal(kind);
  };

  // Fetch valid shipping units when the shipment modal is opened
  useEffect(() => {
    if (activeModal === 'shipment') {
      fetchShippingUnits();
    }
  }, [activeModal, units, unitTypes]);

  const fetchShippingUnits = () => {
    console.log("--- Debug: Fetching Shipping Units ---");
    console.log("Raw Units from Context:", units);
    console.log("UnitTypes Map from Context:", unitTypes);
  
    if (!units || units.length === 0) {
      console.warn("Debug: No units found in context.");
      return;
    }
  
    if (!unitTypes || Object.keys(unitTypes).length === 0) {
      console.warn("Debug: No unitTypes found in context.");
      return;
    }
  
    try {
      const validUnits = units.filter((u: any) => {
        // Search the array for the object where unit_type matches
        const typeData = unitTypes.find(t => t.unit_type === u.unit_type);
        
        const isActive = !!u.is_active;
        const hasTypeData = !!typeData;
        const isEnabled = !!typeData?.is_shipment_enabled;
      
        return isActive && hasTypeData && isEnabled;
      });
  
      console.log("Final Filtered Units:", validUnits);
  
      const formattedUnits = validUnits.map((u: any) => ({
        id: u.global_id, // Your new global_id
        unit_type: u.unit_type,
        type_id: u.type_id,
        display_name: `${u.unit_type} #${u.type_id}`
      }));
      
      console.log("Setting availableUnits to:", formattedUnits);
      setAvailableUnits(formattedUnits);
  
    } catch (err) {
      console.error("Debug: Error in fetchShippingUnits logic:", err);
      setErrorMessage("Error processing unit data.");
    }
  };

  const closeModal = () => {
    setActiveModal(null);
    setErrorMessage('');
    setPayNationInput('');
    setPayAmountInput('');
    setShipmentForm(initialShipmentState);
    setCompleteForm({ shipmentId: '', resource: '', amount: '',
      destinationId: '', 
      destinationType: '',
      destinationNation: ''
    });
  };

  const handleCreateShipment = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
  
    if (!profile?.nation_id) {
      setErrorMessage('Error: User profile or Nation ID not found.');
      return;
    }
  
    const { error } = await supabase.rpc('create_shipment', { 
      p_resource: shipmentForm.resource,
      p_amount: parseInt(shipmentForm.amount), 
      p_origin_id: parseInt(shipmentForm.originId), 
      p_origin_type: shipmentForm.originType,
      p_origin_nation: profile.nation_id,
      p_unit_id: parseInt(shipmentForm.unitId),       
      p_unit_type: shipmentForm.unitType,             
      p_destination: shipmentForm.destination, 
      p_notes: shipmentForm.notes,
    });
  
    if (error) setErrorMessage(error.message);
    else closeModal();
  };

  const handleCompleteShipment = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    const { error } = await supabase.rpc('complete_shipment', { 
      p_shipment_id: parseInt(completeForm.shipmentId),
      p_resource: completeForm.resource,
      p_amount: parseInt(completeForm.amount),
      p_destination_id: parseInt(completeForm.destinationId),
      p_destination_type: completeForm.destinationType,
      p_destination_nation: completeForm.destinationNation
    });
    if (error) setErrorMessage(error.message);
    else closeModal();
  };

  const handlePayNation = async (e: React.FormEvent) => {
    e.preventDefault();
    const { error } = await supabase.rpc('pay_nation', { 
      receiving_nation: payNationInput, 
      amount: parseInt(payAmountInput)
    });
    if (error) setErrorMessage(error.message);
    else closeModal();
  };

  const ACTIONS = [
    { id: 'shipment', label: 'Create Shipment', count: shipments?.length || 0, tooltip: 'Withdraw resources and load onto a unit', onClick: () => openModal('shipment') },
    { id: 'complete_shipment', label: 'Complete Shipment', count: null, tooltip: 'Deposit unit resources into a destination', onClick: () => openModal('complete') },
    { id: 'payment', label: 'Make Payment', count: null, tooltip: 'Transfer currency to another nation', onClick: () => openModal('payment') },
  ];

  return (
    <section className="summary-container">
      <header className="consumption-header">
        <h3>Logistics & Command</h3>
      </header>

      <div className="action-list">
        {ACTIONS.map((action) => (
          <div key={action.id} className="resource-item action-button" onClick={action.onClick} style={{ padding: '0.8rem 1.2rem' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px' }}>
              <span className="cost-label" style={{ color: '#fff', fontWeight: 'bold' }}>{action.label}</span>
              {action.count !== null && <span className="sub-text">({action.count})</span>}
            </div>
            <div className="info-icon" onMouseEnter={() => setHoveredIcon(action.id)} onMouseLeave={() => setHoveredIcon(null)}>
              i
              {hoveredIcon === action.id && <div className="tooltip">{action.tooltip}</div>}
            </div>
          </div>
        ))}
      </div>

      {activeModal === 'complete' && (
  <div className="modal-overlay">
    <div className="modal-content modal-large">
      <h4>Complete Shipment</h4>
      <p className="sub-text">Deposit resources from an active shipment into a target destination.</p>
      
      <form onSubmit={handleCompleteShipment}>
        <div className="form-grid">
          
          {/* SHIPMENT SELECTION DROPDOWN */}
          <div className="input-group" style={{ gridColumn: 'span 2' }}>
            <label>Select Active Shipment</label>
            <select 
              required
              className="modal-select"
              aria-label="Select Active Shipment"
              value={completeForm.shipmentId}
              onChange={(e) => {
                // Picking a shipment clears any previous resource/amount rather than
                // carrying a stale pair over from a different manifest.
                setCompleteForm({
                  ...completeForm,
                  shipmentId: e.target.value,
                  resource: '',
                  amount: ''
                });
              }}
            >
              <option value="" disabled>Select a shipment to deliver...</option>
              {shipments && shipments.length > 0 ? (
                shipments.map((s) => (
                  <option key={s.shipment_id} value={s.shipment_id}>
                    ID: {s.shipment_id} — {manifestLabel(shipmentItems, s.shipment_id)}
                  </option>
                ))
              ) : (
                <option disabled>No active shipments found</option>
              )}
            </select>
          </div>

          {/* SHIPMENT INFO CARD */}
          {selectedShipment && (
            <div className="info-box" style={{ gridColumn: 'span 2', background: '#222', padding: '10px', borderRadius: '4px', border: '1px solid #444', marginBottom: '10px' }}>
              <p style={{ margin: 0, fontSize: '0.85rem', color: '#aaa' }}>
                <strong>Cargo:</strong> {manifestLabel(shipmentItems, selectedShipment.shipment_id)} <br />
                <strong>Currently on:</strong> {selectedShipment.unit_type} #{units?.find(u => u.global_id === selectedShipment.unit_id)?.type_id || "Unknown ID"}<br />
                <strong>Destination:</strong> {selectedShipment.destination}
              </p>
            </div>
          )}

          {/* Which resource off the manifest. Required now that a shipment can carry more
              than one — "deliver 400" is otherwise ambiguous. */}
          <div className="input-group">
            <label htmlFor="mgmt-deliver-resource">Resource to Deposit</label>
            <select
              id="mgmt-deliver-resource"
              className="modal-select"
              required
              value={completeForm.resource}
              disabled={!selectedShipment}
              onChange={(e) => setCompleteForm({ ...completeForm, resource: e.target.value, amount: selectedShipment ? String(carriedAmount(shipmentItems, selectedShipment.shipment_id, e.target.value)) : '' })}
            >
              <option value="" disabled>Select resource...</option>
              {selectedShipment && manifestFor(shipmentItems, selectedShipment.shipment_id).map(i => (
                <option key={i.resource} value={i.resource}>{i.resource} ({i.amount.toLocaleString()})</option>
              ))}
            </select>
          </div>

          <div className="input-group">
            <label>Amount to Deposit</label>
            <input 
              type="number" 
              placeholder="Amount" 
              max={selectedShipment ? carriedAmount(shipmentItems, selectedShipment.shipment_id, completeForm.resource) : undefined}
              aria-label="Amount to Deposit"
              value={completeForm.amount}
              onChange={(e) => setCompleteForm({...completeForm, amount: e.target.value})} 
              required 
            />
          </div>

          <div className="input-group">
            <label>Dest. Nation (A-Z)</label>
            <input
              type="text"
              maxLength={1}
              aria-label="Dest. Nation (A-Z)"
              value={completeForm.destinationNation}
              onChange={(e) => setCompleteForm({
                ...completeForm,
                destinationNation: e.target.value.toUpperCase(),
                // The picked piece belongs to the previous nation — clear it so a
                // stale (type, id) pair can't be sent to a different nation.
                destinationType: '',
                destinationId: '',
              })}
              required
            />
          </div>

          {/* Own nation: pick the piece by name. Another nation: we hold none of their
              rows, so the type/id still have to be entered by hand. */}
          {isOwnDestination ? (
            <div className="input-group">
              <label htmlFor="complete-destination-piece">Destination Piece</label>
              <select
                id="complete-destination-piece"
                required
                className="modal-select"
                value={completeForm.destinationType ? encodePieceValue(completeForm.destinationType, completeForm.destinationId) : ''}
                onChange={(e) => {
                  const { pieceType, typeId } = decodePieceValue(e.target.value);
                  setCompleteForm({ ...completeForm, destinationType: pieceType, destinationId: typeId });
                }}
              >
                <option value="" disabled>
                  {ownPieces.length > 0 ? 'Select a destination…' : 'No destinations available'}
                </option>
                {renderPieceOptions()}
              </select>
            </div>
          ) : (
            <>
              <div className="input-group">
                <label>Destination Type</label>
                <input
                  type="text"
                  placeholder="Unit, City, Mine, etc."
                  aria-label="Destination Type"
                  value={completeForm.destinationType}
                  onChange={(e) => setCompleteForm({...completeForm, destinationType: e.target.value})}
                  required
                />
              </div>

              <div className="input-group">
                <label>Target type_id / Unit ID</label>
                <input
                  type="number"
                  aria-label="Target type_id / Unit ID"
                  value={completeForm.destinationId}
                  onChange={(e) => setCompleteForm({...completeForm, destinationId: e.target.value})}
                  required
                />
              </div>
            </>
          )}
        </div>

        {errorMessage && <p className="error-text">{errorMessage}</p>}

        <div className="modal-actions" style={{ marginTop: '15px' }}>
          <button type="button" onClick={closeModal} className="btn-secondary">Cancel</button>
          <button type="submit" className="btn-primary">Finalize Delivery</button>
        </div>
      </form>
    </div>
  </div>
)}

     {activeModal === 'payment' && (
        <div className="modal-overlay">
          <div className="modal-content">
            <h4>Send Payment</h4>
            <form onSubmit={handlePayNation}>
              <div className="input-group">
                <label>Nation (A-Z)</label>
                <input aria-label="Nation (A-Z)" type="text" maxLength={1} value={payNationInput} onChange={(e) => setPayNationInput(e.target.value.toUpperCase())} required />
              </div>
              <div className="input-group">
                <label>Amount</label>
                <input aria-label="Amount" type="number" value={payAmountInput} onChange={(e) => setPayAmountInput(e.target.value)} required />
              </div>
              {errorMessage && <p className="error-text">{errorMessage}</p>}
              <div className="modal-actions">
                <button type="button" onClick={closeModal} className="btn-secondary">Cancel</button>
                <button type="submit" className="btn-primary">Confirm</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {activeModal === 'shipment' && (
        <div className="modal-overlay">
          <div className="modal-content modal-large">
            <h4>Logistics Shipment</h4>
            <p className="sub-text">Originating from Nation: <strong>{profile?.nation_id || 'Loading...'}</strong></p>
            
            <form onSubmit={handleCreateShipment}>
              <div className="form-grid">
                <div className="input-group">
                  <label>Resource</label>
                  <select 
                    aria-label="Resource"
                    value={shipmentForm.resource}
                    onChange={(e) => setShipmentForm({...shipmentForm, resource: e.target.value})} 
                    required
                    className="modal-select"
                  >
                    <option value="" disabled>Select Resource</option>
                    {RESOURCE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>
                
                <div className="input-group">
                  <label>Amount</label>
                  <input aria-label="Amount" type="number" value={shipmentForm.amount} onChange={(e) => setShipmentForm({...shipmentForm, amount: e.target.value})} required />
                </div>
                
                {/* Origin is always one of our own pieces, so it is picked by name
                    rather than typed as a (type, type_id) pair. */}
                <div className="input-group" style={{ gridColumn: 'span 2' }}>
                  <label htmlFor="shipment-origin-piece">Origin</label>
                  <select
                    id="shipment-origin-piece"
                    required
                    className="modal-select"
                    value={shipmentForm.originType ? encodePieceValue(shipmentForm.originType, shipmentForm.originId) : ''}
                    onChange={(e) => {
                      const { pieceType, typeId } = decodePieceValue(e.target.value);
                      setShipmentForm({ ...shipmentForm, originType: pieceType, originId: typeId });
                    }}
                  >
                    <option value="" disabled>
                      {ownPieces.length > 0 ? 'Select an origin…' : 'No origins available'}
                    </option>
                    {renderPieceOptions()}
                  </select>
                </div>

                <hr style={{ gridColumn: 'span 2', width: '100%', margin: '10px 0', borderColor: '#444' }} />

                {/* UPDATED UNIT DROPDOWN */}
                <div className="input-group" style={{ gridColumn: 'span 2' }}>
                  <label>Select Shipping Unit</label>
                  <select 
                    required
                    className="modal-select"
                    aria-label="Select Shipping Unit"
                    value={shipmentForm.unitGlobalId}
                    onChange={(e) => {
                        const selectedUnit = availableUnits.find(u => u.id === parseInt(e.target.value));
                        if (selectedUnit) {
                            setShipmentForm({
                                ...shipmentForm,
                                unitGlobalId: e.target.value,
                                unitId: selectedUnit.type_id.toString(),
                                unitType: selectedUnit.unit_type
                            });
                        }
                    }}
                  >
                    <option value="" disabled>Select an available unit...</option>
                    {availableUnits.map((unit) => (
                      <option key={unit.id} value={unit.id}>
                        {unit.display_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="input-group" style={{ gridColumn: 'span 2' }}>
                  <label>Destination Label</label>
                  <input aria-label="Destination Label" type="text" placeholder="Friendly name for logs" value={shipmentForm.destination} onChange={(e) => setShipmentForm({...shipmentForm, destination: e.target.value})} required />
                </div>
              </div>

              <div className="input-group" style={{ marginTop: '10px' }}>
                <label>Notes</label>
                <textarea aria-label="Notes" rows={2} value={shipmentForm.notes} onChange={(e) => setShipmentForm({...shipmentForm, notes: e.target.value})} />
              </div>

              {errorMessage && <p className="error-text">{errorMessage}</p>}

              <div className="modal-actions" style={{ marginTop: '15px' }}>
                <button type="button" onClick={closeModal} className="btn-secondary">Cancel</button>
                <button type="submit" className="btn-primary">Create Shipment</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}