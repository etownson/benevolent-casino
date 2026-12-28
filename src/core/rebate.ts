/**
 * Benevolent loss rebate — the universal meter.
 *
 * Locked rules:
 *  - Every 20 plays forms one block. The meter counts across ALL machines
 *    (blackjack rounds and video poker hands share one counter).
 *  - If the block's net is a loss, the house refunds 25% of the loss in
 *    machine credits.
 *  - Refunded credits are usable on any machine, never expire, and the meter
 *    persists across sessions and cash-outs.
 *
 * A "play" is one blackjack round (net includes all split hands + insurance)
 * or one video poker hand (net = payout − coins).
 */

export const BLOCK_SIZE = 20;
export const REFUND_RATE = 0.25;

export interface RebateState {
  /** Plays accumulated in the current block (0..BLOCK_SIZE-1 before settle). */
  blockPlays: number;
  /** Net result accumulated in the current block (negative = losing). */
  blockNet: number;
  /** Lifetime credits refunded by the rebate. */
  lifetimeRefunded: number;
  /** Lifetime completed blocks. */
  blocksCompleted: number;
}

export function makeRebateState(): RebateState {
  return { blockPlays: 0, blockNet: 0, lifetimeRefunded: 0, blocksCompleted: 0 };
}

export interface PlayRecorded {
  /** True when this play completed a block. */
  blockEnded: boolean;
  /** The play's own net (negative = loss). */
  net: number;
  /** Running block net AFTER this play. */
  blockNet: number;
  /** Credits refunded if the block ended in a loss (0 otherwise). */
  refund: number;
}

/**
 * Record one play. Returns refund info when the 20th play closes a block.
 * Refund = floor(25% × |block loss|) — integer credits, house-friendly rounding.
 */
export function recordPlay(state: RebateState, net: number): PlayRecorded {
  state.blockPlays += 1;
  state.blockNet += net;

  if (state.blockPlays < BLOCK_SIZE) {
    return { blockEnded: false, net, blockNet: state.blockNet, refund: 0 };
  }

  // Block complete.
  const loss = state.blockNet < 0 ? -state.blockNet : 0;
  const refund = Math.floor(loss * REFUND_RATE);
  state.blockPlays = 0;
  state.blockNet = 0;
  state.blocksCompleted += 1;
  if (refund > 0) state.lifetimeRefunded += refund;

  return { blockEnded: true, net, blockNet: 0, refund };
}

/** Serialization for localStorage. */
export function serializeRebate(state: RebateState): string {
  return JSON.stringify(state);
}

export function deserializeRebate(json: string): RebateState {
  try {
    const parsed = JSON.parse(json);
    if (
      typeof parsed.blockPlays === 'number' &&
      typeof parsed.blockNet === 'number' &&
      typeof parsed.lifetimeRefunded === 'number' &&
      typeof parsed.blocksCompleted === 'number'
    ) {
      return parsed as RebateState;
    }
  } catch {
    // fall through to fresh state
  }
  return makeRebateState();
}
