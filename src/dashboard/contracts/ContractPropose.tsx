import React, { useState, useEffect, useCallback } from 'react';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import '../../styles/economyStyles.css';
import {
  buildClauses, validateForm, defaultForm,
  type ProposeForm, type Template, type PaySchedule, type LoanPay, type WorkerMode,
} from '../../lib/contractClauses';

/**
 * ContractPropose — the proposal form. Three templates (Give / Loan / Trade-link) map to one contract via
 * the pure buildClauses() helper, then contract_propose(). The counterparty is notified (no inbox — the
 * existing notification system carries the proposal). Reads my own pieces from useGameData; fetches the
 * nation list for the counterparty picker.
 */
const RESOURCES = [
  'Energy', 'Gas', 'Coal', 'Fuel', 'Water', 'Food', 'Oxygen', 'Steel', 'Aluminum', 'Copper',
  'Platinum', 'Titanium', 'Gold', 'Diamond', 'Uranium', 'Oil', 'Methane',
  'Copper Ore', 'Gold Ore', 'Iron Ore', 'Aluminum Ore', 'Titanium Ore', 'Platinum Ore', 'Uranium Ore',
];

export default function ContractPropose() {
  const { nationId, facilities, units } = useGameData();
  const [nations, setNations] = useState<string[]>([]);
  const [form, setForm] = useState<ProposeForm>(defaultForm());
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (patch: Partial<ProposeForm>) => setForm((f) => ({ ...f, ...patch }));

  const loadNations = useCallback(async () => {
    const { data } = await supabase.from('nation').select('id');
    setNations((data ?? []).map((r: { id: string }) => r.id).filter((id) => id !== nationId));
  }, [nationId]);

  useEffect(() => { loadNations(); }, [loadNations]);

  const myFacilities = facilities ?? [];
  const myUnits = units ?? [];
  const validationError = validateForm(form);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResult(null);
    setError(null);
    const v = validateForm(form);
    if (v) { setError(v); return; }
    setBusy(true);
    const clauses = buildClauses(form, nationId ?? '');
    const title = form.title.trim() || `${form.template.replace('_', ' ')} to ${form.counter}`;
    const { data, error: err } = await supabase.rpc('contract_propose', {
      p_counter_nation: form.counter, p_title: title, p_clauses: clauses,
    });
    setBusy(false);
    if (err) { setError(err.message); return; }
    setResult(`Proposal #${data} sent to ${form.counter}.`);
    setForm((f) => ({ ...defaultForm(), template: f.template }));
  };

  const showFlatPayment = (form.template === 'give' || form.template === 'trade_link')
    ? form.hasPayment
    : form.loanPay === 'flat_rent';

  return (
    <section aria-labelledby="propose-heading" style={{ padding: '1rem', maxWidth: 760 }}>
      <h2 id="propose-heading" style={{ marginTop: 0 }}>Propose a contract</h2>

      <form onSubmit={submit}>
        <div style={{ display: 'grid', gap: '0.75rem' }}>
          <div>
            <label htmlFor="tpl">Type</label>
            <select id="tpl" value={form.template} onChange={(e) => set({ template: e.target.value as Template })}>
              <option value="give">Give a facility/unit</option>
              <option value="loan">Loan a facility</option>
              <option value="trade_link">Trade link</option>
            </select>
          </div>

          <div>
            <label htmlFor="counter">Counterparty</label>
            <select id="counter" value={form.counter} onChange={(e) => set({ counter: e.target.value })}>
              <option value="">Select a nation…</option>
              {nations.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>

          <div>
            <label htmlFor="title">Title (optional)</label>
            <input id="title" type="text" value={form.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Copper mine loan" />
          </div>

          {/* GIVE: pick a piece */}
          {form.template === 'give' && (
            <>
              <div>
                <label htmlFor="givekind">Piece type</label>
                <select id="givekind" value={form.subjectKind} onChange={(e) => set({ subjectKind: e.target.value as 'facility' | 'unit', subjectId: null })}>
                  <option value="facility">Facility</option>
                  <option value="unit">Unit</option>
                </select>
              </div>
              <div>
                <label htmlFor="givepiece">Piece to give</label>
                <select id="givepiece" value={form.subjectId ?? ''} onChange={(e) => set({ subjectId: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">Select…</option>
                  {(form.subjectKind === 'facility' ? myFacilities : myUnits).map((p: Record<string, unknown>) => (
                    <option key={String(p.global_id)} value={String(p.global_id)}>
                      {String(form.subjectKind === 'facility' ? p.facility_type : p.unit_type)} #{String(p.type_id)}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {/* LOAN: facility + duration + workers + payment mode */}
          {form.template === 'loan' && (
            <>
              <div>
                <label htmlFor="loanfac">Facility to loan</label>
                <select id="loanfac" value={form.subjectId ?? ''} onChange={(e) => set({ subjectId: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">Select…</option>
                  {myFacilities.map((p: Record<string, unknown>) => (
                    <option key={String(p.global_id)} value={String(p.global_id)}>{String(p.facility_type)} #{String(p.type_id)}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="dur">Duration (intervals)</label>
                <input id="dur" type="number" min={1} value={form.durationIntervals ?? ''} onChange={(e) => set({ durationIntervals: e.target.value ? Number(e.target.value) : null })} />
              </div>
              <div>
                <label htmlFor="workers">Workers</label>
                <select id="workers" value={form.workerMode} onChange={(e) => set({ workerMode: e.target.value as WorkerMode })}>
                  <option value="owner_stays">My workers stay & operate it</option>
                  <option value="borrower_staffs">Borrower staffs it (I reclaim my workers)</option>
                </select>
              </div>
              <div>
                <label htmlFor="loanpay">Payment</label>
                <select id="loanpay" value={form.loanPay} onChange={(e) => set({ loanPay: e.target.value as LoanPay })}>
                  <option value="flat_rent">Flat rent</option>
                  <option value="output_split">Cut of output</option>
                  <option value="none">No payment</option>
                </select>
              </div>

              {form.loanPay === 'output_split' && (
                <>
                  <div>
                    <label htmlFor="pct">Owner's cut (%)</label>
                    <input id="pct" type="number" min={1} max={100} value={form.splitPercent ?? ''} onChange={(e) => set({ splitPercent: e.target.value ? Number(e.target.value) : null })} />
                  </div>
                  <div>
                    <label htmlFor="auto"><input id="auto" type="checkbox" checked={form.splitAuto} onChange={(e) => set({ splitAuto: e.target.checked })} /> Auto-pay the cut each interval</label>
                  </div>
                  {form.splitAuto && (
                    <div>
                      <label htmlFor="tofac">Receive the cut into</label>
                      <select id="tofac" value={form.splitToFacility ?? ''} onChange={(e) => set({ splitToFacility: e.target.value ? Number(e.target.value) : null })}>
                        <option value="">Select a facility…</option>
                        {myFacilities.map((p: Record<string, unknown>) => (
                          <option key={String(p.global_id)} value={String(p.global_id)}>{String(p.facility_type)} #{String(p.type_id)}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {/* GIVE / TRADE-LINK optional payment toggle */}
          {(form.template === 'give' || form.template === 'trade_link') && (
            <div>
              <label htmlFor="haspay"><input id="haspay" type="checkbox" checked={form.hasPayment} onChange={(e) => set({ hasPayment: e.target.checked })} /> They pay me</label>
            </div>
          )}

          {/* Flat payment fields (loan flat_rent, or give/trade-link with payment on) */}
          {showFlatPayment && (
            <fieldset style={{ display: 'grid', gap: '0.5rem', border: '1px solid #333', padding: '0.75rem' }}>
              <legend>Payment</legend>
              <div>
                <label htmlFor="payasres"><input id="payasres" type="checkbox" checked={form.payAsResource} onChange={(e) => set({ payAsResource: e.target.checked })} /> Pay in a resource (else treasury)</label>
              </div>
              {form.payAsResource && (
                <div>
                  <label htmlFor="payres">Resource</label>
                  <select id="payres" value={form.payResource} onChange={(e) => set({ payResource: e.target.value })}>
                    {RESOURCES.map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label htmlFor="payamt">Amount</label>
                <input id="payamt" type="number" min={1} value={form.payAmount ?? ''} onChange={(e) => set({ payAmount: e.target.value ? Number(e.target.value) : null })} />
              </div>
              <div>
                <label htmlFor="paysched">When</label>
                <select id="paysched" value={form.paySchedule} onChange={(e) => set({ paySchedule: e.target.value as PaySchedule })}>
                  <option value="upfront">Upfront (on accept)</option>
                  <option value="per_interval">Every interval</option>
                  <option value="by_interval">By a specific interval</option>
                  <option value="open">Anytime (no deadline)</option>
                </select>
              </div>
              {form.paySchedule === 'by_interval' && (
                <div>
                  <label htmlFor="paydue">By interval #</label>
                  <input id="paydue" type="number" min={1} value={form.payDueInterval ?? ''} onChange={(e) => set({ payDueInterval: e.target.value ? Number(e.target.value) : null })} />
                </div>
              )}
            </fieldset>
          )}

          {error && <p role="alert" style={{ color: '#c0392b' }}>{error}</p>}
          {result && <p role="status" style={{ color: '#2e7d32' }}>{result}</p>}

          <div>
            <button type="submit" disabled={busy || !!validationError}>
              {busy ? 'Sending…' : 'Send proposal'}
            </button>
            {validationError && <span className="sub-text" style={{ marginLeft: '0.75rem' }}>{validationError}</span>}
          </div>
        </div>
      </form>
    </section>
  );
}
