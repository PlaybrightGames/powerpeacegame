import { useGameData } from '../../GameContext';
import { OWN_ROW_BACKGROUND, chosenColorsFrom, nationColor } from '../../lib/nationPalette';
import { InfoTooltip } from '../InfoTooltip';
import '../../styles/adminStyles.css';

/**
 * Every active nation, ranked by points, with yours picked out.
 *
 * Scores arrive from the `nation_scores` view (20261207170000), which sums `game_feed.point_value`
 * per nation. That view is the only thing on the board that crosses nation lines, which is why the
 * leaderboard can rank anyone at all — see the migration for the reasoning.
 *
 * `.filter` BEFORE `.sort`, and that order is load-bearing rather than stylistic. `nationScores`
 * is React state owned by `GameProvider`, and `Array.prototype.sort` reorders IN PLACE: sorting it
 * first mutated the provider's own state array, which any other consumer would then see reordered
 * underneath it. `.filter` returns a fresh array, so sorting its result cannot touch state.
 *
 * The `|| a.id.localeCompare(b.id)` tie-break makes the order of two nations on equal points
 * DETERMINISTIC. Without it the comparator returns 0 and their relative order is unspecified, so
 * they can swap places between refetches and visibly flicker.
 *
 * This is now the only consumer of `nationScores`. The board used to rank nations too, to caption
 * each planet with its "owner"; both the caption and the ranking were removed on 2026-12-09 —
 * see `src/lib/boardLayout.ts` for why.
 */
export function Leaderboard() {
  const { nationScores, nation } = useGameData();
  // Each nation in the colour the host gave it (else its default) — the same colour its pieces are.
  const chosen = chosenColorsFrom(nationScores);
  const filtered = nationScores
    .filter(n => n.isactive)
    .sort((a, b) => b.total_points - a.total_points || a.id.localeCompare(b.id));

  return (
    <div className="admin-notification-container" style={{ backgroundColor: '#111', width: '100%' }}>
      <div className="admin-notification-header">
        <span className="admin-notification-title">Leaderboard</span>
        <InfoTooltip label="About the leaderboard">
          The top nations across all planets in the game.
        </InfoTooltip>
      </div>
      <div className="admin-notification-body">
        {filtered.length === 0 ? (
          <div className="admin-notification-empty">No scores found</div>
        ) : (
          filtered.map((n, index) => (
            <div
              key={n.id}
              style={{ display: 'flex', justifyContent: 'space-between', flexDirection: 'row', alignItems: 'center', borderColor: (n.id == nation?.id && 'green') || '', backgroundColor: (n.id == nation?.id && OWN_ROW_BACKGROUND) || '' }}
              className="admin-notification-item"
            >
              <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                <span style={{ width: '15px', textAlign: 'center', fontWeight: 'bold', backgroundColor: (index + 1) == 1 ? 'darkgoldenrod' : (index + 1) == 2 ? 'silver' : (index + 1) == 3 ? 'brown' : 'darkslategray', borderRadius: '20px', padding: '5px' }}>{index + 1}</span>
                <span style={{ color: nationColor(n.id, chosen), fontWeight: 'bold', fontStyle: 'italic' }}>Nation {n.id} {(n.id == nation?.id) && '(You)'}</span>
              </div>
              <span style={{ fontWeight: 'bold' }}> {n.total_points} Points</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
