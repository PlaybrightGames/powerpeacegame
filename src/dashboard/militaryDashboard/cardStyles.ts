import type React from 'react';

/** The shared look of the page's cards, so each section is its own card (founder, 2026-12-16). */
export const cardStyles: Record<string, React.CSSProperties> = {
  card: { backgroundColor: '#181818', color: '#e0e0e0', border: '1px solid #333', borderRadius: '10px', width: '100%', boxSizing: 'border-box', overflow: 'visible' },
  head: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', padding: '12px 16px 10px' },
  titleRow: { display: 'flex', alignItems: 'center', gap: '8px' },
  tip: { margin: 0, lineHeight: 1.45 },
  title: { margin: 0, fontSize: '1rem', fontWeight: 600, color: '#e0e0e0' },
  count: { fontSize: '0.85rem', color: '#aaa' },
  hint: { margin: 0, padding: '0 16px 10px', fontSize: '0.8rem', color: '#aaa', lineHeight: 1.4 },
  note: { margin: 0, padding: '0 16px 8px', fontSize: '0.8rem', color: '#ffcc80', lineHeight: 1.4 },
  list: { listStyle: 'none', margin: 0, padding: 0 },
  empty: { margin: 0, padding: '10px 16px 14px', fontSize: '0.85rem', color: '#aaa', borderTop: '1px solid #262626' },
  status: { padding: '0 16px' },
};
