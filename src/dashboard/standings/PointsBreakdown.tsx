import { useGameData } from '../../GameContext';
import { additiveTextColor, negativeTextColor } from '../../styleConstants';
import { chosenColorsFrom, nationColor } from '../../lib/nationPalette';
import type { EventType } from '../../types';
import { InfoTooltip } from '../InfoTooltip';
import '../../styles/economyStyles.css';

/**
 * The events that SCORE, by their human names; the DB keys are not for players to read.
 *
 * The game logs other events too — `attack_made`, `missile_launched`, `missile_intercepted`,
 * `contract_breached`, `shipment_received` — as history for the feed. They are worth 0 points (the
 * `event_types` catalogue says so, every call logs them with `p_custom_pv = false`, and players can
 * only read that catalogue), so they are not part of anyone's score and are not listed here:
 * founder, 2026-12-24 — they showed at the bottom under their raw underscored keys.
 */
const SCORING_EVENTS: Record<string, string> = {
  'internal_shipment': 'Internal Shipments',
  'external_shipment': 'External Shipments',
  'unit_lost': 'Units Lost',
  'facility_lost': 'Facilities Lost',
  'settlement_lost': 'Settlements Lost',
  'unit_built': 'Units Built',
  'facility_built': 'Facilities Built',
  'settlement_built': 'Settlements Built',
  'cr_missed': 'Missed Consumption Rates',
  'cr_made': 'Fulfilled Consumption Rates',
  'in_debt': 'Intervals in debt',
  'industrial_index': 'Industrial Index',
  'population_index': 'Population Index',
  'land_points': 'Land Owned',
  'resource_refined': 'Resources Refined',
  'admin_decision': 'Admin Decisions',
};


/** Your nation's score, and every event type that moved it. */
export function PointsBreakdown() {
  const { eventTypes, scoreBreakdown, nation, nationScores } = useGameData();
  const grandTotal = scoreBreakdown['grand_total'] || 0;

  return (
    <div className="admin-notification-container" style={{ backgroundColor: '#111', width: '100%' }}>
      <div className="admin-notification-header">
        <span className="admin-notification-title">Nation {nation?.id || '?'} Points</span>
        <InfoTooltip label="How points are scored" maxWidth={540}>
          <div style={{marginBottom: '12px'}}>Points are the primary measure of your nation's success. You can earn or lose points in the following ways:</div>
                
                <table className="tooltip-table">
                  <thead>
                    <tr>
                      <th>Event</th>
                      <th>Description</th>
                      <th>Points</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Internal Shipment</td>
                      <td>Made & Delivered within your nation</td>
                      <td className="pos-val">+1</td>
                    </tr>
                    <tr>
                      <td>External Shipment</td>
                      <td>Delivered outside your nation</td>
                      <td className="pos-val">+3</td>
                    </tr>
                    <tr>
                      <td>Unit Lost</td>
                      <td>Military or civilian units lost</td>
                      <td className="neg-val">- Unit's Tier</td>
                    </tr>
                    <tr>
                      <td>Facility Lost</td>
                      <td>Facilities destroyed or lost</td>
                      <td className="neg-val">-4 to -10</td>
                    </tr>
                    <tr>
                      <td>Settlement Lost</td>
                      <td>Loss of towns / cities / capital</td>
                      <td className="neg-val">-10 / -20 / -30</td>
                    </tr>
                    <tr>
                      <td>Unit Built</td>
                      <td>Newly constructed units</td>
                      <td className="pos-val">+ Build Time (intervals)</td>
                    </tr>
                    <tr>
                      <td>Facility Built</td>
                      <td>Newly constructed facilities</td>
                      <td className="pos-val">+ Build Time (intervals)</td>
                    </tr>
                    <tr>
                      <td>Settlement Built</td>
                      <td>Newly founded towns / cities</td>
                      <td className="pos-val">+10 / +20</td>
                    </tr>
                    <tr>
                      <td>Missed Consumption Rate</td>
                      <td>Failed to meet settlement consumption rates</td>
                      <td className="neg-val">-3</td>
                    </tr>
                    <tr>
                      <td>Fulfilled Consumption Rate</td>
                      <td>Met settlement consumption rates</td>
                      <td className="pos-val">+1</td>
                    </tr>
                    <tr>
                      <td>Interval in Debt</td>
                      <td>Active intervals spent in treasury debt</td>
                      <td className="neg-val">-2 per interval</td>
                    </tr>
                    <tr>
                      <td>Industrial Index</td>
                      <td>Sum of all active factory tiers. Awarded each cycle.</td>
                      <td className="pos-val">+ Factory Tiers</td>
                    </tr>
                    <tr>
                      <td>Population Index</td>
                      <td>Total number of workers. Awarded each cycle.</td>
                      <td className="pos-val">+ Workers / 2</td>
                    </tr>
                    <tr>
                      <td>Land Owned</td>
                      <td>
                        Land tiles you own, plus any land tile your facilities or settlements stand on. Water and nuclear wasteland never count. A leftover
                        2 tiles count as 3; a leftover 1 does not. Awarded each cycle.
                      </td>
                      <td className="pos-val">+1 per 3 tiles</td>
                    </tr>
                    <tr>
                      <td>Resource Refined</td>
                      <td>Materials successfully refined</td>
                      <td className="pos-val">+1 per resource</td>
                    </tr>
                    <tr>
                      <td>Admin Decision</td>
                      <td>Discretionary adjustments by admin</td>
                      <td className="neutral-val">Variable</td>
                    </tr>
                  </tbody>
                </table>
        </InfoTooltip>
        </div>
        <div className='score-pill' style={{borderColor: nationColor(nation?.id ?? null, chosenColorsFrom(nationScores)), margin: '10px'}}> Total Points: {grandTotal} </div>

        <div style={{paddingTop: '10px', paddingLeft: '20px'}}>
          {eventTypes.filter((event: EventType) => event.event_type in SCORING_EVENTS).map((event: EventType) => {
              const score = scoreBreakdown[event.event_type] || 0;
              const displayName = SCORING_EVENTS[event.event_type];

              const textColor = score > 0
                ? additiveTextColor
                : (score < 0 ? negativeTextColor : 'white');

              return (
                <div key={event.event_type} style={{color: textColor, paddingBottom: '10px', fontSize: 'normal' }}>
                  {score > 0 && '+'}{score} from {displayName}
                </div>
              );
            })}
        </div>
    </div>
  );
}
