/**
 * The universal loss rebate — the locked generosity mechanic.
 *
 * Locked rules under test:
 *  - 20 plays = one block; the meter counts across BOTH machines (BJ rounds
 *    and JoB hands share one counter).
 *  - Block net loss → refund floor(25% × |loss|) in credits.
 *  - Refunds never expire and persist across sessions (serialization).
 */
import { describe, it, expect } from 'vitest';
import {
  BLOCK_SIZE,
  REFUND_RATE,
  makeRebateState,
  recordPlay,
  serializeRebate,
  deserializeRebate,
} from '../src/core/rebate';

describe('rebate constants', () => {
  it('lock the meter size and refund rate', () => {
    expect(BLOCK_SIZE).toBe(20);
    expect(REFUND_RATE).toBe(0.25);
  });
});

describe('block accounting', () => {
  it('does not settle before the 20th play', () => {
    const s = makeRebateState();
    for (let i = 0; i < BLOCK_SIZE - 1; i++) {
      const r = recordPlay(s, -5);
      expect(r.blockEnded).toBe(false);
      expect(r.refund).toBe(0);
    }
    expect(s.blockPlays).toBe(BLOCK_SIZE - 1);
    expect(s.blockNet).toBe(-95);
  });

  it('the 20th play closes the block and refunds 25% of the loss', () => {
    const s = makeRebateState();
    for (let i = 0; i < BLOCK_SIZE - 1; i++) recordPlay(s, -5);
    const last = recordPlay(s, -5); // blockNet = −100
    expect(last.blockEnded).toBe(true);
    expect(last.refund).toBe(25); // floor(100 × 0.25)
    expect(s.blockPlays).toBe(0); // meter resets
    expect(s.blockNet).toBe(0);
    expect(s.blocksCompleted).toBe(1);
    expect(s.lifetimeRefunded).toBe(25);
  });

  it('a winning block refunds nothing', () => {
    const s = makeRebateState();
    let last = null;
    for (let i = 0; i < BLOCK_SIZE; i++) last = recordPlay(s, +5);
    expect(last!.blockEnded).toBe(true);
    expect(last!.refund).toBe(0);
    expect(s.blocksCompleted).toBe(1);
    expect(s.lifetimeRefunded).toBe(0);
  });

  it('a break-even block refunds nothing', () => {
    const s = makeRebateState();
    for (let i = 0; i < 10; i++) recordPlay(s, -5);
    const last = recordPlay(s, +50); // ends at exactly 0
    expect(last.refund).toBe(0);
  });

  it('rounds the refund DOWN to whole credits (house-friendly)', () => {
    const s = makeRebateState();
    for (let i = 0; i < 19; i++) recordPlay(s, 0);
    const r = recordPlay(s, -101); // floor(101 × 0.25) = floor(25.25) = 25
    expect(r.refund).toBe(25);

    const s2 = makeRebateState();
    for (let i = 0; i < 19; i++) recordPlay(s2, 0);
    const r2 = recordPlay(s2, -99); // floor(24.75) = 24
    expect(r2.refund).toBe(24);
  });

  it('lifetime refunds accumulate across blocks', () => {
    const s = makeRebateState();
    for (let b = 0; b < 3; b++) {
      for (let i = 0; i < BLOCK_SIZE; i++) recordPlay(s, -10); // −200/block → 50 refund
    }
    expect(s.blocksCompleted).toBe(3);
    expect(s.lifetimeRefunded).toBe(150);
  });
});

describe('cross-machine accumulation', () => {
  it('BJ rounds and JoB hands share one meter', () => {
    const s = makeRebateState();
    // 10 blackjack rounds losing 5 each, then 10 JoB hands netting +2 each:
    // blockNet = −50 + 20 = −30 → refund floor(7.5) = 7.
    let last = null;
    for (let i = 0; i < 10; i++) last = recordPlay(s, -5);
    expect(last!.blockEnded).toBe(false);
    for (let i = 0; i < 9; i++) last = recordPlay(s, +2);
    const twentieth = recordPlay(s, +2);
    expect(twentieth.blockEnded).toBe(true);
    expect(twentieth.refund).toBe(7);
    expect(s.blocksCompleted).toBe(1);
  });
});

describe('persistence (localStorage round-trip)', () => {
  it('survives serialize → deserialize mid-block', () => {
    const s = makeRebateState();
    for (let i = 0; i < 13; i++) recordPlay(s, -3);
    s.lifetimeRefunded = 42; // e.g. from a cash-out in between
    const restored = deserializeRebate(serializeRebate(s));
    expect(restored).toEqual({ blockPlays: 13, blockNet: -39, lifetimeRefunded: 42, blocksCompleted: 0 });
    // the restored meter keeps counting where it left off
    for (let i = 0; i < 7; i++) recordPlay(restored, -1); // −39 −7 = −46 → refund 11
    expect(restored.blocksCompleted).toBe(1);
    expect(restored.lifetimeRefunded).toBe(53);
  });

  it('corrupt or partial JSON falls back to a fresh meter', () => {
    expect(deserializeRebate('not json')).toEqual(makeRebateState());
    expect(deserializeRebate('{"blockPlays": 5}')).toEqual(makeRebateState());
    expect(deserializeRebate('null')).toEqual(makeRebateState());
  });
});