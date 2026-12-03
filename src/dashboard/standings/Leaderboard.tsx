import { useGameData } from '../../GameContext';
import { nationColors } from '../../styleConstants';
import { InfoTooltip } from '../InfoTooltip';
import '../../styles/adminStyles.css';

/** Every active nation, ranked by points, with yours picked out. */
export function Leaderboard() {
  const { nationScores, nation } = useGameData();
  const filtered = nationScores
    .sort((a, b) => b.total_points - a.total_points)
    .filter(n => n.isactive);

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
              style={{ display: 'flex', justifyContent: 'space-between', flexDirection: 'row', alignItems: 'center', borderColor: (n.id == nation?.id && 'green') || '', backgroundColor: (n.id == nation?.id && 'darkgreen') || '' }}
              className="admin-notification-item"
            >
              <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                <span style={{ width: '15px', textAlign: 'center', fontWeight: 'bold', backgroundColor: (index + 1) == 1 ? 'darkgoldenrod' : (index + 1) == 2 ? 'silver' : (index + 1) == 3 ? 'brown' : 'darkslategray', borderRadius: '20px', padding: '5px' }}>{index + 1}</span>
                <span style={{ color: nationColors[n.id], fontWeight: 'bold', fontStyle: 'italic' }}>Nation {n.id} {(n.id == nation?.id) && '(You)'}</span>
              </div>
              <span style={{ fontWeight: 'bold' }}> {n.total_points} Points</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
