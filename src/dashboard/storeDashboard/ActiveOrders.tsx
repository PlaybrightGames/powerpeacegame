import { useMemo } from 'react';
import { useGameData } from '../../GameContext';
import { facilityNameWithType } from '../../lib/pieceNames';
import { orderProgress, orderRemaining, orderTimeLabel } from '../../lib/buildTime';
import { useGameNow } from '../useGameNow';
import '../../styles/storeStyles.css';

export function ActiveOrders() {
  const { orders, facilities } = useGameData();
  // Orders run on the game clock (20261225043318): the countdown moves with it, and a half-interval
  // build really is half an interval. An order stays listed until the server delivers it.
  const now = useGameNow((orders?.length ?? 0) > 0);

  const processingOrders = useMemo(() => {
    if (!orders || !facilities) return [];

    return orders
      .map(order => {
        const factory = facilities.find(f => f.global_id === order.facility_id);
        // A military unit ordered "Send to base" arrives dormant in that Military Base (founder's
        // rule 1). The base may have gone since; the server then delivers it unplaced instead.
        const base = order.deliver_to_base != null
          ? facilities.find(f => Number(f.global_id) === Number(order.deliver_to_base))
          : undefined;
        
        return {
          ...order,
          facilityName: factory 
            ? `${factory.facility_type} #${factory.type_id}` 
            : `Unknown Facility`,
          destination: base ? `Goes to ${facilityNameWithType(base)} when built` : null,
          remaining: orderRemaining(order, now),
          timeLabel: orderTimeLabel(order, now),
          progress: orderProgress(order, now),
        };
      })
      // Soonest to finish first.
      .sort((a, b) => a.remaining - b.remaining || a.order_id - b.order_id);
  }, [orders, facilities, now]);

  return (
    <div className="store-container sidebar-variant">
      <header className="store-header">
        Active Orders
        <span className="order-count">{processingOrders.length}</span>
      </header>

      <div className="store-body">
        {processingOrders.length === 0 ? (
          <p className="no-items">No orders in production.</p>
        ) : (
          <div className="order-list">
            {processingOrders.map((order) => (
              <div key={order.order_id} className="purchase-card active-order-card">
                <div className="order-header">
                  <span className="card-name">{order.piece_type}</span>
                  <span className="order-status-tag">{order.timeLabel}</span>
                </div>
                
                <div className="order-facility-sub">
                  At {order.facilityName}
                </div>
                {order.destination && (
                  <div className="order-facility-sub">{order.destination}</div>
                )}

                <div
                  className="order-progress-container"
                  role="progressbar"
                  aria-label={`${order.piece_type} build progress`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(order.progress * 100)}
                >
                  <div className="order-progress-bar" style={{ width: `${order.progress * 100}%` }}></div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}