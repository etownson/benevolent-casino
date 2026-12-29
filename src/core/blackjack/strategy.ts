/**
 * Blackjack basic strategy — the validated chart from the simulation work.
 *
 * Assumes the locked rule set: 2 decks, S17, DAS, resplit to 4 hands,
 * split aces one card, late surrender, dealer peeks.
 *
 * Player total / pair vs dealer up-card (2..11 where 11 = ace).
 * Returns the recommended action; legality is checked by the caller.
 */
import { handValue, isBlackjack, splitValue } from './engine';
import { BlackjackAction, BJHand, BlackjackState } from './types';

function upRank(state: BlackjackState): number {
  return ((state.dealerUp! >> 2) + 2) as number; // 2..14
}

function dealerUp(state: BlackjackState): number {
  const r = upRank(state);
  return r === 14 ? 11 : r; // treat ace as 11 for chart purposes
}

function can(state: BlackjackState, action: BlackjackAction): boolean {
  const hand = state.playerHands[state.activeHand];
  if (!hand) return false;
  if (action === 'split') {
    if (state.playerHands.length >= state.config.maxHands) return false;
    return hand.cards.length === 2 && splitValue(hand.cards[0]) === splitValue(hand.cards[1]);
  }
  if (action === 'double') {
    if (hand.cards.length !== 2 || hand.doubled || hand.surrendered) return false;
    if (hand.fromSplit && state.config.acesSplitOneCard && rankOf(hand.cards[0]) === 14) return false;
    if (hand.fromSplit && !state.config.doubleAfterSplit) return false;
    return true;
  }
  if (action === 'surrender') {
    // Late surrender is only on the original two cards (never after a hit).
    return hand.cards.length === 2 && !hand.fromSplit && !hand.doubled && state.config.lateSurrender;
  }
  return true; // hit/stand always legal
}

function rankOf(c: number): number {
  return (c >> 2) + 2;
}

/** Hard or paired action. */
function hardAdvice(total: number, pairRank: number | null, d: number, canSurrender: boolean): BlackjackAction {
  const hitOrStand: BlackjackAction = total >= 17 ? 'stand' : 'hit';

  // Pairs
  if (pairRank !== null) {
    switch (pairRank) {
      case 14: // A,A
        return 'split';
      case 8: // 8,8 — always split, except surrender vs 10 when available
        if (d === 10 && canSurrender) return 'surrender';
        return 'split';
      case 9: // 9,9 — split 2-6 and 8-9; stand vs 7, 10, A
        return (d >= 2 && d <= 6) || d === 8 || d === 9 ? 'split' : 'stand';
      case 7: // 7,7 — split 2-7
        return d >= 2 && d <= 7 ? 'split' : 'hit';
      case 6: // 6,6 — split 2-6 (DAS)
        return d >= 2 && d <= 6 ? 'split' : 'hit';
      case 5: // 5,5 — never split; treat as hard 10
        break;
      case 4: // 4,4 — split 5-6 (DAS)
        return (d === 5 || d === 6) ? 'split' : 'hit';
      case 3: // 3,3 / 2,2 — split 2-7 (DAS)
        return d >= 2 && d <= 7 ? 'split' : 'hit';
      default:
        break; // 10,10 and 5,5 fall through to hard totals
    }
  }

  // Late surrender spots
  if (canSurrender) {
    if (total === 16 && (d === 9 || d === 10 || d === 11)) return 'surrender';
    if (total === 15 && d === 10) return 'surrender';
  }

  // Hard totals
  if (total >= 17) return 'stand';
  if (total === 16) return d >= 2 && d <= 6 ? 'stand' : 'hit';
  if (total === 15) return d >= 2 && d <= 6 ? 'stand' : 'hit';
  if (total === 14 || total === 13) return d >= 2 && d <= 6 ? 'stand' : 'hit';
  if (total === 12) return d >= 4 && d <= 6 ? 'stand' : 'hit';
  if (total === 11) return 'double'; // with peek, double vs A too
  if (total === 10) return d >= 2 && d <= 9 ? 'double' : 'hit';
  if (total === 9) return d >= 3 && d <= 6 ? 'double' : 'hit';
  return hitOrStand;
}

/** Soft totals: ace counted as 11. */
function softAdvice(total: number, d: number): BlackjackAction {
  // total includes the ace as 11, so 13..21
  if (total >= 20) return 'stand'; // A,9 = 20
  if (total === 19) return 'stand'; // A,8 (S17)
  if (total === 18) {
    if (d >= 2 && d <= 6) return 'double';
    if (d === 7 || d === 8) return 'stand';
    return 'hit'; // 9, 10, A
  }
  if (total === 17) return d >= 3 && d <= 6 ? 'double' : 'hit'; // A,6
  if (total === 16) return d >= 4 && d <= 6 ? 'double' : 'hit'; // A,5
  if (total === 15) return d >= 4 && d <= 6 ? 'double' : 'hit'; // A,4
  if (total === 14) return d >= 5 && d <= 6 ? 'double' : 'hit'; // A,3
  if (total === 13) return d >= 5 && d <= 6 ? 'double' : 'hit'; // A,2
  return 'hit';
}

/** Recommended basic-strategy action for the current hand. */
export function basicStrategy(state: BlackjackState): BlackjackAction {
  const hand: BJHand = state.playerHands[state.activeHand];
  const d = dealerUp(state);
  const { total, soft } = handValue(hand);

  // Split aces already one-card: nothing to decide (engine auto-stands).
  const pairRank =
    hand.cards.length === 2 && splitValue(hand.cards[0]) === splitValue(hand.cards[1])
      ? splitValue(hand.cards[0])
      : null;

  const canSurrender = can(state, 'surrender');

  let advice: BlackjackAction;
  if (soft && hand.cards.length === 2 && total <= 21) {
    // soft totals (pair of aces handled above via hard/pair path)
    if (pairRank === 14) advice = 'split';
    else advice = softAdvice(total, d);
  } else {
    advice = hardAdvice(total, pairRank, d, canSurrender);
  }

  // If the recommended action isn't legal, fall back to hit/stand.
  if (!can(state, advice)) {
    if (can(state, 'double')) advice = 'double';
    else if (can(state, 'split')) advice = 'split';
    else advice = total >= 12 ? 'stand' : 'hit';
  }
  return advice;
}

/** Insurance decision: never take it (validated: insurance is −EV under this rule set). */
export function insuranceAdvice(): boolean {
  return false;
}

export { isBlackjack };
