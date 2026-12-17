import { useMemo, useState } from 'react';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import type { Unit, Facility } from '../../types';
import '../../styles/economyStyles.css';
import { unitName } from '../../lib/pieceNames';
import { reassignChoices, type FacilityChoice } from '../../lib/workerAssignment';

export function WorkersTable() {
  const { units, facilities, facilityTypes } = useGameData();

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [activeUnit, setActiveUnit] = useState<Unit | null>(null);
  const [newFacilityType, setNewFacilityType] = useState('');
  const [newFacilityId, setNewFacilityId] = useState<number | ''>('');
  const [modalError, setModalError] = useState<string | null>(null);

  // What the two dropdowns offer: the worker's own facilities that take workers, by type
  // (founder, 2026-12-17 — they were text boxes the player had to fill in by hand).
  const choices = useMemo(
    () => (activeUnit ? reassignChoices(facilities ?? [], facilityTypes ?? [], activeUnit) : new Map<string, FacilityChoice[]>()),
    [activeUnit, facilities, facilityTypes],
  );
  const typeOptions = [...choices.keys()];
  const facilityOptions = newFacilityType ? (choices.get(newFacilityType) ?? []) : [];

  const chooseType = (type: string) => {
    setNewFacilityType(type);
    const only = choices.get(type);
    // One facility of that type: pick it, so the player is not asked a question with one answer.
    setNewFacilityId(only && only.length === 1 ? only[0].typeId : '');
  };

  /**
   * Look up facility name from Facilities table
   */
  const getFacilityDisplay = (workedFacilityId: number) => {
    if (!workedFacilityId) return "Unassigned";
    
    const facility = facilities.find((f: Facility) => f.global_id === workedFacilityId);
    
    if (!facility) return `Facility #${workedFacilityId}`;
    
    return `${facility.facility_type} #${facility.type_id}`;
  };

  const handleReassign = async () => {
    if (!activeUnit || newFacilityId === '') return;
    setModalError(null);

    const { error } = await supabase.rpc('reassign_workers', {
      p_worker_id: activeUnit.type_id,
      p_nation_id: activeUnit.nation_id, 
      p_new_facility_type: newFacilityType,
      p_new_facility_id: Number(newFacilityId),
      // `type_id` is only unique per (nation, unit_type), so the type has to travel with it.
      p_unit_type: activeUnit.unit_type
    });

    if (error) {
      setModalError(`Reassignment failed: ${error.message}`);
    } else {
      closeModal();
    }
  };

  const openModal = (unit: Unit) => {
    setActiveUnit(unit);
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setActiveUnit(null);
    setNewFacilityType('');
    setNewFacilityId('');
    setModalError(null);
  };

  return (
    <div className="summary-container" style={{ padding: '1rem' }}>
      <h2 className="consumption-header">Worker Management</h2>

      <div className="scroll-area">
        <div className="facility-grid">
          {units
            .filter((unit: Unit) => unit.unit_type === "Worker")
            .map((unit: Unit) => (
              <div key={`${unit.nation_id}-${unit.type_id}`} className="facility-card-wrapper">
                <div className="facility-card">
                  <div className="facility-card-header">
                    <span style={{ color: '#bb86fc', fontWeight: 'bold' }}>
                      {unit.unit_type}
                    </span>
                    <span className="settlement-id">ID: {unit.type_id}</span>
                  </div>

                  <div className="card-body" style={{ padding: '1rem 0' }}>
                    <div className="production-info">
                      <span className="sub-text">working facility</span>
                      <div style={{ color: '#58b7e6', fontWeight: 'bold', fontSize: '0.9rem' }}>
                        {getFacilityDisplay(unit.worked_facility)}
                      </div>
                    </div>
                  </div>

                  <div className="card-overlay">
                    <button 
                      onClick={() => openModal(unit)}
                      className="btn-enable"
                      style={{ backgroundColor: '#bb86fc' }}
                    >
                      Reassign
                    </button>
                  </div>
                </div>
              </div>
            ))}
        </div>
      </div>

      {/* Reassignment Dialogue */}
      {isModalOpen && (
        <div className="modal-overlay" onClick={closeModal}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h4>Reassign {activeUnit ? unitName(activeUnit) : ''}</h4>
            
            {/* Dialogue Error Display */}
            {modalError && (
              <div className="error-text" style={{ marginBottom: '1rem', borderLeft: '2px solid #ff4444', paddingLeft: '8px' }}>
                {modalError}
              </div>
            )}

            {typeOptions.length === 0 ? (
              <p className="sub-text">None of your other facilities takes workers.</p>
            ) : (
              <>
                <div className="input-group">
                  <label htmlFor="reassign-type">Facility type</label>
                  <select id="reassign-type" className="modal-select" value={newFacilityType} onChange={(e) => chooseType(e.target.value)}>
                    <option value="">Choose a type…</option>
                    {typeOptions.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="input-group">
                  <label htmlFor="reassign-facility">Facility</label>
                  <select
                    id="reassign-facility"
                    className="modal-select"
                    value={newFacilityId === '' ? '' : String(newFacilityId)}
                    disabled={!newFacilityType}
                    onChange={(e) => setNewFacilityId(e.target.value === '' ? '' : Number(e.target.value))}
                  >
                    <option value="">{newFacilityType ? 'Choose a facility…' : 'Choose a type first'}</option>
                    {facilityOptions.map((f) => (
                      <option key={f.typeId} value={f.typeId}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            <div className="modal-actions">
              <button className="btn-secondary" onClick={closeModal}>Cancel</button>
              <button className="btn-primary" onClick={handleReassign} disabled={newFacilityId === ''}>
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}