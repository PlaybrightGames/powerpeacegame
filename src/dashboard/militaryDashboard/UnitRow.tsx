import React from 'react';
import type { Unit, UnitType } from '../../types';
import { unitName, unitTypeLabel } from '../../lib/pieceNames';
import { groupSizeOf, pooledMaxHealth, readyLabel } from '../../lib/unitGroups';
import { ActionMenu, type MenuItem } from './ActionMenu';
import { unitStatLine } from './militaryRoster';

/**
 * One unit on the Military page (founder, 2026-12-16 redesign): its name, a short stats line, the
 * health and attacks it has, and one "⋯" menu with everything that can be done to it. Used by every
 * card — Not placed yet, each Military Base, On the board — so a unit always reads the same way.
 *
 * Founder notes on this layout: "make the attack symbol a little bigger, right now it just looks
 * like an x" (the ⚔ marks are 1.15rem), and "the health bar doesn't need to be that big" (a thin
 * 72px bar).
 */
export interface UnitRowProps {
  unit: Unit;
  stats: UnitType | undefined;
  /** A missile, ICBM or radar: no health to lose and no attack of its own (rules 3, 9). */
  rider: boolean;
  /** "Active" or "Dormant", for a unit stored in a base. */
  tag?: 'Active' | 'Dormant';
  /** Short extra lines under the stats: what it carries, which base it is next to. */
  notes?: string[];
  menu: MenuItem[];
}

const healthColor = (pct: number): string => (pct >= 70 ? '#03da3c' : pct >= 35 ? '#ffb300' : '#cf6679');

export function UnitRow({ unit: u, stats, rider, tag, notes = [], menu }: UnitRowProps) {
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
    <li style={s.row}>
      <div style={s.main}>
        <div>
          {name && <span style={s.name}>{name} </span>}
          <span style={name ? s.typeQuiet : s.name}>{unitTypeLabel(u)}</span>
          {tag && <span style={tag === 'Active' ? s.activeTag : s.dormantTag}>{tag}</span>}
        </div>
        <div style={s.stats}>{statLine ?? (stats ? '' : 'No data')}</div>
        {notes.map((n) => <div key={n} style={s.stats}>{n}</div>)}
      </div>

      <div style={s.health}>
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

      <div style={s.attacks}>
        {totalAttacks > 0 ? (
          <>
            <span role="img" aria-label={`${left} of ${totalAttacks} attacks left`} title={`${left} of ${totalAttacks} attacks left`}>
              {[...Array(totalAttacks)].map((_, i) => (
                <span key={i} aria-hidden="true" style={{ ...s.sword, color: i < left ? '#e57373' : '#3a3a3a' }}>⚔</span>
              ))}
            </span>
            {ready && <span style={s.ready}>{ready}</span>}
          </>
        ) : <span style={s.none} role="img" aria-label="No attacks">—</span>}
      </div>

      <ActionMenu label={`Actions for ${unitName(u) || unitTypeLabel(u)}`} items={menu} />
    </li>
  );
}

const s: Record<string, React.CSSProperties> = {
  row: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 84px minmax(64px, auto) auto', gap: '12px', alignItems: 'center', padding: '10px 16px', borderTop: '1px solid #262626' },
  main: { minWidth: 0 },
  name: { fontWeight: 600, fontSize: '0.92rem', color: '#e0e0e0' },
  typeQuiet: { fontSize: '0.85rem', color: '#bbb' },
  activeTag: { marginLeft: '8px', fontSize: '0.7rem', padding: '1px 6px', borderRadius: '3px', border: '1px solid #2e7d32', color: '#a5e8bd', textTransform: 'uppercase', letterSpacing: '0.03em' },
  dormantTag: { marginLeft: '8px', fontSize: '0.7rem', padding: '1px 6px', borderRadius: '3px', border: '1px solid #555', color: '#bbb', textTransform: 'uppercase', letterSpacing: '0.03em' },
  stats: { marginTop: '3px', fontSize: '0.78rem', color: '#aaa' },
  health: { width: '84px' },
  barBg: { width: '72px', height: '3px', background: '#2a2a2a', borderRadius: '2px', overflow: 'hidden' },
  barFill: { height: '100%' },
  healthText: { marginTop: '3px', fontSize: '0.75rem', color: '#bbb', fontVariantNumeric: 'tabular-nums' },
  attacks: { whiteSpace: 'nowrap' },
  sword: { fontSize: '1.15rem', marginRight: '2px', lineHeight: 1 },
  ready: { marginLeft: '4px', fontSize: '0.72rem', color: '#bbb' },
  none: { color: '#777' },
};
