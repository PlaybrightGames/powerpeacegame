import type React from 'react';
import type { UnitType } from '../../types';
import { groupDamageText, pooledMaxHealth } from '../../lib/unitGroups';

/**
 * A unit's stats, written out in full, in its row on the Military page.
 *
 * Playtest notes: first "show stats instead of hovering over those things to see them", which got
 * an inline cluster of abbreviations (DMG / RNG / SPD / ATK) with the full wording still behind an
 * info icon; then (founder, 2026-12-14) "the tooltip actually spells the words out, and has more
 * info, so put what's in the tooltip in the place of its current stats". This is that tooltip's
 * content, shown in the row, so there is nothing left to hover.
 *
 * `health` is the unit's CURRENT health, as stored on the unit: the reserve roster has no health
 * bar of its own, so it shows "Health 40 / 50" here; the active roster has one, so it passes
 * nothing and this shows "Max health 50", as the tooltip did. A type with no health (max 0, the
 * missiles) gets no health line at all.
 *
 * `groupSize` is how many members the row is — a group of Troops or Space Fighters (founder,
 * 2026-12-16, R2-7). A group attacks once for every member's damage ("40 (4 × 10)") and its health
 * is pooled (size × the type's), with one member's reach and speed.
 */
export function UnitStatList({ stats, health, groupSize = 1 }: { stats?: UnitType; health?: number; groupSize?: number }) {
  if (!stats) return <span style={st.missing}>No data</span>;
  const rows: [string, React.ReactNode][] = [
    ['Damage', groupDamageText(groupSize, stats.damage)],
    ['Attacks / interval', stats.num_attacks],
    ['Attack range', stats.attack_range],
    ['Speed', stats.speed],
  ];
  // Some types have no health at all (missiles: max_health 0, destroyed by use, not by damage).
  // Show no health line for them rather than a meaningless "0 / 0" (founder, 2026-12-14: "if it
  // doesn't have health, it should [not] show any rather than make a fake one up").
  if (stats.max_health > 0) {
    const full = pooledMaxHealth(groupSize, stats.max_health);
    rows.push(health === undefined ? ['Max health', full] : ['Health', `${health} / ${full}`]);
  }
  return (
    <dl style={st.list}>
      {rows.map(([name, value], i) => (
        <div key={name} style={i % 2 === 0 ? { ...st.row, ...st.shaded } : st.row}>
          <dt style={st.name}>{name}</dt>
          <dd style={st.value}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/*
 * Founder, 2026-12-14: "kinda hard to read since the number is so far away from its label and
 * nothing to help the eye follow it". So: a narrower list (the numbers sit closer to their names),
 * every other line shaded so the eye can follow a line across, and the numbers lined up in one
 * column. The shading is translucent white, so it reads on any row background, a selected row's
 * included.
 */
const st: Record<string, React.CSSProperties> = {
  list: { margin: 0, width: '150px' },
  row: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '10px', padding: '1px 6px', borderRadius: '3px', fontSize: '0.75rem', lineHeight: 1.45 },
  shaded: { background: 'rgba(255, 255, 255, 0.06)' },
  // #aaa on the card's #121212 (or a shaded line over it) stays well above WCAG AA's 4.5:1.
  name: { color: '#aaa', whiteSpace: 'nowrap' },
  value: { margin: 0, color: '#e0e0e0', fontWeight: 700, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', textAlign: 'right' },
  missing: { fontSize: '0.75rem', color: '#aaa' },
};
