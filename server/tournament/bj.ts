/**
 * Tournament Blackjack — the two-player, duplicate-deck variant.
 *
 * Differences from the solo machine (src/core/blackjack/engine.ts), which stays
 * locked and untouched:
 *  - ONE randomized 52-card deck is generated per hand and duplicated so each
 *    player plays from an identical copy of that deck.
 *  - Both players receive the exact same 2 starting cards and face the same
 *    dealer up/hole cards, then act simultaneously from their own copy of the
 *    deck (pop()-style).
 *  - At settlement, the shared dealer draws from the opposite end (shift()) of
 *    both decks so both players face the exact same dealer total with zero
 *    duplicate cards on either player's table.
 *  - No insurance, no surrender — the hand is a straight skill comparison.
 *  - Everything else matches the locked rules: BJ pays 2:1, dealer stands on
 *    all 17s, dealer peeks for a natural, double after split, resplit up to 4
 *    hands, split aces get one card (resplittable).
 *
 * Pure and deterministic given the deck it is handed — no RNG inside.
 */
import { Card, freshDeck, rank } from '../../src/core/cards';
import { shuffle } from '../../src/core/rng';
import { handValue, isBlackjack, splitValue } from '../../src/core/blackjack/engine';
import { BlackjackAction, HandResult, DEFAULT_BJ_CONFIG } from '../../src/core/blackjack/types';
import { TBJHand, TBJState } from './types';

const MAX_HANDS = DEFAULT_BJ_CONFIG.maxHands; // 4
const BJ_PAYS = DEFAULT_BJ_CONFIG.blackjackPays; // 3 (3:1)
const TWENTY_ONE_PAYS = DEFAULT_BJ_CONFIG.twentyOnePays; // 2 (2:1)
const WIN_PUSH_21 = DEFAULT_BJ_CONFIG.playerWinsPushOn21; // true

/** Draw the next card for player `p` from the top of their duplicate deck.
 *  Refills only in the pathological case a deck somehow runs empty. */
function drawPlayerCard(st: TBJState, p: 0 | 1): Card {
  if (st.decks[p].length === 0) st.decks[p] = shuffle(freshDeck(), Math.random);
  return st.decks[p].pop()!;
}

/** Draw the next card for the shared dealer from the opposite end of both
 *  duplicate decks, keeping the dealer sequence identical for both players and
 *  disjoint from every card dealt to either player. */
function drawDealerCard(st: TBJState): Card {
  if (st.decks[0].length === 0 || st.decks[1].length === 0) {
    const refill = shuffle(freshDeck(), Math.random);
    st.decks = [[...refill], [...refill]];
  }
  const c = st.decks[0].shift()!;
  st.decks[1].shift();
  return c;
}

function mkHand(cards: Card[], bet: number): TBJHand {
  return { cards, bet, done: false, doubled: false, fromSplit: false, result: null, net: 0 };
}

function isOneCardAce(st: TBJState, p: 0 | 1): boolean {
  if (st.playerDone[p]) return false;
  const hand = st.hands[p][st.activeHand[p]];
  return !!hand && hand.fromSplit && rank(hand.cards[0]) === 14;
}

function canDoubleBJ(st: TBJState, p: 0 | 1): boolean {
  if (st.playerDone[p]) return false;
  const hand = st.hands[p][st.activeHand[p]];
  if (!hand || hand.done) return false;
  if (hand.fromSplit && rank(hand.cards[0]) === 14) return false; // split ace: one card, no double
  return hand.cards.length === 2 && !hand.doubled;
}

function canSplitBJ(st: TBJState, p: 0 | 1): boolean {
  if (st.playerDone[p]) return false;
  const hands = st.hands[p];
  const hand = hands[st.activeHand[p]];
  if (!hand || hand.done) return false;
  if (hands.length >= MAX_HANDS) return false;
  if (hand.cards.length !== 2) return false;
  return splitValue(hand.cards[0]) === splitValue(hand.cards[1]);
}

/** Legal actions for player `p` (card legality only — the match layer
 *  additionally gates double/split on credits). */
export function legalActionsBJ(st: TBJState, p: 0 | 1): BlackjackAction[] {
  if (st.phase !== 'player' || st.playerDone[p]) return [];
  const hand = st.hands[p][st.activeHand[p]];
  if (!hand || hand.done) return [];
  const oneCardAce = isOneCardAce(st, p);
  const acts: BlackjackAction[] = oneCardAce ? ['stand'] : ['hit', 'stand'];
  if (!oneCardAce && canDoubleBJ(st, p)) acts.push('double');
  if (canSplitBJ(st, p)) acts.push('split');
  return acts;
}

/** Deal one duplicate-deck hand. `deck` is duplicated into two identical copies
 *  (one per player) so both players receive the exact same starting hand and
 *  dealer cards. `bets[p]` is player p's stake (may differ only in the rare
 *  all-in case where a player has < TOURNAMENT_BET). */
export function dealBJ(deck: Card[], bets: [number, number]): TBJState {
  const st: TBJState = {
    decks: [[...deck], [...deck]],
    bets: [bets[0], bets[1]],
    dealerUp: 0,
    dealerHole: 0,
    dealerDrawn: [],
    hands: [[], []],
    activeHand: [0, 0],
    playerDone: [false, false],
    phase: 'player',
    dealerBJ: false,
    peeked: false,
    nets: [0, 0],
  };

  // Deal identically from each player's duplicate deck:
  // two player cards, then dealer up card, then dealer hole card.
  const p0c1 = drawPlayerCard(st, 0);
  const p0c2 = drawPlayerCard(st, 0);
  const dUp0 = drawPlayerCard(st, 0);
  const dHole0 = drawPlayerCard(st, 0);

  const p1c1 = drawPlayerCard(st, 1);
  const p1c2 = drawPlayerCard(st, 1);
  drawPlayerCard(st, 1); // same dealer up card
  drawPlayerCard(st, 1); // same dealer hole card

  st.hands[0] = [mkHand([p0c1, p0c2], bets[0])];
  st.hands[1] = [mkHand([p1c1, p1c2], bets[1])];
  st.dealerUp = dUp0;
  st.dealerHole = dHole0;
  st.peeked = true;
  st.dealerBJ = isBlackjack({ cards: [st.dealerUp, st.dealerHole] });
  if (st.dealerBJ) {
    // Natural ends the hand before anyone acts.
    st.playerDone = [true, true];
    st.phase = 'dealer';
    settleBJ(st);
  }
  return st;
}

/** Move player `p` to their next incomplete split hand, or mark them done;
 *  once both players are done, advance to the dealer phase. */
function advanceBJ(st: TBJState, p: 0 | 1): void {
  const hands = st.hands[p];
  for (let i = st.activeHand[p] + 1; i < hands.length; i++) {
    if (!hands[i].done) {
      st.activeHand[p] = i;
      return;
    }
  }
  st.playerDone[p] = true;
  if (st.playerDone[0] && st.playerDone[1]) {
    st.phase = 'dealer';
  }
}

/** Apply an action for player `p`. Card-legality is enforced; credit gating
 *  happens in the match layer before this is called. */
export function actBJ(st: TBJState, p: 0 | 1, action: BlackjackAction): void {
  if (st.phase !== 'player' || st.playerDone[p]) return;
  const hand = st.hands[p][st.activeHand[p]];
  if (!hand || hand.done) return;
  const oneCardAce = isOneCardAce(st, p);

  switch (action) {
    case 'hit': {
      if (oneCardAce) return;
      hand.cards.push(drawPlayerCard(st, p));
      if (handValue(hand).total >= 21) {
        hand.done = true;
        advanceBJ(st, p);
      }
      break;
    }
    case 'stand': {
      hand.done = true;
      advanceBJ(st, p);
      break;
    }
    case 'double': {
      if (!canDoubleBJ(st, p)) return;
      hand.bet *= 2;
      hand.doubled = true;
      hand.cards.push(drawPlayerCard(st, p));
      hand.done = true;
      advanceBJ(st, p);
      break;
    }
    case 'split': {
      if (!canSplitBJ(st, p)) return;
      const hands = st.hands[p];
      const [c1, c2] = hand.cards;
      const aceSplit = rank(c1) === 14;
      const mk = (first: Card): TBJHand => {
        const second = drawPlayerCard(st, p);
        const cards = [first, second];
        // One-card rule: a split ace is finished after its single card —
        // unless that card is another ace (resplit up to MAX_HANDS).
        // Non-ace split hands that immediately hit 21 are also finished.
        const done = aceSplit ? rank(second) !== 14 : handValue({ cards }).total >= 21;
        return {
          cards,
          bet: hand.bet,
          done,
          doubled: false,
          fromSplit: true,
          result: null,
          net: 0,
        };
      };
      const left = mk(c1);
      const right = mk(c2);
      hands.splice(st.activeHand[p], 1, left, right);
      if (left.done) advanceBJ(st, p);
      break;
    }
    case 'surrender':
      return; // not offered in the tournament
  }
}

/** Dealer draws to 17+ (S17) from the opposite end of the duplicate decks, then
 *  every hand is scored. Fills each hand's result/net and per-player nets. */
export function settleBJ(st: TBJState): void {
  if (st.phase === 'settled') return;
  const dealerCards: Card[] = [st.dealerUp, st.dealerHole, ...st.dealerDrawn];
  let dv = handValue({ cards: dealerCards });
  if (!st.dealerBJ) {
    while (dv.total < 17) {
      const c = drawDealerCard(st);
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
        if (WIN_PUSH_21) {
          result = 'blackjack';
          net = hand.bet * BJ_PAYS;
        } else {
          result = 'push';
          net = 0;
        }
      } else if (dealerBJ) {
        result = 'lose';
        net = -hand.bet;
      } else if (pv.total > 21) {
        result = 'bust';
        net = -hand.bet;
      } else if (pv.total === 21 && (dealerTotal !== 21 || WIN_PUSH_21)) {
        result = 'win';
        net = hand.bet * TWENTY_ONE_PAYS;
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
