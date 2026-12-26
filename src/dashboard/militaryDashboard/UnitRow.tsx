import React from 'react';
import type { Unit, UnitType } from '../../types';
import { unitName, unitTypeLabel } from '../../lib/pieceNames';
import { groupSizeOf, pooledMaxHealth, readyLabel } from '../../lib/unitGroups';
import { ActionMenu, type MenuItem } from './ActionMenu';
import { riderNote, unitStatLine } from './militaryRoster';
import './unitRow.css';

/**
 * One unit on the Military page (founder, 2026-12-16 redesign): its name, a short stats line, the
 * health and attacks it has, and one "⋯" menu with everything that can be done to it. Used by every
 * card — Not placed yet, each Military Base, On the board — so a unit always reads the same way.
 *
 * Founder notes on this layout:
 *  - "the health bar doesn't need to be that big" (a thin 72px bar);
 *  - "make the attack symbol a little bigger" (2026-12-16), then "even bigger, it still looks too
 *    small" (2026-12-25): one drawn crossed-swords icon and a count ("3 of 4"), no longer one mark
 *    per attack, so the column is the same width however big a group is. Drawn, not the ⚔
 *    character: phone fonts draw ⚔ small inside its box, so it read as an "x" at any font size;
 *  - 2026-12-25: the columns did not line up from row to row and had no labels. Fixed widths now,
 *    with a heading row (UnitListHead) above each list; on a narrow row (a phone) the cells stack
 *    under the name and carry their own small labels instead. A missile or radar shows one short
 *    note across both columns instead of two dashes. The grid lives in unitRow.css.
 */
export interface UnitRowProps {
  unit: Unit;
  stats: UnitType | undefined;
  /** A missile, ICBM or radar: no health to lose and no attack of its own (rules 3, 9). */
  rider: boolean;
  /** Short extra lines under the stats: what it carries, which base it is next to. */
  notes?: string[];
  menu: MenuItem[];
}

/** Two crossed swords, drawn in the current text colour (lit red, grey when none are left). */
function SwordsIcon({ color }: { color: string }) {
  return (
    <svg
      data-sword
      aria-hidden="true"
      width={24}
      height={24}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
    >
      {/* Blade from the top left, crossguard, grip and pommel at the bottom right… */}
      <path d="M4 4l11 11M12 18l6-6M15 15l4 4" />
      <circle cx="20" cy="20" r="1.4" fill={color} stroke="none" />
      {/* …and its mirror. The blades cross in the middle. */}
      <path d="M20 4L9 15M6 12l6 6M9 15l-4 4" />
      <circle cx="4" cy="20" r="1.4" fill={color} stroke="none" />
    </svg>
  );
}

const healthColor = (pct: number): string => (pct >= 70 ? '#03da3c' : pct >= 35 ? '#ffb300' : '#cf6679');

/**
 * The "Health" and "Attacks left" headings over a list of UnitRows, on the same grid so they sit
 * over their columns. Hidden from screen readers (each row's meter and count are labelled on their
 * own) and hidden on a narrow list, where the rows label themselves.
 */
export function UnitListHead() {
  return (
    <div className="unit-list-head" aria-hidden="true">
      <div className="unit-row unit-row-headings">
        <span className="unit-row-main" />
        <span className="unit-row-health">Health</span>
        <span className="unit-row-attacks">Attacks left</span>
        <span className="unit-row-menu" />
      </div>
    </div>
  );
}

export function UnitRow({ unit: u, stats, rider, notes = [], menu }: UnitRowProps) {
  const size = groupSizeOf(u);
  const name = u.custom_name?.trim();
  const statLine = unitStatLine(stats, size);
  const typeMax = stats?.max_health ?? u.max_health ?? 0;
  const maxHealth = pooledMaxHealth(size, typeMax);
  const hasHealth = !rider && maxHealth > 0;
  const pct = hasHealth ? Math.max(0, Math.min(100, (u.health / maxHealth) * 100)) : 0;
  const perMember = stats?.num_attacks ?? 1;
  const totalAttacks = rider ? 0 : perMember * size;
  // A null count is a full one (the interval refill has not run yet).
  const left = u.attacks_remaining ?? totalAttacks;
  const ready = readyLabel(size, u.attacks_remaining);

  return (
    <li className="unit-row-item">
      <div className="unit-row">
        <div className="unit-row-main">
          <div>
            {name && <span style={s.name}>{name} </span>}
            <span style={name ? s.typeQuiet : s.name}>{unitTypeLabel(u)}</span>
          </div>
          <div style={s.stats}>{statLine ?? (stats ? '' : 'No data')}</div>
          {notes.map((n) => <div key={n} style={s.stats}>{n}</div>)}
        </div>

        {rider ? (
          <div className="unit-row-note">{riderNote(u.unit_type)}</div>
        ) : (
          <>
            <div className="unit-row-health">
              <span className="unit-row-label" aria-hidden="true">Health</span>
              {hasHealth ? (
                <>
                  <div
                    style={s.barBg}
                    role="meter"
                    aria-label={`Health of ${unitName(u)}`}
                    aria-valuemin={0}
                    aria-valuemax={maxHealth}
                    aria-valuenow={u.health}
                  >
                    <div style={{ ...s.barFill, width: `${pct}%`, background: healthColor(pct) }} />
                  </div>
                  <div style={s.healthText}>{u.health} / {maxHealth}</div>
                </>
              ) : <span style={s.none} role="img" aria-label="No health">—</span>}
            </div>

            <div className="unit-row-attacks">
              <span className="unit-row-label" aria-hidden="true">Attacks left</span>
              {totalAttacks > 0 ? (
                <>
                  <span
                    style={s.attackCount}
                    role="img"
                    aria-label={`${left} of ${totalAttacks} attacks left`}
                    title={`${left} of ${totalAttacks} attacks left`}
                  >
                    <SwordsIcon color={left > 0 ? '#e57373' : '#666'} />
                    <span aria-hidden="true">{left} of {totalAttacks}</span>
                  </span>
                  {ready && <div style={s.ready}>{ready}</div>}
                </>
              ) : <span style={s.none} role="img" aria-label="No attacks">—</span>}
            </div>
          </>
        )}

        <div className="unit-row-menu">
          <ActionMenu label={`Actions for ${unitName(u) || unitTypeLabel(u)}`} items={menu} />
        </div>
      </div>
    </li>
  );
}

const s: Record<string, React.CSSProperties> = {
  name: { fontWeight: 600, fontSize: '0.92rem', color: '#e0e0e0' },
  typeQuiet: { fontSize: '0.85rem', color: '#bbb' },
  stats: { marginTop: '3px', fontSize: '0.78rem', color: '#aaa' },
  barBg: { width: '72px', height: '3px', background: '#2a2a2a', borderRadius: '2px', overflow: 'hidden' },
  barFill: { height: '100%' },
  healthText: { marginTop: '3px', fontSize: '0.75rem', color: '#bbb', fontVariantNumeric: 'tabular-nums' },
  attackCount: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.85rem', color: '#ddd', fontVariantNumeric: 'tabular-nums' },
  ready: { marginTop: '2px', fontSize: '0.72rem', color: '#bbb' },
  none: { color: '#777' },
};
