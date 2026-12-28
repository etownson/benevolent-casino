/**
 * Tournament Blackjack — the two-player, shared-deck variant.
 *
 * Differences from the solo machine (src/core/blackjack/engine.ts), which stays
 * locked and untouched:
 *  - ONE 52-card deck per hand, shared by both players (drawn pop()-style).
 *  - Two players act in sequence (firstActor first, alternating every hand).
 *  - No insurance, no surrender — the hand is a straight race against the dealer.
 *  - Everything else matches the locked rules: BJ pays 2:1, dealer stands on
 *    all 17s, dealer peeks for a natural, double after split, resplit up to 4
 *    hands, split aces get one card (resplittable).
 *
 * Pure and deterministic given the deck it is handed — no RNG inside.
 */
import { Card, freshDeck, rank } from '../../src/core/cards';
import { shuffle } from '../../src/core/rng';
import { handValue, isBlackjack } from '../../src/core/blackjack/engine';
import { BlackjackAction, HandResult, DEFAULT_BJ_CONFIG } from '../../src/core/blackjack/types';
import { TBJHand, TBJState } from './types';

const MAX_HANDS = DEFAULT_BJ_CONFIG.maxHands; // 4
const BJ_PAYS = DEFAULT_BJ_CONFIG.blackjackPays; // 2 (locked: 2:1)

/** Draw the next card; refill with a fresh shuffle only in the (pathological)
 *  case a single deck runs out — e.g. both players split to four hands and draw
 *  endlessly. Keeps the hand playable instead of crashing. */
function drawCard(st: TBJState): Card {
  if (st.deck.length === 0) st.deck = shuffle(freshDeck(), Math.random);
  return st.deck.pop()!;
}

function mkHand(cards: Card[], bet: number): TBJHand {
  return { cards, bet, done: false, doubled: false, fromSplit: false, result: null, net: 0 };
}

function isOneCardAce(st: TBJState): boolean {
  if (st.turn === null) return false;
  const hand = st.hands[st.turn][st.activeHand];
  return !!hand && hand.fromSplit && rank(hand.cards[0]) === 14;
}

function canDoubleBJ(st: TBJState): boolean {
  if (st.turn === null) return false;
  const hand = st.hands[st.turn][st.activeHand];
  if (!hand || hand.done) return false;
  if (hand.fromSplit && rank(hand.cards[0]) === 14) return false; // split ace: one card, no double
  return hand.cards.length === 2 && !hand.doubled;
}

function canSplitBJ(st: TBJState): boolean {
  if (st.turn === null) return false;
  const hands = st.hands[st.turn];
  const hand = hands[st.activeHand];
  if (!hand || hand.done) return false;
  if (hands.length >= MAX_HANDS) return false;
  if (hand.cards.length !== 2) return false;
  return rank(hand.cards[0]) === rank(hand.cards[1]);
}

/** Legal actions for the player whose turn it is (card legality only — the
 *  match layer additionally gates double/split on credits). */
export function legalActionsBJ(st: TBJState): BlackjackAction[] {
  if (st.phase !== 'player' || st.turn === null) return [];
  const hand = st.hands[st.turn][st.activeHand];
  if (!hand || hand.done) return [];
  const oneCardAce = isOneCardAce(st);
  const acts: BlackjackAction[] = oneCardAce ? ['stand'] : ['hit', 'stand'];
  if (!oneCardAce && canDoubleBJ(st)) acts.push('double');
  if (canSplitBJ(st)) acts.push('split');
  return acts;
}

/** Deal one shared-deck hand. `bets[p]` is player p's stake (may differ only in
 *  the rare all-in case where a player has < TOURNAMENT_BET). */
export function dealBJ(deck: Card[], bets: [number, number], firstActor: 0 | 1): TBJState {
  const st: TBJState = {
    deck,
    dealerUp: 0,
    dealerHole: 0,
    dealerDrawn: [],
    hands: [[], []],
    turn: firstActor,
    activeHand: 0,
    phase: 'player',
    dealerBJ: false,
    peeked: false,
    nets: [0, 0],
  };
  const other = (1 - firstActor) as 0 | 1;
  st.hands[firstActor] = [mkHand([drawCard(st), drawCard(st)], bets[firstActor])];
  st.hands[other] = [mkHand([drawCard(st), drawCard(st)], bets[other])];
  st.dealerUp = drawCard(st);
  st.dealerHole = drawCard(st);
  st.peeked = true;
  st.dealerBJ = isBlackjack({ cards: [st.dealerUp, st.dealerHole] });
  if (st.dealerBJ) {
    // Natural ends the hand before anyone acts.
    st.phase = 'dealer';
    st.turn = null;
    settleBJ(st);
  }
  return st;
}

function allDone(hands: TBJHand[]): boolean {
  return hands.length > 0 && hands.every((h) => h.done);
}

function firstIncomplete(hands: TBJHand[]): number {
  const i = hands.findIndex((h) => !h.done);
  return i === -1 ? 0 : i;
}

/** Move to the next actionable hand: same player's next split hand, else the
 *  other player, else the dealer. */
function advanceBJ(st: TBJState): void {
  if (st.turn === null) return;
  const hands = st.hands[st.turn];
  for (let i = st.activeHand + 1; i < hands.length; i++) {
    if (!hands[i].done) {
      st.activeHand = i;
      return;
    }
  }
  const other = (1 - st.turn) as 0 | 1;
  if (!allDone(st.hands[other])) {
    st.turn = other;
    st.activeHand = firstIncomplete(st.hands[other]);
    return;
  }
  st.turn = null;
  st.phase = 'dealer';
}

/** Apply an action for the player whose turn it is. Card-legality is enforced;
 *  credit gating happens in the match layer before this is called. */
export function actBJ(st: TBJState, action: BlackjackAction): void {
  if (st.phase !== 'player' || st.turn === null) return;
  const hand = st.hands[st.turn][st.activeHand];
  if (!hand || hand.done) return;
  const oneCardAce = isOneCardAce(st);

  switch (action) {
    case 'hit': {
      if (oneCardAce) return;
      hand.cards.push(drawCard(st));
      if (handValue(hand).total >= 21) {
        hand.done = true;
        advanceBJ(st);
      }
      break;
    }
    case 'stand': {
      hand.done = true;
      advanceBJ(st);
      break;
    }
    case 'double': {
      if (!canDoubleBJ(st)) return;
      hand.bet *= 2;
      hand.doubled = true;
      hand.cards.push(drawCard(st));
      hand.done = true;
      advanceBJ(st);
      break;
    }
    case 'split': {
      if (!canSplitBJ(st)) return;
      const hands = st.hands[st.turn!];
      const [c1, c2] = hand.cards;
      const aceSplit = rank(c1) === 14;
      const mk = (first: Card): TBJHand => {
        const second = drawCard(st);
        return {
          cards: [first, second],
          bet: hand.bet,
          // One-card rule: a split ace is finished after its single card —
          // unless that card is another ace (resplit up to MAX_HANDS).
          done: aceSplit && rank(second) !== 14,
          doubled: false,
          fromSplit: true,
          result: null,
          net: 0,
        };
      };
      const left = mk(c1);
      const right = mk(c2);
      hands.splice(st.activeHand, 1, left, right);
      if (left.done || handValue(left).total >= 21) advanceBJ(st);
      break;
    }
    case 'surrender':
      return; // not offered in the tournament
  }
}

/** Dealer draws to 17+ (S17) from the shared deck, then every hand is scored.
 *  Fills each hand's result/net and the per-player net totals. */
export function settleBJ(st: TBJState): void {
  if (st.phase === 'settled') return;
  const dealerCards: Card[] = [st.dealerUp, st.dealerHole, ...st.dealerDrawn];
  let dv = handValue({ cards: dealerCards });
  if (!st.dealerBJ) {
    while (dv.total < 17) {
      const c = drawCard(st);
      dealerCards.push(c);
      st.dealerDrawn.push(c);
      dv = handValue({ cards: dealerCards });
    }
  }
  const dealerBJ = st.dealerBJ;
  const dealerTotal = dv.total;
  const dealerBust = dv.total > 21;

  st.nets = [0, 0];
  for (const p of [0, 1] as const) {
    for (const hand of st.hands[p]) {
      const pv = handValue(hand);
      const pbj = isBlackjack(hand);
      let result: HandResult;
      let net: number;
      if (pbj && !dealerBJ) {
        result = 'blackjack';
        net = hand.bet * BJ_PAYS;
      } else if (pbj && dealerBJ) {
        result = 'push';
        net = 0;
      } else if (dealerBJ) {
        result = 'lose';
        net = -hand.bet;
      } else if (pv.total > 21) {
        result = 'bust';
        net = -hand.bet;
      } else if (dealerBust) {
        result = 'win';
        net = hand.bet;
      } else if (pv.total > dealerTotal) {
        result = 'win';
        net = hand.bet;
      } else if (pv.total < dealerTotal) {
        result = 'lose';
        net = -hand.bet;
      } else {
        result = 'push';
        net = 0;
      }
      hand.result = result;
      hand.done = true;
      hand.net = net;
      st.nets[p] += net;
    }
  }
  st.phase = 'settled';
}
