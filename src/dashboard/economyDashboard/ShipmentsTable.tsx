import React, { useState, useEffect, useMemo } from 'react';
import { Shipment, Unit, UnitType } from '../../types';
import { useGameData } from '../../GameContext';
import '../../styles/economyStyles.css'; 
import { supabase } from '../../supabaseClient';
import { manifestFor, manifestLabel, carriedAmount } from './shipmentManifest';
import { RESOURCE_OPTIONS } from './ManagementActions';
import { classifyRpcMessage } from '../../lib/rpcStatus';
import { ShipmentHistory } from './ShipmentHistory';
import { shippingUnits } from './shippingUnits';
import { carrierName, facilityNameWithType, unitName, unitNameWithType, unitTypeLabel } from '../../lib/pieceNames';
import { RenamePieceDialog } from '../RenamePieceDialog';
import { SendEnergyDialog } from './SendEnergyDialog';

/**
 * Cargo is moved from the 3D board now — that is where you can see what sits next to what, and a
 * contract delivery can only offer to settle a debt there. So the three cargo buttons in this
 * header are HIDDEN (founder, 2026-12-12) while everything worth LOOKING at stays: the active
 * shipments, the shipping fleet, and the record of completed deliveries.
 *
 * Nothing was deleted. Flip this to `true` and the three buttons and their modals come straight
 * back, untouched. Tracked in DEFERRED_TODO.md.
 *
 * "Send Payment" (`pay_nation`) is deliberately NOT hidden: paying another nation is not a board
 * action, and this is the only place in the app that offers it. "Send Energy" (`send_energy`,
 * founder 2026-12-26) sits beside it for the same reason: energy moves instantly, not by shipment.
 */
const SHOW_CARGO_ACTIONS = false;

/**
 * `showCargoActions` exists so the hidden flow stays TESTED rather than just undeleted: the suite
 * renders this with the prop on and keeps exercising Load Cargo, Transfer and Deliver, so the code
 * behind the flag cannot quietly rot while it is switched off. Production uses the default.
 */
export function ShipmentsTable({ showCargoActions = SHOW_CARGO_ACTIONS }: { showCargoActions?: boolean } = {}) {
  const { shipments, shipmentItems, units, facilityTypes, unitTypes, profile, settlements, facilities } = useGameData();
  
  const [activeModal, setActiveModal] = useState<null | 'delivery' | 'payment' | 'transfer' | 'load' | 'energy'>(null);
  const [transferForm, setTransferForm] = useState({ shipmentId: '', resource: '', amount: '', unitGlobalId: '' });
  const transferSourceShipment = shipments?.find(s => s.shipment_id === parseInt(transferForm.shipmentId));
  const [payNationInput, setPayNationInput] = useState('');
  const [payAmountInput, setPayAmountInput] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  // "Load cargo": adds another resource to a shipment already in flight. This is what makes
  // a settlement's several resources, or a pickup made partway along a route, one shipment
  // instead of several.
  const [loadForm, setLoadForm] = useState({ shipmentId: '', resource: '', amount: '', origin: '' });
  const [loadStatus, setLoadStatus] = useState('');
  const [completeForm, setCompleteForm] = useState({ shipmentId: '', resource: '', amount: '', destinationId: '', destinationType: '', destinationNation: ''});
  const selectedShipment = shipments?.find(s => s.shipment_id === parseInt(completeForm.shipmentId));

  const [settlementTypes, setSettlementTypes] = useState<any[]>([]);
  useEffect(() => {
    if (activeModal !== 'delivery') return;
  supabase.from('settlement_types').select('*').then(({ data }) => setSettlementTypes(data ?? []));
  }, [activeModal]);

  // Carriers a transfer can hand cargo to: every shipping unit except the one the cargo is
  // already on. Derived, not copied into state by an effect.
  const availableUnits = useMemo(
    () => shippingUnits(units, unitTypes, transferSourceShipment?.unit_id),
    [units, unitTypes, transferSourceShipment?.unit_id],
  );

  const availableForNation = (t: any) => !t.proprietary_nation || t.proprietary_nation === completeForm.destinationNation;

  const closeModal = () => {
  setActiveModal(null);
  setErrorMessage('');
  setCompleteForm({ shipmentId: '', resource: '', amount: '', destinationId: '', destinationType: '', destinationNation: '' });
  setPayNationInput('');
  setPayAmountInput('');
  setTransferForm({ shipmentId: '', resource: '', amount: '', unitGlobalId: '' });
  setLoadForm({ shipmentId: '', resource: '', amount: '', origin: '' });
  setLoadStatus('');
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
  setErrorMessage('');
  const { error } = await supabase.rpc('pay_nation', {
    receiving_nation: payNationInput,
    amount: parseInt(payAmountInput)
  });

  if (error) setErrorMessage(error.message);
  else closeModal();
};

const handleTransfer = async (e: React.FormEvent) => {
  e.preventDefault();
  setErrorMessage('');
  if (!profile?.nation_id) {
    setErrorMessage('Error: Nation ID not found.');
    return;
  }
  const targetUnit = availableUnits.find(u => u.id === parseInt(transferForm.unitGlobalId));
  if (!targetUnit) {
    setErrorMessage('Select a destination unit.');
    return;
  }
  const { error } = await supabase.rpc('complete_shipment', {
    p_shipment_id: parseInt(transferForm.shipmentId),
    p_resource: transferForm.resource,
    p_amount: parseInt(transferForm.amount),
    p_destination_id: targetUnit.type_id,      // target unit's type_id
    p_destination_type: targetUnit.unit_type,
    p_destination_nation: profile.nation_id,   // same nation => internal transfer
  });
  if (error) setErrorMessage(error.message);
  else closeModal();
};

  /**
   * Origins a player can load FROM: their own settlements and facilities. Encoded as
   * "type\u0000type_id" because add_shipment_resource needs the pair, and a <select> value
   * is a single string. NUL cannot occur in a type name, so it is a safe separator.
   */
  const loadOrigins = [
    ...(settlements ?? []).map((x: any) => ({ value: `${x.settlement_type}\u0000${x.type_id}`, label: `${x.name || x.settlement_type} #${x.type_id}` })),
    ...(facilities ?? []).map((x: any) => ({ value: `${x.facility_type}\u0000${x.type_id}`, label: facilityNameWithType(x) })),
  ];

  const handleLoadCargo = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setLoadStatus('');
    const [originType, originId] = loadForm.origin.split('\u0000');
    if (!originType) {
      setErrorMessage('Select where the cargo is being loaded from.');
      return;
    }
    const { data, error } = await supabase.rpc('add_shipment_resource', {
      p_shipment_id: parseInt(loadForm.shipmentId),
      p_resource: loadForm.resource,
      p_amount: parseInt(loadForm.amount),
      p_origin_id: parseInt(originId),
      p_origin_type: originType,
    });
    // add_shipment_resource REPORTS refusals as a status string rather than raising, so a
    // null `error` does not mean it worked.
    if (error) { setErrorMessage(error.message); return; }
    if (classifyRpcMessage(data) === 'error') { setErrorMessage(String(data)); return; }
    setLoadStatus(String(data));
    setLoadForm({ ...loadForm, resource: '', amount: '' });
  };

  return (
    <section className="summary-container" style={{height: '87vh'}}>
        <header
        className="consumption-header" style={{ display: 'flex', alignItems: 'center', gap: '30px', flexWrap: 'wrap' }}>
        <h3 className="settlement-title" style={{ margin: 0 }}>Active Shipments</h3>
        <span className="sub-text">{shipments.length} Total</span>
        {showCargoActions && (
          <>
            <button className="btn-primary" onClick={() => setActiveModal('transfer')}>
              Transfer Units
            </button>
            <button className="btn-primary" onClick={() => setActiveModal('delivery')}>
              Deliver Internationally
            </button>

            <button className="btn-primary" onClick={() => setActiveModal('load')}>
              Load Cargo
            </button>
          </>
        )}

        <button className="btn-primary" onClick={() => setActiveModal('payment')}>
          Send Payment
        </button>
        <button className="btn-primary" onClick={() => setActiveModal('energy')}>
          Send Energy
        </button>
      </header>

      <div className="facility-grid" style={{ marginTop: '1rem' }}>
        {shipments.map((s) => (
          <ShipmentCard key={s.shipment_id} shipment={s} />
        ))}
      </div>

      <ShippingFleet />

      {/* The record of what has actually been delivered. Mounting this fetches the game feed (see
          the note in ShipmentHistory), which is why it lives here rather than on every panel. */}
      <ShipmentHistory />

      {activeModal === 'load' && (
        <div className="modal-overlay">
          <div className="modal-content modal-large">
            <h4>Load Cargo onto a Shipment</h4>
            <p className="sub-text">
              Add another resource to a shipment already in flight — several resources from
              one settlement, or a pickup made partway along the route. It stays ONE shipment.
            </p>

            {errorMessage && <p role="alert" style={{ color: '#ff8a80' }}>{errorMessage}</p>}
            {loadStatus && <p role="status" style={{ color: '#00ff88' }}>{loadStatus}</p>}

            <form onSubmit={handleLoadCargo}>
              <div className="form-grid">
                <div className="input-group" style={{ gridColumn: 'span 2' }}>
                  <label htmlFor="load-shipment">Shipment</label>
                  <select
                    id="load-shipment" className="modal-select" required
                    value={loadForm.shipmentId}
                    onChange={(e) => setLoadForm({ ...loadForm, shipmentId: e.target.value })}
                  >
                    <option value="" disabled>Select a shipment...</option>
                    {shipments?.map((s) => (
                      <option key={s.shipment_id} value={s.shipment_id}>
                        ID: {s.shipment_id} — carrying {manifestLabel(shipmentItems, s.shipment_id)} → {s.destination}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="input-group" style={{ gridColumn: 'span 2' }}>
                  <label htmlFor="load-origin">Load From</label>
                  <select
                    id="load-origin" className="modal-select" required
                    value={loadForm.origin}
                    onChange={(e) => setLoadForm({ ...loadForm, origin: e.target.value })}
                  >
                    <option value="" disabled>Select a settlement or facility...</option>
                    {loadOrigins.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>

                <div className="input-group">
                  <label htmlFor="load-resource">Resource</label>
                  <select
                    id="load-resource" className="modal-select" required
                    value={loadForm.resource}
                    onChange={(e) => setLoadForm({ ...loadForm, resource: e.target.value })}
                  >
                    <option value="" disabled>Select resource...</option>
                    {RESOURCE_OPTIONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                  </select>
                </div>

                <div className="input-group">
                  <label htmlFor="load-amount">Amount</label>
                  <input
                    id="load-amount" type="number" min={1} required
                    value={loadForm.amount}
                    onChange={(e) => setLoadForm({ ...loadForm, amount: e.target.value })}
                  />
                </div>
              </div>

              <div className="modal-actions">
                <button type="button" className="btn-secondary" onClick={closeModal}>Close</button>
                <button type="submit" className="btn-primary">Load onto Shipment</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {activeModal === 'transfer' && (
        <div className="modal-overlay">
          <div className="modal-content modal-large">
            <h4>Transfer to Unit</h4>
            <p className="sub-text">Move cargo from an active shipment onto another of your units.</p>

            <form onSubmit={handleTransfer}>
              <div className="form-grid">

                {/* SHIPMENT SELECTION */}
                <div className="input-group" style={{ gridColumn: 'span 2' }}>
                  <label>Select Incoming Shipment</label>
                  <select
                    required
                    className="modal-select"
                    aria-label="Select Incoming Shipment" value={transferForm.shipmentId}
                    onChange={(e) => {
                      // Picking a shipment clears any previous resource/amount rather than
                      // carrying a stale pair over from a different manifest.
                      setTransferForm({
                        shipmentId: e.target.value,
                        resource: '',
                        amount: '',
                        unitGlobalId: '',
                      });
                    }}
                  >
                    <option value="" disabled>Select a shipment to transfer...</option>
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

                {/* SOURCE INFO */}
                {transferSourceShipment && (
                  <div className="info-box" style={{ gridColumn: 'span 2', background: '#222', padding: '10px', borderRadius: '4px', border: '1px solid #444', marginBottom: '10px' }}>
                    <p style={{ margin: 0, fontSize: '0.85rem', color: '#aaa' }}>
                      <strong>Cargo:</strong> {manifestLabel(shipmentItems, transferSourceShipment.shipment_id)} <br />
                      <strong>Currently on:</strong> {carrierName(transferSourceShipment.unit_type, units?.find(u => u.global_id === transferSourceShipment.unit_id), 'Unknown ID')}
                    </p>
                  </div>
                )}

                {/* AMOUNT */}
                {/* Which resource off the manifest is moving. */}
                <div className="input-group">
                  <label htmlFor="transfer-resource">Resource to Transfer</label>
                  <select
                    id="transfer-resource"
                    className="modal-select"
                    required
                    value={transferForm.resource}
                    disabled={!transferSourceShipment}
                    onChange={(e) => setTransferForm({ ...transferForm, resource: e.target.value, amount: transferSourceShipment ? String(carriedAmount(shipmentItems, transferSourceShipment.shipment_id, e.target.value)) : '' })}
                  >
                    <option value="" disabled>Select resource...</option>
                    {transferSourceShipment && manifestFor(shipmentItems, transferSourceShipment.shipment_id).map(i => (
                      <option key={i.resource} value={i.resource}>{i.resource} ({i.amount.toLocaleString()})</option>
                    ))}
                  </select>
                </div>

                <div className="input-group">
                  <label>Amount to Transfer</label>
                  <input
                    type="number"
                    placeholder="Amount"
                    max={transferSourceShipment ? carriedAmount(shipmentItems, transferSourceShipment.shipment_id, transferForm.resource) : undefined}
                    aria-label="Amount to Transfer" value={transferForm.amount}
                    onChange={(e) => setTransferForm({ ...transferForm, amount: e.target.value })}
                    required
                  />
                </div>

                {/* DESTINATION UNIT */}
                <div className="input-group">
                  <label>Transfer To Unit</label>
                  <select
                    required
                    className="modal-select"
                    aria-label="Transfer To Unit" value={transferForm.unitGlobalId}
                    onChange={(e) => setTransferForm({ ...transferForm, unitGlobalId: e.target.value })}
                  >
                    <option value="" disabled>Select destination unit...</option>
                    {availableUnits.map((u) => (
                      <option key={u.id} value={u.id}>{u.display_name}</option>
                    ))}
                  </select>
                </div>
              </div>

              {errorMessage && <p className="error-text">{errorMessage}</p>}

              <div className="modal-actions" style={{ marginTop: '15px' }}>
                <button type="button" onClick={closeModal} className="btn-secondary">Cancel</button>
                <button type="submit" className="btn-primary" disabled={!transferSourceShipment || !transferForm.unitGlobalId}>
                  Finalize Transfer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {activeModal === 'delivery' && (
  <div className="modal-overlay">
    <div className="modal-content modal-large">
      <h4>Deliver International Shipment</h4>
      <p className="sub-text">Deposit resources from an active shipment into a target destination.</p>
      
      <form onSubmit={handleCompleteShipment}>
        <div className="form-grid">
          
          {/* SHIPMENT SELECTION DROPDOWN */}
          <div className="input-group" style={{ gridColumn: 'span 2' }}>
            <label>Select Active Shipment</label>
            <select 
              required
              className="modal-select"
              aria-label="Select Active Shipment" value={completeForm.shipmentId}
              onChange={(e) => {
                const ship = shipments?.find(s => s.shipment_id === parseInt(e.target.value));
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
                <strong>Currently on:</strong> {carrierName(selectedShipment.unit_type, units?.find(u => u.global_id === selectedShipment.unit_id), "Unknown ID")}<br />
                <strong>Destination:</strong> {selectedShipment.destination}
              </p>
            </div>
          )}

          {/* Which resource off the manifest is being delivered. */}
          <div className="input-group">
            <label htmlFor="shipments-deliver-resource">Resource to Deposit</label>
            <select
              id="shipments-deliver-resource"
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
              aria-label="Amount to Deposit" value={completeForm.amount}
              onChange={(e) => setCompleteForm({...completeForm, amount: e.target.value})} 
              required 
            />
          </div>

          <div className="input-group">
            <label>Dest. Nation (A-Z)</label>
            <input 
              type="text" 
              maxLength={1} 
              aria-label="Dest. Nation (A-Z)" value={completeForm.destinationNation}
              onChange={(e) => setCompleteForm({...completeForm, destinationNation: e.target.value.toUpperCase(), destinationType: ''})}
              required 
            />
          </div>

          {/* BACK TO TEXT INPUT */}
          <div className="input-group">
            <label>Destination Piece Type</label>
            <select
              className="modal-select"
              required
              disabled={!completeForm.destinationNation}
              aria-label="Destination Piece Type" value={completeForm.destinationType}
              onChange={(e) => setCompleteForm({ ...completeForm, destinationType: e.target.value })}
            >
              <option value="" disabled>
                {completeForm.destinationNation ? 'Select a type…' : 'Choose destination nation first'}
              </option>
              <optgroup label="Units">
                {unitTypes
                  .filter((u) => availableForNation(u) && u.is_shipment_enabled === true)
                  .map((u) => (
                  <option key={`u-${u.unit_type}`} value={u.unit_type}>{u.unit_type}</option>
                ))}
              </optgroup>
              <optgroup label="Facilities">
                {facilityTypes.filter(availableForNation).map((f) => (
                  <option key={`f-${f.facility_type}`} value={f.facility_type}>{f.facility_type}</option>
                ))}
              </optgroup>
              <optgroup label="Settlements">
                {settlementTypes.filter(availableForNation).map((s) => (
                  <option key={`s-${s.settlement_type}`} value={s.settlement_type}>{s.settlement_type}</option>
                ))}
              </optgroup>
            </select>
          </div>

          <div className="input-group">
            <label>Destination Piece Number (their type_id)</label>
            <input 
              type="number" 
              aria-label="Destination Piece Number (their type_id)" value={completeForm.destinationId}
              onChange={(e) => setCompleteForm({...completeForm, destinationId: e.target.value})} 
              required 
            />
          </div>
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

{activeModal === 'energy' && <SendEnergyDialog onClose={closeModal} />}

{activeModal === 'payment' && (
  <div className="modal-overlay">
    <div className="modal-content">
      <h4>Send Payment</h4>
      <form onSubmit={handlePayNation}>
        <div className="input-group">
          <label>Nation (A-Z)</label>
          <input
            type="text"
            maxLength={1}
            aria-label="Nation (A-Z)" value={payNationInput}
            onChange={(e) => setPayNationInput(e.target.value.toUpperCase())}
            required
          />
        </div>

        <div className="input-group">
          <label>Amount</label>
          <input
            type="number"
            aria-label="Amount" value={payAmountInput}
            onChange={(e) => setPayAmountInput(e.target.value)}
            required
          />
        </div>

        {errorMessage && <p className="error-text">{errorMessage}</p>}

        <div className="modal-actions">
          <button type="button" onClick={closeModal} className="btn-secondary">
            Cancel
          </button>
          <button type="submit" className="btn-primary">
            Confirm
          </button>
        </div>
      </form>
    </div>
  </div>
)}
      

    </section>
  );
}

/**
 * Split a nation's units into the ones that move cargo and the ones that do not,
 * and mark each shipping unit busy or idle.
 *
 * Pure and exported so the classification is unit-testable without rendering: this is the
 * rule that decides what appears in the shipping fleet at all, and getting it wrong would
 * either hide a player's trucks or clutter the panel with tanks.
 *
 * A unit is a SHIPPING unit when its type carries `is_shipment_enabled` — the same flag
 * ManagementActions already uses to decide what may carry a shipment, so the two lists
 * cannot disagree about what a shipping unit is.
 */
export function classifyShippingUnits(
  units: readonly Unit[],
  unitTypes: readonly UnitType[],
  shipments: readonly Shipment[],
): { busy: { unit: Unit; shipment: Shipment }[]; idle: Unit[] } {
  const shipmentByUnit = new Map<number, Shipment>();
  for (const s of shipments) {
    // shipments.unit_id is the carrying unit's global_id.
    if (s.unit_id != null) shipmentByUnit.set(s.unit_id, s);
  }

  const busy: { unit: Unit; shipment: Shipment }[] = [];
  const idle: Unit[] = [];

  for (const u of units) {
    const type = unitTypes.find((t) => t.unit_type === u.unit_type);
    if (!type?.is_shipment_enabled) continue;
    const carrying = shipmentByUnit.get(u.global_id);
    if (carrying) busy.push({ unit: u, shipment: carrying });
    else idle.push(u);
  }

  return { busy, idle };
}

/**
 * The nation's transport fleet, shown beneath its shipments.
 *
 * Playtest note: "Move shipping units out of the active combat units." Trucks and barges
 * were listed among fighting units, which made the combat table noisy and hid the fleet
 * from the place a player actually thinks about logistics. They live here now, next to the
 * cargo they carry.
 */
function ShippingFleet() {
  const { units = [], unitTypes = [], shipments = [], refresh } = useGameData();
  const { busy, idle } = classifyShippingUnits(units, unitTypes, shipments);
  // Playtest note (2026-12-14): "add this [renaming] to the shipping fleet section too so trucks
  // can have a name".
  const [renaming, setRenaming] = useState<Unit | null>(null);

  if (busy.length === 0 && idle.length === 0) return null;

  // A named truck still says what it is: "Old Reliable (Barge #2)".
  const label = (u: Unit) => unitNameWithType(u);
  const renameButton = (u: Unit) => (
    <button
      type="button"
      className="fleet-rename"
      aria-label={`Rename ${unitName(u)}`}
      onClick={() => setRenaming(u)}
    >
      Rename
    </button>
  );

  return (
    <section aria-labelledby="shipping-fleet-heading" style={{ marginTop: '1.5rem' }}>
      <header className="consumption-header" style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
        <h3 id="shipping-fleet-heading" className="settlement-title" style={{ margin: 0 }}>
          Shipping Fleet
        </h3>
        <span className="sub-text">
          {busy.length} carrying · {idle.length} idle
        </span>
      </header>

      <ul style={{ listStyle: 'none', padding: 0, margin: '0.75rem 0 0', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
        {busy.map(({ unit, shipment }) => (
          <li
            key={unit.global_id}
            className="storage-pill"
            style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 10px' }}
          >
            <strong style={{ fontSize: '0.8rem' }}>{label(unit)}</strong>
            <span className="sub-text" style={{ fontSize: '0.7rem' }}>
              carrying #{shipment.shipment_id} → {shipment.destination}
            </span>
            {renameButton(unit)}
          </li>
        ))}
        {idle.map((unit) => (
          <li
            key={unit.global_id}
            className="storage-pill"
            style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 10px', opacity: 0.75 }}
          >
            <strong style={{ fontSize: '0.8rem' }}>{label(unit)}</strong>
            {/* Text, not colour alone — the idle/busy distinction must survive greyscale. */}
            <span className="sub-text" style={{ fontSize: '0.7rem' }}>idle</span>
            {renameButton(unit)}
          </li>
        ))}
      </ul>

      {renaming && (
        <RenamePieceDialog
          kind="unit"
          id={renaming.global_id}
          customName={renaming.custom_name}
          typeLabel={unitTypeLabel(renaming)}
          onClose={() => setRenaming(null)}
          onSaved={refresh}
        />
      )}
    </section>
  );
}

function ShipmentCard({ shipment: s }: { shipment: Shipment }) {
  const { units, shipmentItems } = useGameData();
  const [isHovered, setIsHovered] = useState(false);

  // Cross-reference: Find the unit where global_id matches the shipment's unit_id
  const matchingUnit = units?.find(u => u.global_id === s.unit_id);


  return (
    <article 
      className="settlement-card shipment-card-root"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      style={{ position: 'relative', minHeight: '64px', padding: '6px 8px' }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
        <div className="facility-card-header" style={{ border: 'none', marginBottom: 0 }}>
          <strong className="settlement-title" style={{ fontSize: '12px', margin: 0 }}>
            {/* The whole manifest, not one resource — this card is how a player sees at a
                glance that a truck is carrying several things on one journey. */}
            {manifestLabel(shipmentItems, s.shipment_id)}
          </strong>
          <span className="settlement-id" style={{ fontFamily: 'monospace' }}>#{s.shipment_id}</span>
        </div>

        <div className="sub-text" style={{ display: 'flex', gap: '4px', alignItems: 'center', color: '#ccc' }}>
          <span className="shipment-truncate" title={s.origin_nation}>{s.origin_nation}</span>
          <span style={{ opacity: 0.3 }}>&rarr;</span>
          <span className="shipment-truncate" title={s.destination}>{s.destination}</span>
        </div>

        {/* The carrier, by the player's name for it when it has one. */}
        <div className="sub-text" style={{ marginTop: '2px' }}>
          {/* Not loaded: the shipment row only knows the carrier's global id, so show that. */}
          {matchingUnit ? unitNameWithType(matchingUnit) : `${s.unit_type} ${s.unit_id}`}
        </div>
      </div>

      {s.notes && isHovered && (
        <div className="shipment-notes-overlay">
          <small style={{ fontWeight: 'bold', display: 'block', marginBottom: '2px' }}>Notes:</small>
          {s.notes}
        </div>
      )}
    </article>
  );
}