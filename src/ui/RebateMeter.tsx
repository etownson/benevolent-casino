/**
 * The universal 20-play loss rebate meter. Sits in the floor header — one
 * counter across BOTH machines, exactly like a players'-club comp meter.
 */
import { BLOCK_SIZE, REFUND_RATE, RebateState } from '../core/rebate';
import { fmt } from './persist';

export default function RebateMeter({ rebate }: { rebate: RebateState }) {
  const pct = Math.round((rebate.blockPlays / BLOCK_SIZE) * 100);
  return (
    <div className="rebate" title="Every 20 plays on any machine, a losing block refunds 25% in credits.">
      <div className="rebate-title">BENEVOLENT REBATE</div>
      <div className="rebate-meter">
        <div className="rebate-fill" style={{ width: `${pct}%` }} />
        <span className="rebate-count">
          {rebate.blockPlays}/{BLOCK_SIZE}
        </span>
      </div>
      <div className="rebate-sub">
        refund {Math.round(REFUND_RATE * 100)}% of block losses
        {rebate.blockNet < 0 && <span className="rebate-losing"> · tracking −{fmt(-rebate.blockNet)}</span>}
      </div>
      {rebate.lifetimeRefunded > 0 && (
        <div className="rebate-lifetime">lifetime refunded: {fmt(rebate.lifetimeRefunded)} cr</div>
      )}
    </div>
  );
}