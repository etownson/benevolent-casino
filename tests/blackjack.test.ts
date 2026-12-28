/**
 * Benevolent Blackjack — rule mechanics, settlement math, Hi-Lo counter, and
 * deterministic fixed-seed pins.
 *
 * Crafted states: the shoe is an array popped from the END, so scenarios list
 * cards bottom→top (last element = first drawn). ≥7 cards avoid the
 * deep-penetration reshuffle (reshuffleAt = 6). Dealer totals are ≥17 so the
 * dealer never draws — every net is exact arithmetic, no RNG involved.
 *
 * Pins are EXACT values from `npx tsx sim/pins.ts`; regenerate deliberately
 * (and cross-check with `npm run verify`) if the engine changes on purpose.
 */
import { describe, it, expect } from 'vitest';
import { mulberry32 } from '../src/core/rng';
import { Card } from '../src/core/cards';
import {
  makeState,
  bindRng,
  startRound,
  act,
  legalActions,
  canDouble,
  canSplit,
  handValue,
  isBlackjack,
  dealerVisible,
  roundNet,
  playRoundAuto,
} from '../src/core/blackjack/engine';
import { basicStrategy } from '../src/core/blackjack/strategy';
import { DEFAULT_BJ_CONFIG, BlackjackState, BJHand } from '../src/core/blackjack/types';
import { HiLoCounter } from '../src/core/blackjack/count';
import { makeRebateState, recordPlay } from '../src/core/rebate';
import { c } from './helpers';

const BET = 5;
const JUNK: Card[] = [c(2, 1), c(3, 2), c(4, 3)]; // never drawn in these scenarios

function hand(cards: Card[], over: Partial<BJHand> = {}): BJHand {
  return {
    cards,
    bet: BET,
    done: false,
    doubled: false,
    fromSplit: false,
    surrendered: false,
    result: null,
    ...over,
  };
}

/** Craft a mid-round state without going through startRound. */
function craft(playerHands: BJHand[], dealerUp: Card, dealerHole: Card): BlackjackState {
  const state = makeState(DEFAULT_BJ_CONFIG);
  bindRng(state, mulberry32(1234));
  state.phase = 'player';
  state.playerHands = playerHands;
  state.activeHand = 0;
  state.dealerUp = dealerUp;
  state.dealerHole = dealerHole;
  return state;
}

/** Start a real round from a crafted shoe (bottom→top). */
function craftRound(shoeBottomToTop: Card[], bet = BET, insurance = 0, config = DEFAULT_BJ_CONFIG) {
  const state = makeState(config);
  bindRng(state, mulberry32(99));
  state.shoe = [...shoeBottomToTop];
  const info = startRound(state, bet, insurance);
  return { state, info };
}

describe('handValue', () => {
  it('computes hard/soft totals', () => {
    expect(handValue({ cards: [c(14, 0), c(13, 1)] })).toEqual({ total: 21, soft: true }); // A K
    expect(handValue({ cards: [c(14, 0), c(14, 1)] })).toEqual({ total: 12, soft: true }); // A A
    expect(handValue({ cards: [c(14, 0), c(14, 1), c(9, 2)] })).toEqual({ total: 21, soft: true }); // A A 9
    expect(handValue({ cards: [c(13, 0), c(6, 1), c(5, 2)] })).toEqual({ total: 21, soft: false }); // K 6 5 = 21 hard
    expect(handValue({ cards: [c(13, 0), c(6, 1), c(14, 3)] })).toEqual({ total: 17, soft: false }); // K 6 A: 27→17, ace demoted → hard
    expect(handValue({ cards: [c(13, 0), c(12, 1), c(11, 2)] })).toEqual({ total: 30, soft: false }); // K Q J bust
    expect(handValue({ cards: [c(2, 0), c(3, 1), c(14, 2)] })).toEqual({ total: 16, soft: true }); // 2 3 A
    expect(handValue({ cards: [c(7, 0), c(7, 1), c(7, 2)] })).toEqual({ total: 21, soft: false });
  });
});

describe('isBlackjack', () => {
  it('natural only — two cards, 21, not from a split', () => {
    expect(isBlackjack({ cards: [c(14, 0), c(13, 1)] })).toBe(true);
    expect(isBlackjack({ cards: [c(14, 0), c(13, 1)], fromSplit: true })).toBe(false);
    expect(isBlackjack({ cards: [c(7, 0), c(7, 1), c(7, 2)] })).toBe(false); // 3-card 21
    expect(isBlackjack({ cards: [c(14, 0), c(14, 1)] })).toBe(false); // A A = 12
  });
});

describe('legal actions — fresh hands', () => {
  it('offers hit/stand/double/split/surrender on a pair of 8s', () => {
    const state = craft([hand([c(8, 0), c(8, 1)])], c(10, 2), c(7, 3));
    expect(legalActions(state)).toEqual(['hit', 'stand', 'double', 'split', 'surrender']);
  });

  it('late surrender is offered on a non-pair 16', () => {
    const state = craft([hand([c(10, 0), c(6, 1)])], c(9, 2), c(7, 3));
    expect(legalActions(state)).toContain('surrender');
  });

  it('never offers surrender on a 3+ card hand (original two cards only)', () => {
    // [7♠,7♦] hit once → [7♠,7♦,2♣] = 16 vs 10. The chart surrenders a TWO-card
    // 16 vs 10, but a drawn hand has no surrender left — basic strategy must hit.
    const state = craft([hand([c(7, 0), c(7, 1), c(2, 2)])], c(10, 3), c(6, 0));
    expect(legalActions(state)).not.toContain('surrender');
    act(state, 'surrender');
    expect(state.playerHands[0].surrendered).toBe(false); // no-op
    expect(basicStrategy(state)).toBe('hit');
  });

  it('no surrender after a double (doubled hand)', () => {
    const state = craft([hand([c(8, 0), c(8, 1), c(5, 2)], { doubled: true, bet: 10 })], c(10, 2), c(7, 3));
    const acts = legalActions(state);
    expect(acts).not.toContain('surrender');
    expect(acts).not.toContain('double');
  });
});

describe('split aces — one-card rule (regression)', () => {
  // The locked rule: each split ace receives exactly one card, then is done —
  // unless that card is another ace (resplit up to 4 hands). Hit/double are
  // NEVER legal on a split ace. (An encoding bug once made this a no-op.)

  it('split ace with a non-ace: only stand is legal, hit/double are no-ops', () => {
    const state = craft([hand([c(14, 0), c(9, 1)], { fromSplit: true })], c(10, 2), c(7, 3));
    expect(legalActions(state)).toEqual(['stand']);
    expect(canDouble(state)).toBe(false);
    act(state, 'hit');
    expect(state.playerHands[0].cards).toHaveLength(2); // unchanged — no card drawn
    act(state, 'double');
    expect(state.playerHands[0].doubled).toBe(false);
  });

  it('split ace onto another ace: resplit allowed, still no hit/double', () => {
    const state = craft([hand([c(14, 0), c(14, 1)], { fromSplit: true })], c(10, 2), c(7, 3));
    expect(legalActions(state)).toEqual(['stand', 'split']);
    expect(canDouble(state)).toBe(false);
  });

  it('resplit aces stop at maxHands', () => {
    const state = craft(
      [
        hand([c(14, 0), c(14, 1)], { fromSplit: true }),
        hand([c(14, 2), c(14, 3)], { fromSplit: true, done: true }),
        hand([c(13, 0), c(13, 1)], { fromSplit: true, done: true }),
        hand([c(12, 0), c(12, 1)], { fromSplit: true, done: true }),
      ],
      c(10, 2),
      c(7, 3),
    );
    expect(canSplit(state)).toBe(false); // 4 hands already
    expect(legalActions(state)).toEqual(['stand']);
  });

  it('surrender is never offered on a split hand', () => {
    const state = craft([hand([c(8, 0), c(8, 1)], { fromSplit: true })], c(10, 2), c(7, 3));
    expect(legalActions(state)).not.toContain('surrender');
    act(state, 'surrender');
    expect(state.playerHands[0].surrendered).toBe(false); // no-op
  });
});

describe('double after split', () => {
  it('DAS: split 8s may double (but not surrender)', () => {
    const state = craft([hand([c(8, 0), c(8, 1)], { fromSplit: true })], c(10, 2), c(7, 3));
    expect(canDouble(state)).toBe(true);
    expect(legalActions(state)).toEqual(['hit', 'stand', 'double', 'split']);
  });
});

describe('canSplit — only a fresh two-card pair (regression)', () => {
  it('a 3-card hand whose first two cards match is NOT splittable', () => {
    // Reached when basic strategy hits a low pair (2,2 vs 7 → hit as hard 4):
    // the hand becomes [2♠, 2♦, 7♥]. Old bug: canSplit ignored card count and
    // act('split') would silently discard the third card.
    const state = craft([hand([c(2, 0), c(2, 1), c(7, 2)])], c(10, 3), c(6, 0));
    expect(canSplit(state)).toBe(false);
    expect(legalActions(state)).not.toContain('split');
    act(state, 'split');
    expect(state.playerHands).toHaveLength(1); // no-op — hand intact
    expect(state.playerHands[0].cards).toHaveLength(3);
  });
});

describe('split flow — split aces vs dealer 17 (crafted shoe)', () => {
  // draw order: A♠ A♥ | 10♣ 7♥ | split draws: 9♠ K♦
  const shoe: Card[] = [...JUNK, c(13, 1), c(9, 3), c(7, 2), c(10, 0), c(14, 1), c(14, 0)];

  it('each split ace gets exactly one card and stands on it', () => {
    const { state } = craftRound(shoe);
    expect(state.playerHands[0].cards).toEqual([c(14, 0), c(14, 1)]);
    act(state, 'split');
    expect(state.playerHands).toHaveLength(2);
    expect(state.playerHands[0].cards).toEqual([c(14, 0), c(9, 3)]); // A♠ + 9♠, done
    expect(state.playerHands[1].cards).toEqual([c(14, 1), c(13, 1)]); // A♥ + K♦, done
    expect(state.playerHands[0].done).toBe(true);
    expect(state.playerHands[1].done).toBe(true);
    expect(state.playerHands[0].fromSplit).toBe(true);
  });

  it('split 21s pay 1:1 (not blackjack) and beat dealer 17 → net +10', () => {
    const { state } = craftRound(shoe);
    act(state, 'split');
    expect(state.phase).toBe('settling'); // both hands auto-finished
    expect(roundNet(state)).toBe(10); // +5 per hand, NOT 2:1
    expect(state.playerHands.map((h) => h.result)).toEqual(['win', 'win']);
  });

  it('resplit aces: both aces drawn → hands stay live, then stand → lose to 17', () => {
    // draw order (array end→front): A♠ A♥ | 10♣ 7♥ | split draws: A♦ A♣
    const shoe2: Card[] = [...JUNK, c(14, 2), c(14, 3), c(7, 2), c(10, 0), c(14, 1), c(14, 0)];
    const { state } = craftRound(shoe2);
    act(state, 'split');
    expect(state.playerHands).toHaveLength(2);
    expect(state.playerHands[0].cards).toEqual([c(14, 0), c(14, 3)]); // A♠ A♦ — live
    expect(state.playerHands[0].done).toBe(false);
    expect(state.activeHand).toBe(0);
    expect(legalActions(state)).toEqual(['stand', 'split']);
    act(state, 'stand'); // hand 0 done → hand 1 active
    expect(state.activeHand).toBe(1);
    act(state, 'stand');
    expect(state.phase).toBe('settling');
    // A+A = soft 12 vs dealer 17 → both lose
    expect(roundNet(state)).toBe(-10);
    expect(state.playerHands.map((h) => h.result)).toEqual(['lose', 'lose']);
  });
});

describe('late surrender', () => {
  it('surrendering a 16 vs dealer 17 loses exactly half the bet', () => {
    // draw order: 10♠ 6♥ | 10♦ 7♠  → player 16, dealer 17 (stands)
    const shoe: Card[] = [...JUNK, c(7, 3), c(10, 1), c(6, 2), c(10, 0)];
    const { state } = craftRound(shoe);
    expect(legalActions(state)).toContain('surrender');
    act(state, 'surrender');
    expect(state.phase).toBe('settling');
    expect(roundNet(state)).toBe(-2.5);
    expect(state.playerHands[0].result).toBe('surrender');
  });
});

describe('dealer draw visibility (regression)', () => {
  it('dealer cards drawn to reach 17 are kept on state and revealed at settle', () => {
    // Reproduces the "12 loses to a dealer showing 11" report: the felt used
    // to freeze on the dealer's first two cards, hiding the hit to 17.
    // draw order (end→front): p1=Q♠ p2=2♦ | dUp=3♠ dHole=8♣ | dealer draws 6♥ → 17
    const shoe: Card[] = [...JUNK, c(6, 2), c(8, 0), c(3, 3), c(2, 1), c(12, 3)];
    const { state } = craftRound(shoe);
    expect(state.phase).toBe('player');
    expect(state.dealerDrawn).toEqual([]);
    // hole card hidden while the player acts
    expect(dealerVisible(state)).toEqual([c(3, 3)]);
    act(state, 'stand');
    expect(state.phase).toBe('settling');
    expect(state.dealerDrawn).toEqual([c(6, 2)]);
    expect(dealerVisible(state)).toEqual([c(3, 3), c(8, 0), c(6, 2)]);
    // player 12 vs dealer 17 → honest loss
    expect(state.playerHands[0].result).toBe('lose');
    expect(roundNet(state)).toBe(-5);
  });
});

describe('insurance', () => {
  it('offered when dealer shows an ace (no dealer BJ); lost insurance nets −bet', () => {
    // draw order (end→front): p1=10♠ p2=9♥ | dUp=A♠ dHole=7♦ → player 19, dealer 18
    const shoe: Card[] = [...JUNK, c(7, 1), c(14, 3), c(9, 2), c(10, 0)];
    const { state, info } = craftRound(shoe, BET, 2);
    expect(info.insuranceAvailable).toBe(true);
    expect(state.phase).toBe('player');
    // hole card hidden while the player acts
    expect(dealerVisible(state)).toEqual([c(14, 3)]);
    act(state, 'stand');
    expect(roundNet(state)).toBe(3); // +5 win − 2 insurance
  });

  it('dealer BJ with insurance in: insurance pays 2:1', () => {
    // draw order (end→front): p1=10♠ p2=9♦ | dUp=K♦ dHole=A♠ → dealer natural
    const shoe: Card[] = [...JUNK, c(14, 3), c(13, 1), c(9, 1), c(10, 0)];
    const { state, info } = craftRound(shoe, BET, 2);
    expect(info.dealerBlackjack).toBe(true);
    expect(state.phase).toBe('settling'); // peeked, settled immediately
    expect(roundNet(state)).toBe(-1); // −5 hand + 4 insurance (2×2:1)
  });

  it('player natural vs dealer natural pushes', () => {
    // draw order (end→front): p1=A♠ p2=Q♥ | dUp=K♦ dHole=A♣ → both natural
    const shoe: Card[] = [...JUNK, c(14, 2), c(13, 1), c(12, 2), c(14, 0)];
    const { state } = craftRound(shoe);
    expect(state.phase).toBe('settling');
    expect(roundNet(state)).toBe(0);
    expect(state.playerHands[0].result).toBe('push');
  });
});

describe('blackjack payout is config-driven (regression)', () => {
  // draw order (end→front): A♠ 10♣ | K♦ 7♥ → player natural, dealer 17.
  // A player natural does not auto-settle — the player stands, then payout.
  const shoe: Card[] = [...JUNK, c(7, 2), c(10, 0), c(13, 1), c(14, 0)];

  it('2:1 launch rule pays +10 on a 5-credit natural', () => {
    const { state } = craftRound(shoe);
    act(state, 'stand');
    expect(state.playerHands[0].result).toBe('blackjack');
    expect(roundNet(state)).toBe(10);
  });

  it('a 3:2 config pays +7.5 (the hardcoded-2× bug is gone)', () => {
    const { state } = craftRound(shoe, BET, 0, { ...DEFAULT_BJ_CONFIG, blackjackPays: 1.5 });
    act(state, 'stand');
    expect(roundNet(state)).toBe(7.5);
  });
});

describe('deep penetration / reshuffle', () => {
  it('reshuffles when the shoe is at or below reshuffleAt before the round', () => {
    const state = makeState(DEFAULT_BJ_CONFIG);
    bindRng(state, mulberry32(5));
    state.shoe = Array.from({ length: 6 }, (_, i) => i); // ≤ 6 → reshuffle
    startRound(state, BET, 0);
    expect(state.shoeUsed).toBe(4);
    expect(state.shoe).toHaveLength(100); // 104 − 4 dealt
  });

  it('does NOT reshuffle with 7+ cards left', () => {
    const state = makeState(DEFAULT_BJ_CONFIG);
    bindRng(state, mulberry32(5));
    state.shoe = Array.from({ length: 7 }, (_, i) => i);
    startRound(state, BET, 0);
    expect(state.shoe).toHaveLength(3);
    expect(state.shoeUsed).toBe(4);
  });
});

describe('Hi-Lo counter', () => {
  it('tracks running and true count', () => {
    const counter = new HiLoCounter();
    expect(counter.add(c(5, 0))).toBe(1); // 5 → +1
    expect(counter.add(c(8, 1))).toBe(1); // 8 → 0
    expect(counter.add(c(14, 2))).toBe(0); // A → −1
    expect(counter.add(c(10, 3))).toBe(-1); // 10 → −1
    expect(counter.seen).toBe(4);
    expect(counter.trueCount(2)).toBe(-0.5);
  });
});

// --- Deterministic pins (regenerate: npx tsx sim/pins.ts) --------------------

function bjPin(n: number, seed: number, pays: number, errorRate = 0, withRebate = false) {
  const rng = mulberry32(seed);
  const config = { ...DEFAULT_BJ_CONFIG, blackjackPays: pays };
  const state = makeState(config, rng);
  const rebate = makeRebateState();
  let totalNet = 0;
  let totalRefunded = 0;
  for (let i = 0; i < n; i++) {
    startRound(state, BET, 0);
    let net: number;
    if (errorRate > 0 && rng() < errorRate) {
      const rec = basicStrategy(state);
      const alts = legalActions(state).filter((a) => a !== rec);
      net = playRoundAuto(state, () => (alts.length ? alts[Math.floor(rng() * alts.length)] : rec)).net;
    } else {
      net = playRoundAuto(state, basicStrategy).net;
    }
    totalNet += net;
    if (withRebate) totalRefunded += recordPlay(rebate, net).refund;
  }
  return { totalNet, totalRefunded, evPct: (totalNet / (n * BET)) * 100, rebateEvPct: ((totalNet + totalRefunded) / (n * BET)) * 100 };
}

describe('fixed-seed pins — basic strategy', () => {
  it(
    '2:1 launch rule @ 100k rounds, seed 20261228 → totalNet +11960 (+2.3920%/hand)',
    () => {
      const r = bjPin(100_000, 20261228, 2);
      expect(r.totalNet).toBe(11960);
      expect(r.evPct).toBeCloseTo(2.392, 4);
    },
    120_000,
  );

  it(
    '3:2 control @ 100k rounds, seed 20261228 → totalNet +285 (+0.0570%/hand)',
    () => {
      const r = bjPin(100_000, 20261228, 1.5);
      expect(r.totalNet).toBe(285);
      expect(r.evPct).toBeCloseTo(0.057, 4);
    },
    120_000,
  );

  it(
    '10%-error play + rebate @ 100k rounds, seed 20261229 → −23415 / refunded 15499',
    () => {
      const r = bjPin(100_000, 20261229, 2, 0.1, true);
      expect(r.totalNet).toBe(-23415);
      expect(r.totalRefunded).toBe(15499);
      expect(r.evPct).toBeCloseTo(-4.683, 4);
      expect(r.rebateEvPct).toBeCloseTo(-1.5832, 4);
    },
    120_000,
  );
});

describe('2:1 − 3:2 delta is the natural-bonus, exactly', () => {
  it(
    'same seed → identical deals → delta = 0.5 × P(player natural, dealer not) ≈ +2.29pp',
    () => {
      // Exact combinatorial value (2 decks): 0.5 × (0.047797 − 0.002014) = 2.289pp.
      // At N=20k the sampling SE is ≈0.074pp → ±5σ band (1.9, 2.7).
      const N = 20_000;
      const run = (pays: number) => {
        const rng = mulberry32(424242);
        const state = makeState({ ...DEFAULT_BJ_CONFIG, blackjackPays: pays }, rng);
        let net = 0;
        for (let i = 0; i < N; i++) {
          startRound(state, BET, 0);
          net += playRoundAuto(state, basicStrategy).net;
        }
        return (net / (N * BET)) * 100;
      };
      const delta = run(2) - run(1.5);
      expect(delta).toBeGreaterThan(1.9);
      expect(delta).toBeLessThan(2.7);
    },
    120_000,
  );
});