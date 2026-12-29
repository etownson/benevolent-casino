/**
 * Jacks or Better — paytable math, Wizard simple-strategy spot checks, and
 * deterministic fixed-seed pins.
 *
 * The pins below are EXACT integers produced by `npx tsx sim/pins.ts`
 * (seeded mulberry32, fixed hand counts, integer credit arithmetic). They
 * reproduce byte-for-byte on any machine and fail on ANY change to the
 * classifier, strategy, engine, payout tables, or RNG. If a change is
 * deliberate, regenerate with sim/pins.ts and re-check against
 * `npm run verify` (statistical bands) before re-pinning.
 *
 * Note on the 9/6 pin: 98.08% at 200k hands is ~1.4σ below the Wizard
 * 99.459% — that seed drew no royal flushes (each miss costs ~1.6pp at this
 * N). The exact pin is the regression anchor; the Wizard-value band lives in
 * sim/verify.ts at N=1M where royal noise is ~±0.4pp.
 */
import { describe, it, expect } from 'vitest';
import { mulberry32 } from '../src/core/rng';
import { JOB_9_6, JOB_12_9, JOB_BENEVOLENT, payoutFor, PayTable, HandRank } from '../src/core/videopoker/types';
import { makeState, playHandAuto } from '../src/core/videopoker/engine';
import { recommendHolds, describeHold } from '../src/core/videopoker/strategy';
import { c } from './helpers';

const BET = 5;

/** Sorted copy — hold indices are order-insensitive for our assertions. */
const s = (xs: number[]) => [...xs].sort((a, b) => a - b);

describe('payoutFor', () => {
  it('Benevolent launch table pays the boosted schedule per coin', () => {
    const linear: Array<[HandRank, number]> = [
      ['pairJacksOrBetter', 1],
      ['twoPair', 3],
      ['threeKind', 4],
      ['straight', 5],
      ['flush', 9],
      ['fullHouse', 12],
      ['fourKind', 25],
      ['straightFlush', 50],
    ];
    for (const [hand, perCoin] of linear) {
      for (const coins of [1, 2, 3, 4, 5]) {
        expect(payoutFor(JOB_BENEVOLENT, hand, coins), `${hand} @ ${coins}`).toBe(perCoin * coins);
      }
    }
    expect(payoutFor(JOB_BENEVOLENT, 'highCard', 5)).toBe(0);
  });

  it('royal flush: 250×/coin for 1–4 coins, boosted to 800×/coin at max coins', () => {
    for (const table of [JOB_BENEVOLENT, JOB_12_9, JOB_9_6]) {
      expect(payoutFor(table, 'royalFlush', 1)).toBe(250);
      expect(payoutFor(table, 'royalFlush', 2)).toBe(500);
      expect(payoutFor(table, 'royalFlush', 3)).toBe(750);
      expect(payoutFor(table, 'royalFlush', 4)).toBe(1000);
      expect(payoutFor(table, 'royalFlush', 5)).toBe(4000); // 800/coin × 5
    }
  });

  it('9/6 reference table differs from Benevolent on twoPair/trips/straight/flush/fullHouse', () => {
    expect(payoutFor(JOB_9_6, 'twoPair', 1)).toBe(2);
    expect(payoutFor(JOB_BENEVOLENT, 'twoPair', 1)).toBe(3);
    expect(payoutFor(JOB_9_6, 'threeKind', 1)).toBe(3);
    expect(payoutFor(JOB_BENEVOLENT, 'threeKind', 1)).toBe(4);
    expect(payoutFor(JOB_9_6, 'straight', 1)).toBe(4);
    expect(payoutFor(JOB_BENEVOLENT, 'straight', 1)).toBe(5);
    expect(payoutFor(JOB_9_6, 'flush', 1)).toBe(6);
    expect(payoutFor(JOB_BENEVOLENT, 'flush', 1)).toBe(9);
    expect(payoutFor(JOB_9_6, 'fullHouse', 1)).toBe(9);
    expect(payoutFor(JOB_BENEVOLENT, 'fullHouse', 1)).toBe(12);
  });
});

describe('Wizard simple strategy — rule spot checks', () => {
  it('rule 1: dealt royal / SF / quads / full house stand pat', () => {
    expect(recommendHolds([c(14, 3), c(13, 3), c(12, 3), c(11, 3), c(10, 3)])).toEqual([0, 1, 2, 3, 4]);
    expect(recommendHolds([c(5, 3), c(6, 3), c(7, 3), c(8, 3), c(9, 3)])).toEqual([0, 1, 2, 3, 4]);
    expect(recommendHolds([c(7, 0), c(7, 1), c(7, 2), c(7, 3), c(2, 0)])).toEqual([0, 1, 2, 3, 4]);
    // regression: full house was once missing from rule 1
    expect(recommendHolds([c(7, 0), c(7, 1), c(7, 2), c(2, 3), c(2, 0)])).toEqual([0, 1, 2, 3, 4]);
  });

  it('rule 2: 4 to a royal holds the four', () => {
    expect(recommendHolds([c(10, 3), c(11, 3), c(12, 3), c(13, 3), c(2, 0)])).toEqual([0, 1, 2, 3]);
    // even when a 5th royal-rank card exists in another suit
    expect(recommendHolds([c(10, 3), c(11, 3), c(12, 3), c(13, 3), c(14, 0)])).toEqual([0, 1, 2, 3]);
    // A-K-Q-J suited + off card: still 4-to-a-royal (a dealt royal is rule 1)
    expect(recommendHolds([c(14, 3), c(13, 3), c(12, 3), c(11, 3), c(2, 0)])).toEqual([0, 1, 2, 3]);
  });

  it('rule 3: dealt straight / flush stand pat; trips keep ONLY the trips', () => {
    expect(recommendHolds([c(5, 0), c(6, 1), c(7, 2), c(8, 3), c(9, 0)])).toEqual([0, 1, 2, 3, 4]);
    expect(recommendHolds([c(14, 1), c(13, 1), c(9, 1), c(6, 1), c(2, 1)])).toEqual([0, 1, 2, 3, 4]);
    // regression: trips once held all five; the chart says draw two
    expect(s(recommendHolds([c(7, 3), c(7, 2), c(7, 1), c(2, 0), c(5, 1)]))).toEqual([0, 1, 2]);
  });

  it('rule 4: 4 to a straight flush holds the four', () => {
    expect(recommendHolds([c(5, 3), c(6, 3), c(7, 3), c(8, 3), c(13, 0)])).toEqual([0, 1, 2, 3]);
    // wheel window (A-2-3-4) counts
    expect(s(recommendHolds([c(14, 2), c(2, 2), c(3, 2), c(4, 2), c(9, 0)]))).toEqual([0, 1, 2, 3]);
  });

  it('rule 5: two pair holds both pairs (kicker discarded)', () => {
    expect(s(recommendHolds([c(11, 3), c(11, 2), c(4, 0), c(4, 1), c(14, 3)]))).toEqual([0, 1, 2, 3]);
  });

  it('rule 6: high pair holds the pair', () => {
    expect(s(recommendHolds([c(12, 0), c(12, 1), c(2, 3), c(5, 2), c(8, 0)]))).toEqual([0, 1]);
  });

  it('rule 7: 3 to a royal holds the three', () => {
    expect(recommendHolds([c(14, 3), c(13, 3), c(12, 3), c(5, 2), c(2, 1)])).toEqual([0, 1, 2]);
  });

  it('rule 8: 4 to a flush holds the four', () => {
    expect(recommendHolds([c(14, 3), c(13, 3), c(5, 3), c(8, 3), c(2, 2)])).toEqual([0, 1, 2, 3]);
  });

  it('rule 9: low pair beats scattered high cards', () => {
    expect(s(recommendHolds([c(5, 3), c(5, 2), c(14, 0), c(13, 1), c(2, 3)]))).toEqual([0, 1]);
  });

  it('rule 10: 4 to an outside straight holds the four', () => {
    expect(recommendHolds([c(5, 3), c(6, 2), c(7, 1), c(8, 0), c(2, 3)])).toEqual([0, 1, 2, 3]);
  });

  it('gutshot (4 to an inside straight) is never drawn — falls through', () => {
    // 4-5-6-8 needs only the 7: no rule claims it, no high cards → discard all.
    expect(recommendHolds([c(4, 3), c(5, 2), c(6, 1), c(8, 0), c(2, 3)])).toEqual([]);
  });

  it('rule 11: 2 suited high cards hold those two', () => {
    expect(recommendHolds([c(13, 3), c(12, 3), c(2, 0), c(5, 1), c(8, 2)])).toEqual([0, 1]);
  });

  it('rule 12: 3 to a straight flush holds the three', () => {
    expect(recommendHolds([c(5, 3), c(6, 3), c(7, 3), c(2, 2), c(9, 1)])).toEqual([0, 1, 2]);
  });

  it('rule 13: 3 unsuited high cards → keep the lowest two', () => {
    // K♠ Q♦ J♣: keep J,Q (lowest two of K,Q,J)
    expect(s(recommendHolds([c(13, 3), c(12, 1), c(11, 0), c(2, 2), c(4, 3)]))).toEqual([1, 2]);
    // exactly two unsuited highs → keep both
    expect(s(recommendHolds([c(13, 3), c(12, 1), c(2, 0), c(5, 2), c(8, 3)]))).toEqual([0, 1]);
  });

  it('rule 14: suited 10/J, 10/Q, 10/K hold the pair', () => {
    expect(recommendHolds([c(10, 3), c(11, 3), c(2, 0), c(5, 1), c(8, 2)])).toEqual([0, 1]);
    expect(recommendHolds([c(10, 0), c(13, 0), c(2, 1), c(5, 2), c(8, 3)])).toEqual([0, 1]);
  });

  it('rule 15: a single high card is held', () => {
    expect(recommendHolds([c(13, 3), c(2, 0), c(5, 1), c(8, 2), c(9, 3)])).toEqual([0]);
  });

  it('rule 16: nothing → discard everything', () => {
    expect(recommendHolds([c(2, 0), c(5, 1), c(8, 2), c(9, 3), c(3, 3)])).toEqual([]);
  });
});

describe('describeHold (advisor labels)', () => {
  it('names the matched pattern', () => {
    expect(describeHold([c(7, 3), c(7, 2), c(7, 1), c(2, 0), c(5, 1)])).toBe('Three of a kind');
    expect(describeHold([c(10, 3), c(11, 3), c(12, 3), c(13, 3), c(2, 0)])).toBe('4 to a royal flush');
    expect(describeHold([c(5, 3), c(5, 2), c(14, 0), c(13, 1), c(2, 3)])).toBe('Low pair');
    expect(describeHold([c(12, 0), c(12, 1), c(2, 3), c(5, 2), c(8, 0)])).toBe('High pair');
    expect(describeHold([c(2, 0), c(5, 1), c(8, 2), c(9, 3), c(3, 3)])).toBe('Discard everything');
  });

  it('labels two pair (regression: was mislabeled "1 high card")', () => {
    // The exact hand from the bug report: 3♣ 10♠ 5♣ 3♦ 5♥ → hold 5♣ 5♥ 3♣ 3♦.
    expect(describeHold([c(3, 0), c(10, 3), c(5, 0), c(3, 1), c(5, 2)])).toBe('Two pair');
    expect(describeHold([c(4, 0), c(9, 1), c(4, 2), c(9, 3), c(2, 1)])).toBe('Two pair');
  });

  it('labels suited 10/face card (regression: was mislabeled "2 high cards")', () => {
    expect(describeHold([c(10, 0), c(13, 0), c(2, 1), c(5, 2), c(8, 3)])).toBe('Suited 10/face card');
    expect(describeHold([c(11, 3), c(10, 3), c(2, 0), c(5, 1), c(8, 2)])).toBe('Suited 10/face card');
  });
});

// --- Deterministic pins (regenerate: npx tsx sim/pins.ts) --------------------

function runPin(table: PayTable, n: number, seed: number): number {
  const rng = mulberry32(seed);
  const state = makeState(table);
  let totalNet = 0;
  for (let i = 0; i < n; i++) {
    totalNet += playHandAuto(state, BET, rng, recommendHolds).net;
  }
  return totalNet;
}

describe('fixed-seed pins — perfect play (Wizard simple strategy)', () => {
  it(
    '9/6 @ 200k hands, seed 20261227 → totalNet −19225 (return 98.0775%)',
    () => {
      const net = runPin(JOB_9_6, 200_000, 20261227);
      expect(net).toBe(-19225);
      const ret = net / (200_000 * BET) + 1;
      expect(ret * 100).toBeCloseTo(98.0775, 4);
    },
    120_000,
  );

  it(
    'Benevolent JoB @ 200k hands, seed 20261227 → totalNet +262350 (return 126.235%)',
    () => {
      const net = runPin(JOB_BENEVOLENT, 200_000, 20261227);
      expect(net).toBe(262350);
      const ret = net / (200_000 * BET) + 1;
      expect(ret * 100).toBeCloseTo(126.235, 4);
    },
    120_000,
  );

  it('Benevolent JoB is strongly positive-EV on the same deals where 9/6 loses', () => {
    const n96 = runPin(JOB_9_6, 50_000, 20261227);
    const nBen = runPin(JOB_BENEVOLENT, 50_000, 20261227);
    expect(nBen).toBeGreaterThan(n96);
    expect(nBen).toBeGreaterThan(0);
  });
});