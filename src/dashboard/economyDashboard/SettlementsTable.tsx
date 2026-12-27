import React, { useState, useRef } from 'react';
import { Facility, Settlement, ShipmentItem } from '../../types';
import { totalInTransit } from './shipmentManifest';
import { useGameData } from '../../GameContext';
import '../../styles/economyStyles.css'; 
import { negativeTextColor, resourceColors, stableTextColor } from '../../styleConstants';
import { createPortal } from 'react-dom';
import { settlementRate } from '../../lib/settlementRate';


const DISPLAY_RESOURCES = [
  'Treasury', 'Energy', 'Steel', 'Aluminum', 'Copper', 'Platinum', 
  'Titanium', 'Gold', 'Diamond', 'Uranium', 'Oxygen', 'Food', 'Water', 'Fuel'
];

const facilityStored = (facilities: Facility[], resource: string): number => {
    
  let total = 0;
  facilities.forEach(f => {
    total += f[getBackendKey(resource)]
  })

  return total
}

const settlementStored = (settlements: Settlement[], resource: string, settlement: string): number => {
    
  let total = 0;
  settlements.forEach(s => {
    if (s.name !== settlement) total += Number(s[getBackendKey(resource)]) || 0
  })

  return total
}

// Cargo lives in shipment_items now (a shipment can carry several resources), so the
// in-transit sum comes from the shared manifest helper rather than from shipment rows.
const shipmentStored = (items: readonly ShipmentItem[], resource: string): number =>
  totalInTransit(items, resource);

// Helper mapping function to convert UI display names into the new backend keys
const getBackendKey = (resourceName: string): string => {
  if (resourceName === 'Treasury') return 'Treasury'; // Preserved case format

  const compoundWords: Record<string, string> = {
    NaturalGas: 'natural_gas',
    CopperOre: 'copper_ore',
    GoldOre: 'gold_ore',
    IronOre: 'iron_ore',
    AluminumOre: 'aluminum_ore',
    TitaniumOre: 'titanium_ore',
    PlatinumOre: 'platinum_ore',
    UraniumOre: 'uranium_ore'
  };

  if (compoundWords[resourceName]) {
    return compoundWords[resourceName];
  }

  // Single word columns are now lowercase
  return resourceName.toLowerCase();
};

const getMaxHealth = (settlementType: string): number => {
  switch (settlementType) {
    case 'Capital': return 350;
    case 'City': return 250;
    case 'Town': return 150;
    default: return 100;
  }
};

const getHealthGradient = (percentage: number): string => {
  if (percentage > 60) return 'linear-gradient(90deg, #2e7d32, #4caf50)';
  if (percentage > 30) return 'linear-gradient(90deg, #ff9800, #ffeb3b)';
  return 'linear-gradient(90deg, #c62828, #ef5350)';
};

export function SettlementsTable() {
  const { settlements, shipmentItems, facilities } = useGameData();


  return (
    <section className="summary-container" style={{height: '87vh'}}>
      <header className="tab-nav" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 10px' }}>
        <h3 className="consumption-header" style={{ margin: 0 }}>
          Settlements
        </h3>
      </header>
      

      <div className="scroll-area">
        <div className="settlement-grid">
          {settlements.map((s) => {
            const currentHealth = Number(s.health) || 0;
            const maxHealth = getMaxHealth(s.settlement_type);
            const healthPercentage = Math.min(Math.max((currentHealth / maxHealth) * 100, 0), 100);

            return (
              <div key={`${s.settlement_type}-${s.type_id}`} className="settlement-card">
                <div className="settlement-title">
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    <span className="settlement-name">{s.name}</span>
                    <span className="sub-text" style={{ fontSize: '0.75rem', opacity: 0.8 }}>{s.settlement_type}</span>
                  </div>
                  {/* Shipments are made and delivered on the board only (founder, 2026-12-17). */}
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                      <span className="settlement-id">ID: {s.type_id}</span>
                  </div>
                </div>

                <div className="settlement-health-container" style={{ margin: '8px 0 12px 0' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem', marginBottom: '3px', opacity: 0.9 }}>
                    <span style={{ fontWeight: 'bold' }}>{currentHealth} / {maxHealth} HP</span>
                  </div>
                  <div style={{ width: '100%', height: '6px', backgroundColor: '#333', borderRadius: '3px', overflow: 'hidden' }}>
                    <div style={{ 
                      width: `${healthPercentage}%`, 
                      height: '100%', 
                      background: getHealthGradient(healthPercentage),
                      transition: 'width 0.4s ease, background 0.4s ease' 
                    }} />
                  </div>
                </div>

                <div className="resource-grid">

                  {DISPLAY_RESOURCES.map((res) => {
                    const backendKey = getBackendKey(res);

                    // 1. Keep them as pure numbers for the calculations down the chain
                    let reserveVal: number = 0;
                    const crVal: number = settlementRate(s, backendKey); // + unit fuel on a capital (balance 0.7)

                    if (res === 'Treasury') {
                      // Treat Treasury as 0 or map specific logic if it doesn't experience consumption
                      reserveVal = Number(s[backendKey as keyof Settlement]) || 0; 
                    } else {
                      reserveVal = Number(s[backendKey as keyof Settlement]) || 0;
                    }

                    return (
                      <StockpileFeedbackIcon 
                        key={res}
                        resource={res} 
                        stockpileAmount={reserveVal} 
                        consumptionAmount={crVal} 
                        settlement={s} 
                        settlements={settlements} 
                        facilities={facilities} 
                        shipmentItems={shipmentItems}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

    </section>
  );
}

function StockpileFeedbackIcon({ resource: r, stockpileAmount: rA, settlement: s, settlements: settlements, consumptionAmount: cA, facilities: facilities, shipmentItems: shipmentItems }: { resource: string, stockpileAmount: number, consumptionAmount: number, settlement: Settlement, settlements: Settlement[], facilities: Facility[], shipmentItems: ShipmentItem[] }) {
  const [isHovered, setIsHovered] = useState(false);
  const [tooltipStyle, setTooltipStyle] = useState<React.CSSProperties>({});
  const iconRef = useRef<HTMLDivElement>(null);

  // Cross-reference: Find the unit where global_id matches the shipment's unit_id
  const hasCR = cA > 0
  const isMeetingCR = rA >= cA
  const resourceText = <span style={{color: resourceColors[r]}}>{r}</span>
  const settlementName = <span style={{color: stableTextColor}}>{s.name}</span>

  const handleMouseEnter = () => {
    setIsHovered(true);
    if (iconRef.current) {
      const rect = iconRef.current.getBoundingClientRect();
      
      const estimatedTooltipHeight = 450; 
      const spaceBelow = window.innerHeight - rect.bottom;
  
      if (spaceBelow < estimatedTooltipHeight) {
        setTooltipStyle({
          position: 'fixed',
          // Pin the bottom of the tooltip to the top of the icon (plus a 4px gap)
          bottom: window.innerHeight - rect.top + 4, 
          right: window.innerWidth - rect.right,
          zIndex: 9999,
        });
      } else {
        setTooltipStyle({
          position: 'fixed',
          top: rect.bottom + 4, 
          right: window.innerWidth - rect.right,
          zIndex: 9999,
        });
      }
    }
  };

  return (
    <div 
      ref = {iconRef}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={() => setIsHovered(false)}
      key={r} className="settlement-resource" 
      style={{backgroundColor: rA  >= cA ? cA > 0 ? '#042415' : '#222' : cA > 0 ? '#240404' : '#222', border: 'none', height: '15px', alignItems: 'center'}}
    >
      <div style={{position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
        
        <span style={{ display: 'flex', alignItems: 'center', gap: '5px', color: resourceColors[r] || '#bb86fc', fontWeight: 'bold' }}>
          {r}:
          {cA > rA && <div>⛔️</div>}
          {cA <= rA && cA > 0 && <div>✅</div>}
        </span>

        <div style={{ display: 'flex', gap: '5px' }}>
          <span>{rA.toLocaleString()}</span>
          {
            cA > 0 && ( 
              <span>
                /
                <span style={{ color: negativeTextColor }}> {cA.toLocaleString()}</span>
              </span>
            )
          }
        </div>
      </div>

      {isHovered && hasCR && createPortal (
        <div 
          className="resource-feedback-overlay" 
          style={tooltipStyle}
        >

          <span style={{color: isMeetingCR ? '#44ff44' : '#ff4444'}}>
            {isMeetingCR ? 
              <span>✅ You have enough {resourceText} in {settlementName} to meet your upcoming consumption rate.</span>
              : 
              <span>⛔️ You DO NOT have enough {resourceText} in {settlementName} to meet your upcoming consumption rate!
              </span>}
          </span>

        {r !== 'Treasury' && rA < cA ?  
        <p> 
          Nationwide, you have:{' '}
          
          <p style={{display: 'flex', flexDirection: 'column', gap: '5px'}}>
          <div>
            • <span style={{fontWeight: 'bold', color: resourceColors[r]}}>
            {facilityStored(facilities, r).toLocaleString()} {r}
            </span>{' '}
            stored in facilities
          </div>

          <div>
            • <span style={{fontWeight: 'bold', color: resourceColors[r]}}>
              {shipmentStored(shipmentItems, r).toLocaleString()} {r}
            </span>{' '}
            moving on active shipments
          </div>

          <div>
            • <span style={{fontWeight: 'bold', color: resourceColors[r]}}>
              {settlementStored(settlements, r, s.name).toLocaleString()} {r}
            </span>{' '}
            in other settlements.
          </div>
        </p>
        </p>
         : null}  

          {rA <= cA ? 
          <div>To meet your consumption rate, you need to ship <span style={{color: negativeTextColor, fontWeight: 'bold'}}> {(cA-rA).toLocaleString()} </span> more {resourceText} into <span style={{color: stableTextColor}}>{s.name}</span> by the end of this cycle. <div/>
          </div>       
           :
           ''
        }   
        </div>,
        document.body
      )}
    </div>
  );
}