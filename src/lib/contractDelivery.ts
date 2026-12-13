/**
 * contractDelivery.ts — PURE: does this delivery settle a contract debt?
 *
 * A `pay_resource` obligation is settled by actually shipping the resource, sender-declared: the
 * debtor names the contract AT delivery via `deliver_for_contract(...)`, which performs the physical
 * `complete_shipment` and then credits the open dues oldest-first. The receiver takes no action.
 *
 * The UI question that needs answering before any button is drawn is simply "would this delivery pay
 * something off?", and that is what `settleableDues` answers: the dues this exact cargo, going to this
 * exact nation, could be put against. Empty list means plain `complete_shipment` and no choice to
 * offer; a non-empty list means the player should be asked which they meant.
 *
 * Deliberately NOT automatic. A nation may ship steel to a creditor as a gift, or to stockpile at a
 * forward base, while still owing that nation steel. Only the sender knows which it is.
 */
import type { ContractDue } from '../types';

const OPEN = new Set(['pending', 'overdue']);

export interface DeliveryContext {
  /** The resource being unloaded, exactly as the cargo names it. */
  resource: string | null;
  /** Who owns the piece being delivered into. */
  destinationNation: string | null;
  /** The delivering nation. */
  myNation: string | null;
}

/**
 * Open `pay_resource` dues this delivery could settle, oldest first — the same order
 * `contract_credit_resource` credits them in, so the UI and the database agree about what gets paid.
 */
export function settleableDues(dues: ContractDue[], ctx: DeliveryContext): ContractDue[] {
  const { resource, destinationNation, myNation } = ctx;
  if (!resource || !destinationNation || !myNation) return [];
  if (destinationNation === myNation) return [];
  return dues
    .filter(
      (d) =>
        d.kind === 'pay_resource' &&
        OPEN.has(d.status) &&
        d.debtor_nation === myNation &&
        d.creditor_nation === destinationNation &&
        d.resource === resource,
    )
    .sort((a, b) => {
      const ai = a.due_interval ?? Number.MAX_SAFE_INTEGER;
      const bi = b.due_interval ?? Number.MAX_SAFE_INTEGER;
      return ai === bi ? a.id - b.id : ai - bi;
    });
}

/** Total still outstanding across the dues a delivery could settle. */
export function settleableTotal(dues: ContractDue[]): number {
  return dues.reduce((sum, d) => sum + Math.max(0, (d.amount ?? 0) - d.paid_amount), 0);
}

/**
 * What the delivery UI should offer. `contractId` is the one to pass to `deliver_for_contract`; the
 * database then credits that contract's dues oldest-first, so a single id covers several dues on the
 * same contract. More than one contract in play means the player must pick.
 */
export interface DeliveryChoice {
  /** True when a "settle the contract" button should appear at all. */
  canSettle: boolean;
  /** Distinct contracts this cargo could pay against, oldest due first. */
  contractIds: number[];
  /** Outstanding amount of this resource owed to this nation. */
  owed: number;
}

export function deliveryChoice(dues: ContractDue[], ctx: DeliveryContext): DeliveryChoice {
  const open = settleableDues(dues, ctx);
  const contractIds: number[] = [];
  for (const d of open) if (!contractIds.includes(d.contract_id)) contractIds.push(d.contract_id);
  return { canSettle: open.length > 0, contractIds, owed: settleableTotal(open) };
}

/**
 * The same question for a whole cargo rather than one resource: a truck can carry steel you owe and
 * copper you do not, and the delivery is one act. Any line that pays something off makes the choice
 * worth offering. Dues are pooled and re-sorted so the contract list is in true oldest-first order
 * rather than grouped by whichever resource happened to be listed first.
 */
export function deliveryChoiceForLines(
  dues: ContractDue[],
  lines: readonly { resource: string; amount: number }[],
  destinationNation: string | null,
  myNation: string | null,
): DeliveryChoice {
  const seen = new Set<number>();
  const pooled: ContractDue[] = [];
  for (const line of lines) {
    for (const d of settleableDues(dues, { resource: line.resource, destinationNation, myNation })) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      pooled.push(d);
    }
  }
  pooled.sort((a, b) => {
    const ai = a.due_interval ?? Number.MAX_SAFE_INTEGER;
    const bi = b.due_interval ?? Number.MAX_SAFE_INTEGER;
    return ai === bi ? a.id - b.id : ai - bi;
  });
  const contractIds: number[] = [];
  for (const d of pooled) if (!contractIds.includes(d.contract_id)) contractIds.push(d.contract_id);
  return { canSettle: pooled.length > 0, contractIds, owed: settleableTotal(pooled) };
}
