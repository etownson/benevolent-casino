/**
 * Tournament Jacks or Better — the two-player, shared-deck variant.
 *
 * Differences from the solo machine (src/core/videopoker/engine.ts), which
 * stays locked and untouched:
 *  - ONE 52-card deck per hand, shared by both players (drawn pop()-style).
 *  - Cards are dealt alternately (firstActor first) and replacement cards are
 *    drawn alternately by card index (firstActor first) — neither player gets
 *    a structural draw-order advantage.
 *  - Both players choose holds simultaneously, then confirm; the server draws
 *    and settles only once both are confirmed.
 *  - Payouts use the locked 12/9 table via the shared pure helpers
 *    (classify + payoutFor), so the math is identical to the solo machine.
 *
 * Pure and deterministic given the deck it is handed — no RNG inside.
 */
import { Card, freshDeck } from '../../src/core/cards';
import { shuffle } from '../../src/core/rng';
import { classify } from '../../src/core/videopoker/classify';
import { JOB_12_9, payoutFor } from '../../src/core/videopoker/types';
import { TJOBResult, TJOBState } from './types';

/** Draw the next card; refill with a fresh shuffle only if the deck somehow
 *  runs out (10 initial + up to 10 draws can never exhaust 52, but stay safe). */
function drawCard(st: TJOBState): Card {
  if (st.deck.length === 0) st.deck = shuffle(freshDeck(), Math.random);
  return st.deck.pop()!;
}

const NO_HOLD = [false, false, false, false, false];

/** Deal five cards to each player, alternately, from one shared shuffled deck. */
export function dealJOB(deck: Card[], coins: [number, number], firstActor: 0 | 1): TJOBState {
  const st: TJOBState = {
    deck,
    coins,
    initial: [[], []],
    hand: [[], []],
    held: [[...NO_HOLD], [...NO_HOLD]],
    drawn: [[], []],
    phase: 'holds',
    results: null,
  };
  const order: (0 | 1)[] = firstActor === 0 ? [0, 1] : [1, 0];
  for (let i = 0; i < 5; i++) {
    for (const p of order) st.initial[p].push(drawCard(st));
  }
  st.hand = [[...st.initial[0]], [...st.initial[1]]];
  return st;
}

/** Record (but do not confirm) one player's hold selection. */
export function setHolds(st: TJOBState, p: 0 | 1, holds: boolean[]): void {
  if (st.phase !== 'holds') return;
  for (let i = 0; i < 5; i++) st.held[p][i] = !!holds[i];
}

/**
 * Draw replacements for every non-held card — alternately by card index,
 * firstActor first — then classify and pay both hands. Fills `results` and
 * flips the phase to 'settled'.
 */
export function settleJOB(st: TJOBState, firstActor: 0 | 1): void {
  if (st.phase === 'settled') return;
  const order: (0 | 1)[] = firstActor === 0 ? [0, 1] : [1, 0];
  for (let i = 0; i < 5; i++) {
    for (const p of order) {
      if (!st.held[p][i]) {
        const c = drawCard(st);
        st.hand[p][i] = c;
        st.drawn[p].push(c);
      }
    }
  }
  const results = [0, 1].map((p) => {
    const cls = classify(st.hand[p]);
    const payout = payoutFor(JOB_12_9, cls.hand, st.coins[p]);
    return { hand: cls.hand, payout, net: payout - st.coins[p] };
  }) as [TJOBResult, TJOBResult];
  st.results = results;
  st.phase = 'settled';
}
