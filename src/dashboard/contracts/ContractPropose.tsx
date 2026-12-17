import React, { useState, useEffect, useCallback } from 'react';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import '../../styles/economyStyles.css';
import {
  buildClauses, validateForm, defaultForm,
  type ProposeForm, type Template, type PaySchedule, type LoanPay, type WorkerMode,
} from '../../lib/contractClauses';
import { unitState } from '../../lib/militaryState';
import { unitTypeLabel } from '../../lib/pieceNames';

/**
 * ContractPropose — the proposal form. Templates (Sell-or-gift / Loan) map to one contract via
 * the pure buildClauses() helper, then contract_propose(). The counterparty is notified (no inbox — the
 * existing notification system carries the proposal). Reads my own pieces from useGameData; fetches the
 * nation list for the counterparty picker from the nation_scores view (see loadNations for why
 * it cannot read the nation table).
 */
const RESOURCES = [
  'Energy', 'Gas', 'Coal', 'Fuel', 'Water', 'Food', 'Oxygen', 'Steel', 'Aluminum', 'Copper',
  'Platinum', 'Titanium', 'Gold', 'Diamond', 'Uranium', 'Oil', 'Methane',
  'Copper Ore', 'Gold Ore', 'Iron Ore', 'Aluminum Ore', 'Titanium Ore', 'Platinum Ore', 'Uranium Ore',
];

/** What an untitled contract gets called, per template. */
const DEFAULT_TITLE: Record<Template, string> = {
  give: 'Sale or gift',
  loan: 'Facility loan',
  trade_link: 'Trade link',
  build_rights: 'Build rights',
  build_request: 'Build request',
};

const LABEL: React.CSSProperties = {
  display: 'block', fontSize: '0.72rem', color: '#8a8a8a', marginBottom: 3,
};
const CONTROL: React.CSSProperties = {
  width: '100%', maxWidth: 340, background: '#1a1a1a', border: '1px solid #3a3a3a',
  color: 'inherit', borderRadius: 4, padding: '0.4rem 0.5rem', font: 'inherit', fontSize: '0.85rem',
};
const HINT: React.CSSProperties = { margin: '0.3rem 0 0', fontSize: '0.75rem', color: '#8a8a8a', maxWidth: 340 };
const CHECK_LABEL: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.85rem' };
const BTN_PRIMARY: React.CSSProperties = {
  background: '#3b7dd8', border: '1px solid #3b7dd8', color: '#fff',
  borderRadius: 4, padding: '0.45rem 0.9rem', fontSize: '0.85rem', cursor: 'pointer',
};

export default function ContractPropose() {
  const { nationId, facilities, units } = useGameData();
  const [nations, setNations] = useState<string[]>([]);
  const [form, setForm] = useState<ProposeForm>(defaultForm());
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Whether a cross-nation trade link may be contracted with the chosen counterparty. The answer is
  // stored WITH the counterparty it was asked about, so switching nations invalidates it by
  // comparison rather than by a synchronous reset inside the effect (which cascades renders).
  const [linkCheck, setLinkCheck] = useState<{ counter: string; ok: boolean } | null>(null);

  const set = (patch: Partial<ProposeForm>) => setForm((f) => ({ ...f, ...patch }));

  // Reads nation_scores, NOT the nation table. `nation` carries every nation's economics
  // (treasury, income, points), so its one RLS policy scopes SELECT to your own row — a player
  // reading it gets exactly one nation back, their own, which this then filters out. The picker was
  // therefore empty for everyone, in every game state. `nation_scores` is a non-security_invoker
  // view over all 26 nations exposing only id/points/active, already granted to `authenticated`,
  // and is the same narrow-view pattern the board uses with board_pieces.
  const loadNations = useCallback(async () => {
    const { data } = await supabase.from('nation_scores').select('id');
    setNations(
      (data ?? [])
        .map((r: { id: string }) => r.id)
        .filter((id) => id !== nationId)
        .sort(),
    );
  }, [nationId]);

  useEffect(() => { loadNations(); }, [loadNations]);

  // A trade link is only contractable once one nation already stands on the other's land, so the
  // answer depends on who the counterparty is. Asked per counterparty rather than once, and the
  // server re-checks on submit -- this only decides whether the option is offered.
  useEffect(() => {
    let cancelled = false;
    if (!form.counter || !nationId) return;
    const asked = form.counter;
    supabase
      .rpc('trade_link_available', { p_nation_a: nationId, p_nation_b: asked })
      .then(({ data }) => { if (!cancelled) setLinkCheck({ counter: asked, ok: data === true }); });
    return () => { cancelled = true; };
  }, [form.counter, nationId]);

  // `null` = not asked yet, or asked about a different nation than the one now selected.
  const linkOk = linkCheck && linkCheck.counter === form.counter ? linkCheck.ok : null;

  // Only pieces that can change hands (apply_ownership_transfer refuses the rest, D12): a unit on
  // the board or not placed yet — never one in a Military Base, attached to a host or aboard a
  // carrier, which go with their base, host or carrier — and never a facility that still holds
  // stored units (it can be neither given nor loaned until they are taken out).
  const allFacilities = facilities ?? [];
  const allUnits = units ?? [];
  const holdingStored = new Set(allUnits.map((u) => u.inactive_facility).filter((id) => id != null));
  const myFacilities = allFacilities.filter((f) => !holdingStored.has(f.global_id));
  const myUnits = allUnits.filter((u) => {
    const state = unitState(u);
    return state === 'placed' || state === 'roster';
  });
  // The facilities a build request can name: ones not on the board yet (a placed one is already built).
  const unbuilt = allFacilities.filter((f) => f.planet_id == null);
  const hiddenUnits = allUnits.length - myUnits.length;
  const hiddenFacilities = allFacilities.length - myFacilities.length;
  const giveHidden = form.subjectKind === 'facility' ? hiddenFacilities : hiddenUnits;
  const validationError = validateForm(form);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResult(null);
    setError(null);
    const v = validateForm(form);
    if (v) { setError(v); return; }
    setBusy(true);
    const clauses = buildClauses(form, nationId ?? '');
    // Without this the untitled default was the raw template key — a contract called "give to B",
    // which is both lowercase and the one word we just stopped showing players.
    const title = form.title.trim() || `${DEFAULT_TITLE[form.template]} to ${form.counter}`;
    const { data, error: err } = await supabase.rpc('contract_propose', {
      p_counter_nation: form.counter, p_title: title, p_clauses: clauses,
    });
    setBusy(false);
    if (err) { setError(err.message); return; }
    setResult(`Proposal #${data} sent to ${form.counter}.`);
    setForm((f) => ({ ...defaultForm(), template: f.template }));
  };

  const showFlatPayment =
    (form.template === 'give' || form.template === 'trade_link' || form.template === 'build_rights' || form.template === 'build_request')
      ? form.hasPayment
      : form.loanPay === 'flat_rent';

  return (
    <section aria-labelledby="propose-heading" style={{ padding: '1rem', maxWidth: 760 }}>
      <h2 id="propose-heading" style={{ marginTop: 0 }}>Propose a contract</h2>

      <form onSubmit={submit}>
        <div style={{ display: 'grid', gap: '0.75rem' }}>
          <div>
            <label style={LABEL} htmlFor="tpl">Type</label>
            <select style={CONTROL} id="tpl" value={form.template} onChange={(e) => set({ template: e.target.value as Template })}>
              {/* The value stays "give" — it is the stored template key, and renaming it would be a data
                  migration for nothing. Only the label changes: this template has always been able to
                  carry a payment, so calling it "Give" undersold half of what it does. */}
              <option value="give">Sell or gift a facility/unit</option>
              <option value="loan">Loan a facility</option>
              <option value="build_rights">Let them build on my land (one build)</option>
              <option value="build_request">Ask to build my facility on their land</option>
              {/* Offered, but disabled until one nation actually stands on the other's land —
                  `trade_link_available()`. Kept in the list rather than hidden so the requirement
                  is visible: a player who wants a link can see what to do to earn one. */}
              <option value="trade_link" disabled={linkOk !== true}>
                Open a trade link{linkOk === true ? '' : ' — needs a piece on their land'}
              </option>
            </select>
            {form.template === 'trade_link' && linkOk !== true && (
              <p className="sub-text" style={{ margin: '0.3rem 0 0', fontSize: '0.75rem' }}>
                A trade link joins two neighbouring pieces, so one of you has to be standing on the
                other's land first. Grant build rights, let them build, then come back.
              </p>
            )}
          </div>

          <div>
            <label style={LABEL} htmlFor="counter">Counterparty</label>
            <select style={CONTROL} id="counter" value={form.counter} onChange={(e) => set({ counter: e.target.value })} disabled={nations.length === 0}>
              <option value="">{nations.length === 0 ? 'No other nation yet' : 'Select a nation…'}</option>
              {nations.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            {/* An empty dropdown is indistinguishable from a broken one, which is exactly how the
                RLS bug above presented. Say which it is. */}
            {nations.length === 0 && (
              <p className="sub-text" style={{ margin: '0.3rem 0 0', fontSize: '0.75rem' }}>
                There is no other nation to contract with yet.
              </p>
            )}
          </div>

          <div>
            <label style={LABEL} htmlFor="title">Title (optional)</label>
            <input style={CONTROL} id="title" type="text" value={form.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Copper mine loan" />
          </div>

          {/* GIVE: pick a piece */}
          {form.template === 'give' && (
            <>
              <div>
                <label style={LABEL} htmlFor="givekind">Piece type</label>
                <select style={CONTROL} id="givekind" value={form.subjectKind} onChange={(e) => set({ subjectKind: e.target.value as 'facility' | 'unit', subjectId: null })}>
                  <option value="facility">Facility</option>
                  <option value="unit">Unit</option>
                </select>
              </div>
              <div>
                <label style={LABEL} htmlFor="givepiece">Piece to sell or gift</label>
                <select
                  style={CONTROL}
                  id="givepiece"
                  value={form.subjectId ?? ''}
                  aria-describedby={giveHidden > 0 ? 'givepiece-hidden' : undefined}
                  onChange={(e) => set({ subjectId: e.target.value ? Number(e.target.value) : null })}
                >
                  <option value="">Select…</option>
                  {form.subjectKind === 'facility'
                    ? myFacilities.map((p) => (
                        <option key={p.global_id} value={String(p.global_id)}>{p.facility_type} #{p.type_id}</option>
                      ))
                    : myUnits.map((p) => (
                        // A group changes hands whole, so it says how many it is: "Troops #3 ×4" (R2-7).
                        <option key={p.global_id} value={String(p.global_id)}>{unitTypeLabel(p)}</option>
                      ))}
                </select>
                {giveHidden > 0 && (
                  <p id="givepiece-hidden" style={HINT}>
                    {form.subjectKind === 'facility'
                      ? `${giveHidden} not listed: a Military Base cannot change hands while it holds stored units.`
                      : `${giveHidden} not listed: a unit in a Military Base, attached to another piece or aboard a carrier cannot change hands on its own.`}
                  </p>
                )}
              </div>
            </>
          )}

          {/* LOAN: facility + duration + workers + payment mode */}
          {form.template === 'loan' && (
            <>
              <div>
                <label style={LABEL} htmlFor="loanfac">Facility to loan</label>
                <select
                  style={CONTROL}
                  id="loanfac"
                  value={form.subjectId ?? ''}
                  aria-describedby={hiddenFacilities > 0 ? 'loanfac-hidden' : undefined}
                  onChange={(e) => set({ subjectId: e.target.value ? Number(e.target.value) : null })}
                >
                  <option value="">Select…</option>
                  {myFacilities.map((p) => (
                    <option key={p.global_id} value={String(p.global_id)}>{p.facility_type} #{p.type_id}</option>
                  ))}
                </select>
                {hiddenFacilities > 0 && (
                  <p id="loanfac-hidden" style={HINT}>
                    {hiddenFacilities} not listed: a Military Base cannot be loaned while it holds stored units.
                  </p>
                )}
              </div>
              <div>
                <label style={LABEL} htmlFor="dur">Duration (intervals)</label>
                <input style={CONTROL} id="dur" type="number" min={1} value={form.durationIntervals ?? ''} onChange={(e) => set({ durationIntervals: e.target.value ? Number(e.target.value) : null })} />
              </div>
              <div>
                <label style={LABEL} htmlFor="workers">Workers</label>
                <select style={CONTROL} id="workers" value={form.workerMode} onChange={(e) => set({ workerMode: e.target.value as WorkerMode })}>
                  <option value="owner_stays">My workers stay & operate it</option>
                  <option value="borrower_staffs">Borrower staffs it (I reclaim my workers)</option>
                </select>
              </div>
              <div>
                <label style={LABEL} htmlFor="loanpay">Payment</label>
                <select style={CONTROL} id="loanpay" value={form.loanPay} onChange={(e) => set({ loanPay: e.target.value as LoanPay })}>
                  <option value="flat_rent">Flat rent</option>
                  <option value="none">No payment</option>
                </select>
              </div>

            </>
          )}

          {form.template === 'build_rights' && (
            <p className="sub-text" style={{ margin: 0, fontSize: '0.75rem' }}>
              They may build once on any of your land. This is a one-time grant: the contract is
              fulfilled as soon as they build and any payment is settled.
            </p>
          )}

          {/* BUILD REQUEST: the builder names its own facility, and the right covers only that one */}
          {form.template === 'build_request' && (
            <div>
              <label style={LABEL} htmlFor="buildpiece">Facility to build on their land</label>
              <select
                style={CONTROL}
                id="buildpiece"
                value={form.subjectId ?? ''}
                aria-describedby="buildpiece-hint"
                onChange={(e) => set({ subjectId: e.target.value ? Number(e.target.value) : null })}
              >
                <option value="">{unbuilt.length === 0 ? 'No facility waiting to be built' : 'Select…'}</option>
                {unbuilt.map((p) => (
                  <option key={p.global_id} value={String(p.global_id)}>{p.facility_type} #{p.type_id}</option>
                ))}
              </select>
              <p id="buildpiece-hint" style={HINT}>
                Once they accept, you may build this facility — and only this one — once on any of their land.
                Only facilities not yet on the board are listed.
              </p>
            </div>
          )}

          {/* GIVE / TRADE-LINK / BUILD-RIGHTS optional payment toggle; a build request pays the other way */}
          {(form.template === 'give' || form.template === 'trade_link' || form.template === 'build_rights') && (
            <div>
              <label style={CHECK_LABEL} htmlFor="haspay"><input id="haspay" type="checkbox" checked={form.hasPayment} onChange={(e) => set({ hasPayment: e.target.checked })} /> They pay me</label>
            </div>
          )}
          {form.template === 'build_request' && (
            <div>
              <label style={CHECK_LABEL} htmlFor="haspay"><input id="haspay" type="checkbox" checked={form.hasPayment} onChange={(e) => set({ hasPayment: e.target.checked })} /> I pay them</label>
            </div>
          )}

          {/* Flat payment fields (loan flat_rent, or give/trade-link with payment on) */}
          {showFlatPayment && (
            <fieldset style={{ display: 'grid', gap: '0.5rem', border: '1px solid #333', padding: '0.75rem' }}>
              <legend>Payment</legend>
              <div>
                <label style={CHECK_LABEL} htmlFor="payasres"><input id="payasres" type="checkbox" checked={form.payAsResource} onChange={(e) => set({ payAsResource: e.target.checked })} /> Pay in a resource (else treasury)</label>
              </div>
              {form.payAsResource && (
                <div>
                  <label style={LABEL} htmlFor="payres">Resource</label>
                  <select style={CONTROL} id="payres" value={form.payResource} onChange={(e) => set({ payResource: e.target.value })}>
                    {RESOURCES.map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label style={LABEL} htmlFor="payamt">Amount</label>
                <input style={CONTROL} id="payamt" type="number" min={1} value={form.payAmount ?? ''} onChange={(e) => set({ payAmount: e.target.value ? Number(e.target.value) : null })} />
              </div>
              <div>
                <label style={LABEL} htmlFor="paysched">When</label>
                <select style={CONTROL} id="paysched" value={form.paySchedule} onChange={(e) => set({ paySchedule: e.target.value as PaySchedule })}>
                  <option value="upfront">Upfront (on accept)</option>
                  <option value="per_interval">Every interval</option>
                  <option value="by_interval">By a specific interval</option>
                  <option value="open">Anytime (no deadline)</option>
                </select>
              </div>
              {form.paySchedule === 'by_interval' && (
                <div>
                  <label style={LABEL} htmlFor="paydue">By interval #</label>
                  <input style={CONTROL} id="paydue" type="number" min={1} value={form.payDueInterval ?? ''} onChange={(e) => set({ payDueInterval: e.target.value ? Number(e.target.value) : null })} />
                </div>
              )}
            </fieldset>
          )}

          {/* #c0392b / #2e7d32 are light-theme colours; on this panel's near-black they fail
              contrast badly. These are the pair used across the rest of the contracts views. */}
          {error && <p role="alert" style={{ color: '#e07a6c', fontSize: '0.82rem' }}>{error}</p>}
          {result && <p role="status" style={{ color: '#7fd1a8', fontSize: '0.82rem' }}>{result}</p>}

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <button type="submit" style={BTN_PRIMARY} disabled={busy || !!validationError}>
              {busy ? 'Sending…' : 'Send proposal'}
            </button>
            {validationError && <span className="sub-text" style={{ fontSize: '0.78rem' }}>{validationError}</span>}
          </div>
        </div>
      </form>
    </section>
  );
}
