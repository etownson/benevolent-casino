/**
 * Jacks or Better engine — pure state machine, no UI.
 *
 * One fresh 52-card deck per hand (standard video poker): shuffle, deal 5,
 * player holds, draw replacements from the same deck. Matches the
 * design-phase simulation exactly (sample 10 distinct cards from 52).
 */
import { Card, freshDeck } from '../cards';
import { RNG, shuffle } from '../rng';
import { autoHoldPayingHand, classify, Classification } from './classify';
import { HandRank, PayTable, payoutFor } from './types';

export type VideoPokerPhase = 'betting' | 'draw' | 'settled';

export interface VideoPokerResult {
  hand: HandRank;
  /** Total credits returned for the hand (winnings, not net). */
  payout: number;
  /** payout − coins wagered. */
  net: number;
  coins: number;
}

export interface VideoPokerState {
  table: PayTable;
  coins: number;
  phase: VideoPokerPhase;
  /** The five cards as dealt. */
  initial: Card[];
  /** Current cards (after draw). */
  hand: Card[];
  held: boolean[];
  drawn: Card[];
  result: VideoPokerResult | null;
  /** Classification of the final hand. */
  finalClass: Classification | null;
}

export function makeState(table: PayTable): VideoPokerState {
  return {
    table,
    coins: 1,
    phase: 'betting',
    initial: [],
    hand: [],
    held: [false, false, false, false, false],
    drawn: [],
    result: null,
    finalClass: null,
  };
}

/** Deal a fresh hand. Deducts nothing here — the caller (bankroll layer) owns credits. */
export function deal(state: VideoPokerState, coins: number, rng: RNG) {
  if (coins < 1 || coins > state.table.maxCoins) throw new Error(`coins must be 1..${state.table.maxCoins}`);
  const deck = shuffle(freshDeck(), rng);
  state.coins = coins;
  state.initial = deck.slice(0, 5);
  state.hand = [...state.initial];
  state.held = autoHoldPayingHand(state.initial, state.table);
  state.drawn = [];
  state.result = null;
  state.finalClass = null;
  state.phase = 'draw';
  // stash the deck on a side channel so draw() can continue from it
  decks.set(state, deck);
}

const decks = new WeakMap<VideoPokerState, Card[]>();

export function toggleHold(state: VideoPokerState, index: number) {
  if (state.phase !== 'draw') return;
  if (index < 0 || index > 4) return;
  state.held[index] = !state.held[index];
}

/** Draw replacements for non-held cards and settle the hand. */
export function drawAndSettle(state: VideoPokerState, rng: RNG): VideoPokerResult {
  if (state.phase !== 'draw') throw new Error('not in draw phase');
  const deck = decks.get(state);
  if (!deck) throw new Error('no deck bound to state');

  const next: Card[] = [];
  const drawn: Card[] = [];
  for (let i = 0; i < 5; i++) {
    if (state.held[i]) next.push(state.hand[i]);
    else {
      const c = deck.pop()!;
      next.push(c);
      drawn.push(c);
    }
  }
  state.hand = next;
  state.drawn = drawn;

  const cls = classify(next);
  const payout = payoutFor(state.table, cls.hand, state.coins);
  const result: VideoPokerResult = {
    hand: cls.hand,
    payout,
    net: payout - state.coins,
    coins: state.coins,
  };
  state.result = result;
  state.finalClass = cls;
  state.phase = 'settled';
  return result;
}

/** Convenience: play a whole hand with the given hold decision (for sims/tests). */
export function playHandAuto(state: VideoPokerState, coins: number, rng: RNG, holds: (cards: Card[]) => number[]): VideoPokerResult {
  deal(state, coins, rng);
  state.held = [false, false, false, false, false];
  for (const i of holds(state.initial)) state.held[i] = true;
  return drawAndSettle(state, rng);
}
