/**
 * Tournament Jacks or Better — the two-player, duplicate-deck variant.
 *
 * Differences from the solo machine (src/core/videopoker/engine.ts), which
 * stays locked and untouched:
 *  - ONE randomized 52-card deck is generated per hand and duplicated so each
 *    player is dealt from an identical copy of that deck (drawn pop()-style).
 *  - Both players receive the exact same 5 initial cards, choose holds
 *    simultaneously, then confirm; on settlement each player draws replacement
 *    cards from their own duplicate deck.
 *  - Payouts use the locked 12/9 table via the shared pure helpers
 *    (classify + payoutFor), so the math is identical to the solo machine.
 *
 * Pure and deterministic given the deck it is handed — no RNG inside.
 */
import { Card, freshDeck } from '../../src/core/cards';
import { shuffle } from '../../src/core/rng';
import { autoHoldPayingHand, classify } from '../../src/core/videopoker/classify';
import { JOB_BENEVOLENT, payoutFor } from '../../src/core/videopoker/types';
import { TJOBResult, TJOBState } from './types';

/** Draw the next card for player `p` from their duplicate deck; refill only if
 *  the deck somehow runs out (5 initial + up to 5 draws can never exhaust 52). */
function drawCard(st: TJOBState, p: 0 | 1): Card {
  if (st.decks[p].length === 0) st.decks[p] = shuffle(freshDeck(), Math.random);
  return st.decks[p].pop()!;
}

const NO_HOLD = [false, false, false, false, false];

/** Deal five cards to each player from identical copies of one shuffled deck. */
export function dealJOB(deck: Card[], coins: [number, number]): TJOBState {
  const st: TJOBState = {
    decks: [[...deck], [...deck]],
    coins,
    initial: [[], []],
    hand: [[], []],
    held: [[...NO_HOLD], [...NO_HOLD]],
    drawn: [[], []],
    phase: 'holds',
    results: null,
  };
  for (const p of [0, 1] as const) {
    for (let i = 0; i < 5; i++) st.initial[p].push(drawCard(st, p));
  }
  st.hand = [[...st.initial[0]], [...st.initial[1]]];
  const initialHold = autoHoldPayingHand(st.initial[0], JOB_BENEVOLENT);
  st.held = [[...initialHold], [...initialHold]];
  return st;
}

/** Record (but do not confirm) one player's hold selection. */
export function setHolds(st: TJOBState, p: 0 | 1, holds: boolean[]): void {
  if (st.phase !== 'holds') return;
  for (let i = 0; i < 5; i++) st.held[p][i] = !!holds[i];
}

/**
 * Draw replacements for every non-held card from each player's own duplicate
 * deck, then classify and pay both hands. Fills `results` and flips the phase
 * to 'settled'.
 */
export function settleJOB(st: TJOBState): void {
  if (st.phase === 'settled') return;
  for (const p of [0, 1] as const) {
    for (let i = 0; i < 5; i++) {
      if (!st.held[p][i]) {
        const c = drawCard(st, p);
        st.hand[p][i] = c;
        st.drawn[p].push(c);
      }
    }
  }
  const results = [0, 1].map((p) => {
    const cls = classify(st.hand[p]);
    const payout = payoutFor(JOB_BENEVOLENT, cls.hand, st.coins[p]);
    return { hand: cls.hand, payout, net: payout - st.coins[p] };
  }) as [TJOBResult, TJOBResult];
  st.results = results;
  st.phase = 'settled';
}
