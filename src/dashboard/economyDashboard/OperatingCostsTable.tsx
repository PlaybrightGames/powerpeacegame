import { useGameData } from '../../GameContext';
import '../../styles/economyStyles.css';
import { InfoTooltip } from '../InfoTooltip';
import { operatingCosts } from '../../lib/operatingCosts';

const formatCurrency = (value: number | undefined | null) => (value ?? 0).toLocaleString(undefined);

export function OperatingCostsTable() {
  const { facilities, units, facilityTypes, unitTypes } = useGameData();

  // What the interval update bills (process_treasury_debt): every active facility, and every active
  // unit once per member of a group — Troops #3 ×4 pays four Troops' upkeep (R2-7; review fix
  // 2026-12-16: this card used to charge a group once).
  const { units: unitsTotal, facilities: facilitiesTotal, total } = operatingCosts(
    units ?? [],
    facilities ?? [],
    unitTypes ?? [],
    facilityTypes ?? [],
  );

  return ( 
    <div> 
      {/* Set apart from the resource table above it, which it used to blend into (founder,
          2026-12-26: "make the operating cost title more obvious"). */}
      <div className="costs-title-row">
        <h3 className="costs-title">Operating Costs</h3>

        <InfoTooltip label="About operating costs" maxWidth={420}>
                  <p>
                    You pay Operating Costs from your Treasury <span style={{color: 'AccentColor'}}>each interval. </span>
                     Facilities and Units make up your total Operating Costs.
                  </p>
                  <p>
                    If you don't have enough in your Treasury, your nation will go into debt!
                  </p>
        </InfoTooltip>
      </div>

      <div className="settlement-card costs-summary-card"> 
        {/* Each label stays with its number; on a narrow card (a phone) the three stack instead of
            running off the right edge, where the card's overflow hid the Total (founder, 2026-12-25). */}
        <div className="costs-row">
          <span className="cost-pair">
            <span>Units:</span>
            <span style={{color: '#ff5252'}}>${formatCurrency(unitsTotal)}</span>
          </span>
          <div className="divider-v"></div>
          <span className="cost-pair">
            <span>Facilities:</span>
            <span style={{color: '#ff5252'}}>${formatCurrency(facilitiesTotal)}</span>
          </span>
          <div className="divider-v"></div>
          <span className="cost-pair">
            <span>Total:</span>
            <span style={{fontWeight: 'bold', color: '#ff5252', fontSize: '1rem'}}>${formatCurrency(total)}</span>
          </span>
        </div>
      </div> 
    </div> 
  ); 
}