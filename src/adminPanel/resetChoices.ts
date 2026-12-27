/**
 * The host's reset menu (founder, 2026-12-26): what each choice means, the shortcuts, and the
 * "this clears / always kept" summary. Pure, so every word the host reads before a reset is tested.
 * The server (`admin_reset_game`, 20261227003319) does the clearing by the same names.
 */

export type ResetKey =
  | 'clock'
  | 'history'
  | 'points'
  | 'contracts'
  | 'host_log'
  | 'wasteland'
  | 'money'
  | 'materials'
  | 'facilities'
  | 'units';

export type ResetChoices = Record<ResetKey, boolean>;

/** `admin_reset_counts()`: how much there is to clear. */
export interface ResetCounts {
  feed: number;
  notifications: number;
  scoring_events: number;
  contracts: number;
  host_log: number;
  wasteland: number;
  facilities: number;
  units: number;
  moving_units: number;
  missiles_in_flight: number;
  build_orders: number;
  shipments: number;
  cycle: number;
  interval: number;
}

export interface ResetOption {
  key: ResetKey;
  group: 'Clock and history' | 'Money and materials' | 'Pieces';
  label: string;
  /** The longer explanation under the label. */
  detail: string;
  /** What the summary lists it as when ticked. */
  short: string;
  /** What the summary lists it as when NOT ticked (kept), if it is worth saying. */
  keptAs?: string;
}

const n = (x: number | undefined) => (x ?? 0).toLocaleString('en-US');
const of = (x: number | undefined, one: string, many: string) => `${n(x)} ${(x ?? 0) === 1 ? one : many}`;

export function resetOptions(c: ResetCounts | null): ResetOption[] {
  return [
    {
      key: 'clock',
      group: 'Clock and history',
      label: 'Clock back to cycle 0, interval 0',
      detail:
        (c ? `Now cycle ${n(c.cycle)}, interval ${n(c.interval)}. ` : '') +
        `Pieces on a trip (${n(c?.moving_units)}) stop where they are, and a shipment stays aboard its carrier. ` +
        `Missiles in flight (${n(c?.missiles_in_flight)}) are cancelled. ` +
        'Build orders keep the time they have left, and kept contracts move back with the clock.',
      short: 'Clock to interval 0, trips stopped, missiles in flight cancelled',
    },
    {
      key: 'history',
      group: 'Clock and history',
      label: 'Game history',
      detail: `The feed (${of(c?.feed, 'event', 'events')}), notifications (${n(c?.notifications)}), combat records, missile strikes and hit flashes. Points go with it, because points come from the history.`,
      short: 'Game history',
      keptAs: 'Game history',
    },
    {
      key: 'points',
      group: 'Clock and history',
      label: 'Points back to 0 for every nation',
      detail: `Deletes the ${of(c?.scoring_events, 'feed entry', 'feed entries')} that scored points; the rest of the history stays.`,
      short: 'Points',
      keptAs: 'Points',
    },
    {
      key: 'contracts',
      group: 'Clock and history',
      label: `Contracts (${n(c?.contracts)}), with their clauses and dues`,
      detail: 'Every contract, running or not.',
      short: 'Contracts',
      keptAs: 'Contracts',
    },
    {
      key: 'host_log',
      group: 'Clock and history',
      label: `Host change log (${of(c?.host_log, 'entry', 'entries')})`,
      detail: 'The reset itself becomes its first entry. Nation colors are not affected.',
      short: 'Host change log',
      keptAs: 'Host change log',
    },
    {
      key: 'wasteland',
      group: 'Clock and history',
      label: `Nuclear wasteland (${of(c?.wasteland, 'cell', 'cells')})`,
      detail: 'Those cells can be used again.',
      short: 'Nuclear wasteland',
      keptAs: 'Nuclear wasteland',
    },
    {
      key: 'money',
      group: 'Money and materials',
      label: "Money: every nation's treasury to 0",
      detail: 'You can hand out starting money afterwards in Make a change.',
      short: 'Money (treasuries to 0)',
      keptAs: 'Money',
    },
    {
      key: 'materials',
      group: 'Money and materials',
      label: 'Materials: every stockpile in facilities and settlements to 0',
      detail: `Cargo on shipments (${n(c?.shipments)}) goes too.`,
      short: 'Materials (stockpiles to 0)',
      keptAs: 'Materials',
    },
    {
      key: 'facilities',
      group: 'Pieces',
      label: `Delete every facility (${n(c?.facilities)})`,
      detail:
        'Factories, mines, refineries, Military Bases, Launchers, bridges, with what is stored in or attached to them, their Workers and their build orders.',
      short: 'Every facility, with what is stored in or attached to it, its Workers and build orders',
      keptAs: 'Facilities',
    },
    {
      key: 'units',
      group: 'Pieces',
      label: `Delete every unit (${n(c?.units)})`,
      detail: 'Every unit, Workers included, with any shipment it carries.',
      short: 'Every unit, Workers included',
      keptAs: 'Units',
    },
  ];
}

export const NO_CHOICES: ResetChoices = {
  clock: false, history: false, points: false, contracts: false, host_log: false,
  wasteland: false, money: false, materials: false, facilities: false, units: false,
};

/** A fresh start that keeps every piece: everything but the two "Pieces" choices. */
const FRESH_START: ResetChoices = {
  ...NO_CHOICES,
  clock: true, history: true, points: true, contracts: true, host_log: true, wasteland: true, money: true, materials: true,
};

export const RESET_SHORTCUTS: readonly { label: string; choices: ResetChoices }[] = [
  { label: 'Restart, keep all pieces', choices: FRESH_START },
  { label: 'Restart, delete facilities', choices: { ...FRESH_START, facilities: true } },
  { label: 'Restart, delete facilities and units', choices: { ...FRESH_START, facilities: true, units: true } },
];

/** Clearing the history clears points too (points ARE the feed's point values). */
export const pointsForcedBy = (choices: ResetChoices) => choices.history;

/** What will actually be sent: points follows history. */
export function effectiveChoices(choices: ResetChoices): ResetChoices {
  return pointsForcedBy(choices) ? { ...choices, points: true } : choices;
}

export const anyChosen = (choices: ResetChoices) => Object.values(effectiveChoices(choices)).some(Boolean);

const ALWAYS_KEPT = [
  'Settlements, where they stand',
  'Cell terrain and land owners',
  'Nation colors, playing on/off, home positions',
  'Planet spin and interval length',
];

/** The two lists under the menu: what this reset clears, and what stays. */
export function resetSummary(choices: ResetChoices, counts: ResetCounts | null): { clears: string[]; kept: string[] } {
  const chosen = effectiveChoices(choices);
  const options = resetOptions(counts);
  const clears = options.filter((o) => chosen[o.key]).map((o) => o.short);
  const kept = [...ALWAYS_KEPT, ...options.filter((o) => !chosen[o.key] && o.keptAs).map((o) => `${o.keptAs} (not ticked)`)];
  if (!chosen.clock) kept.push('The clock (not ticked)');
  return { clears, kept };
}

/** The word the host types to confirm. */
export const RESET_WORD = 'RESET';
