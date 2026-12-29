/**
 * Benevolent Blackjack engine — pure state machine, no UI.
 *
 * Locked rules (validated by simulation):
 *   2-deck shoe, dealer peeks, BJ pays 2:1, dealer stands soft 17,
 *   double after split, resplit 2–8 up to 4 hands, resplit aces (one card each),
 *   late surrender, insurance.
 *
 * The shoe is one 104-card deck; reshuffled on demand when exhausted
 * (deep penetration — no cut card; the count is the tell).
 */
import { Card, freshDeck, rank } from '../cards';
import { RNG, shuffle } from '../rng';
import {
  BJHand,
  BlackjackAction,
  BlackjackConfig,
  BlackjackPhase,
  BlackjackState,
  DEFAULT_BJ_CONFIG,
} from './types';

const NUM_DECKS = 2;
const DECK_SIZE = 52;

export function makeState(config: BlackjackConfig = DEFAULT_BJ_CONFIG, rng?: RNG): BlackjackState {
  const state: BlackjackState = {
    config,
    shoe: [],
    shoeUsed: 0,
    dealerUp: null,
    dealerHole: null,
    dealerDrawn: [],
    playerHands: [],
    activeHand: 0,
    phase: 'betting',
    insuranceAvailable: false,
    insuranceBet: 0,
    lastEvent: null,
    peeked: false,
    dealerBlackjack: false,
  };
  if (rng) bindRng(state, rng);
  return state;
}

// --- RNG binding -----------------------------------------------------------

const rngStore = new WeakMap<BlackjackState, RNG>();

export function bindRng(state: BlackjackState, rng: RNG) {
  rngStore.set(state, rng);
}

function rng(state: BlackjackState): RNG {
  const r = rngStore.get(state);
  if (!r) throw new Error('blackjack state has no rng bound');
  return r;
}

// --- Card helpers ----------------------------------------------------------

function draw(state: BlackjackState): Card {
  if (state.shoe.length === 0) {
    const deck = freshDeck();
    const cards: Card[] = [];
    for (let d = 0; d < NUM_DECKS; d++) for (const c of deck) cards.push(c);
    state.shoe = shuffle(cards, rng(state));
    state.shoeUsed = 0;
  }
  state.shoeUsed++;
  return state.shoe.pop()!;
}

export function handValue(hand: { cards: Card[] }): { total: number; soft: boolean } {
  let total = 0;
  let aces = 0;
  for (const c of hand.cards) {
    const r = (c >> 2) + 2;
    if (r === 14) {
      aces++;
      total += 11;
    } else if (r >= 10) total += 10;
    else total += r;
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  return { total, soft: aces > 0 };
}

export function isBlackjack(hand: { cards: Card[]; fromSplit?: boolean }): boolean {
  return hand.cards.length === 2 && handValue(hand).total === 21 && !hand.fromSplit;
}

// --- Legality --------------------------------------------------------------

/** Point value used for pair-splitting: 10/J/Q/K all share value 10; aces stay 14. */
export function splitValue(c: Card): number {
  const r = rank(c);
  return r >= 10 && r <= 13 ? 10 : r;
}

export function canSplit(state: BlackjackState): boolean {
  const hand = state.playerHands[state.activeHand];
  if (!hand || hand.done) return false;
  if (state.playerHands.length >= state.config.maxHands) return false;
  if (hand.cards.length !== 2) return false; // only a fresh pair is splittable
  return splitValue(hand.cards[0]) === splitValue(hand.cards[1]);
}

/** Split-ace hand under the one-card rule: only resplit (or stand) is legal. */
function isOneCardAce(state: BlackjackState, hand: BJHand): boolean {
  return hand.fromSplit && state.config.acesSplitOneCard && rank(hand.cards[0]) === 14;
}

export function canDouble(state: BlackjackState): boolean {
  const hand = state.playerHands[state.activeHand];
  if (!hand || hand.done) return false;
  // Split aces receive one card only — no double.
  if (isOneCardAce(state, hand)) return false;
  // Double after split is config-gated (locked: allowed for non-ace splits).
  if (hand.fromSplit && !state.config.doubleAfterSplit) return false;
  return hand.cards.length === 2 && !hand.doubled && !hand.surrendered;
}

export function legalActions(state: BlackjackState): BlackjackAction[] {
  if (state.phase !== 'player') return [];
  const hand = state.playerHands[state.activeHand];
  if (!hand || hand.done) return [];
  // One-card rule: a split ace is finished after its single card — the only
  // decision left is resplitting when that card was another ace.
  const oneCardAce = isOneCardAce(state, hand);
  const acts: BlackjackAction[] = oneCardAce ? ['stand'] : ['hit', 'stand'];
  if (!oneCardAce && canDouble(state)) acts.push('double');
  if (canSplit(state)) acts.push('split');
  if (!hand.fromSplit && !hand.doubled && hand.cards.length === 2 && state.config.lateSurrender) acts.push('surrender');
  return acts;
}

// --- Round flow ------------------------------------------------------------

export interface StartRoundResult {
  insuranceAvailable: boolean;
  playerBlackjack: boolean;
  dealerBlackjack: boolean;
}

/**
 * Deal the four round cards (two player, dealer up + hole) with all per-round
 * state reset. Does NOT touch insurance and does NOT peek — the UI offers
 * insurance after seeing the up card, then calls finishDeal().
 */
export function dealRound(state: BlackjackState, bet: number): void {
  // Deep penetration: reshuffle before the round when the shoe is down to
  // `reshuffleAt` cards or fewer (on-demand guard in draw() covers mid-round).
  if (state.shoe.length <= state.config.reshuffleAt) {
    const cards: Card[] = [];
    const deck = freshDeck();
    for (let d = 0; d < NUM_DECKS; d++) for (const c of deck) cards.push(c);
    state.shoe = shuffle(cards, rng(state));
    state.shoeUsed = 0;
  }
  state.playerHands = [
    {
      cards: [draw(state), draw(state)],
      bet,
      done: false,
      doubled: false,
      fromSplit: false,
      surrendered: false,
      result: null,
    },
  ];
  state.dealerUp = draw(state);
  state.dealerHole = draw(state);
  state.dealerDrawn = [];
  state.activeHand = 0;
  state.insuranceBet = 0;
  state.peeked = false;
  state.dealerBlackjack = false;
  state.lastEvent = null;
}

/** True when the dealer's up card is an ace (insurance offered). */
export function dealerShowsAce(state: BlackjackState): boolean {
  return state.dealerUp !== null && ((state.dealerUp >> 2) + 2) === 14;
}

/** Commit an insurance bet (call after dealRound, before finishDeal). */
export function takeInsurance(state: BlackjackState, amount: number): void {
  state.insuranceBet = amount;
}

/**
 * Resolve the peek and open the player phase (or settle immediately on a
 * dealer natural). Call after dealRound (+ optional takeInsurance).
 */
export function finishDeal(state: BlackjackState): StartRoundResult {
  state.insuranceAvailable = dealerShowsAce(state) && state.insuranceBet > 0;

  // Dealer peeks for blackjack before offering insurance/actions.
  const dealerHand = { cards: [state.dealerUp!, state.dealerHole!] };
  state.peeked = true;
  if (isBlackjack(dealerHand)) {
    state.dealerBlackjack = true;
    settleAll(state);
  } else {
    state.phase = 'player';
  }

  return {
    insuranceAvailable: state.insuranceAvailable && !state.dealerBlackjack,
    playerBlackjack: isBlackjack(state.playerHands[0]),
    dealerBlackjack: state.dealerBlackjack,
  };
}

export function startRound(
  state: BlackjackState,
  bet: number,
  insurance: number,
): StartRoundResult {
  dealRound(state, bet);
  takeInsurance(state, insurance);
  return finishDeal(state);
}

function settleAll(state: BlackjackState) {
  const dealer = { cards: [state.dealerUp!, state.dealerHole!] };
  // Locked: dealer stands on all 17s (config flag honored for completeness).
  let dv = handValue(dealer);
  while (dv.total < 17 || (dv.total === 17 && dv.soft && state.config.dealerHitsSoft17)) {
    const card = draw(state);
    dealer.cards.push(card);
    state.dealerDrawn.push(card); // keep on state so the UI can show the draw
    dv = handValue(dealer);
  }
  const dealerBJ = isBlackjack(dealer);

  let net = 0;
  const detail: string[] = [];

  if (state.insuranceBet > 0) {
    if (dealerBJ) {
      net += state.insuranceBet * 2; // insurance pays 2:1
    } else {
      net -= state.insuranceBet;
      detail.push('insurance lost');
    }
  }

  for (const hand of state.playerHands) {
    const pv = handValue(hand);
    const pbj = isBlackjack(hand);
    let result: NonNullable<BJHand['result']>;

    if (hand.surrendered) {
      net -= hand.bet / 2;
      result = 'surrender';
      detail.push('surrendered');
    } else if (pbj && !dealerBJ) {
      net += hand.bet * state.config.blackjackPays; // launch: 3:1
      result = 'blackjack';
      detail.push('NATURAL BLACKJACK!');
    } else if (pbj && dealerBJ) {
      if (state.config.playerWinsPushOn21) {
        net += hand.bet * state.config.blackjackPays;
        result = 'blackjack';
        detail.push('NATURAL BLACKJACK! (wins 21 push)');
      } else {
        result = 'push';
        detail.push('push (both blackjack)');
      }
    } else if (dealerBJ) {
      net -= hand.bet;
      result = 'lose';
      detail.push('dealer blackjack');
    } else if (pv.total > 21) {
      net -= hand.bet;
      result = 'bust';
      detail.push('bust');
    } else if (pv.total === 21 && (dv.total !== 21 || state.config.playerWinsPushOn21)) {
      net += hand.bet * state.config.twentyOnePays; // launch: any 21 pays 2:1 (wins pushes on 21)
      result = 'win';
      detail.push(dv.total === 21 ? '21 wins push! (2:1)' : '21! (2:1)');
    } else if (dv.total > 21) {
      net += hand.bet;
      result = 'win';
      detail.push('dealer busts');
    } else if (pv.total > dv.total) {
      net += hand.bet;
      result = 'win';
      detail.push('win');
    } else if (pv.total < dv.total) {
      net -= hand.bet;
      result = 'lose';
      detail.push('lose');
    } else {
      result = 'push';
      detail.push('push');
    }

    hand.result = result;
    hand.done = true;
  }

  state.lastEvent = { type: 'settle', net, detail };
  state.phase = 'settling';
}

export function act(state: BlackjackState, action: BlackjackAction) {
  if (state.phase !== 'player') return;
  const hand = state.playerHands[state.activeHand];
  if (!hand || hand.done) return;
  // One-card rule: hit/double are illegal on a split ace (resplit/stand only).
  if (isOneCardAce(state, hand) && (action === 'hit' || action === 'double')) return;

  switch (action) {
    case 'hit': {
      hand.cards.push(draw(state));
      if (handValue(hand).total >= 21) {
        hand.done = true;
        advanceHand(state);
      }
      break;
    }
    case 'stand': {
      hand.done = true;
      advanceHand(state);
      break;
    }
    case 'double': {
      if (!canDouble(state)) return;
      hand.bet *= 2;
      hand.doubled = true;
      hand.cards.push(draw(state));
      hand.done = true;
      if (handValue(hand).total > 21) hand.result = 'bust';
      advanceHand(state);
      break;
    }
    case 'split': {
      if (!canSplit(state)) return;
      const [c1, c2] = hand.cards;
      const oneCard = rank(c1) === 14 && state.config.acesSplitOneCard;
      const splitHand = (first: Card): BJHand => {
        const second = draw(state);
        return {
          cards: [first, second],
          bet: hand.bet,
          // One-card rule: a split ace is finished after its single card —
          // unless that card is another ace (resplit aces up to maxHands).
          done: oneCard && rank(second) !== 14,
          doubled: false,
          fromSplit: true,
          surrendered: false,
          result: null,
        };
      };
      const left = splitHand(c1);
      const right = splitHand(c2);
      state.playerHands.splice(state.activeHand, 1, left, right);
      if (left.done || handValue(left).total >= 21) advanceHand(state);
      break;
    }
    case 'surrender': {
      if (!state.config.lateSurrender || hand.fromSplit || hand.doubled || hand.cards.length !== 2) return;
      hand.surrendered = true;
      hand.done = true;
      advanceHand(state);
      break;
    }
  }
}

function advanceHand(state: BlackjackState) {
  for (let i = state.activeHand + 1; i < state.playerHands.length; i++) {
    if (!state.playerHands[i].done) {
      state.activeHand = i;
      return;
    }
  }
  settleAll(state);
}

export function roundNet(state: BlackjackState): number {
  return state.lastEvent?.type === 'settle' ? state.lastEvent.net : 0;
}

/** Dealer cards currently on the felt (hole card hidden until settling). */
export function dealerVisible(state: BlackjackState): Card[] {
  if (state.phase === 'betting' || state.dealerUp === null) return [];
  return state.phase === 'settling' && state.dealerHole !== null
    ? [state.dealerUp, state.dealerHole, ...state.dealerDrawn]
    : [state.dealerUp];
}

export interface AutoSimResult {
  net: number;
  hands: number;
}

/** Play the current round to settlement using a strategy function, then reset to betting. */
export function playRoundAuto(
  state: BlackjackState,
  decide: (s: BlackjackState) => BlackjackAction,
): AutoSimResult {
  if (state.phase === 'settling') {
    // reset previous round
    const net = roundNet(state);
    resetRound(state);
    return { net, hands: 1 };
  }
  let guard = 0;
  while (state.phase === 'player' && guard++ < 50) {
    act(state, decide(state));
  }
  if ((state.phase as BlackjackPhase) !== 'settling') throw new Error('round did not settle');
  const net = roundNet(state);
  const hands = state.playerHands.length;
  resetRound(state);
  return { net, hands };
}

function resetRound(state: BlackjackState) {
  state.phase = 'betting';
  state.playerHands = [];
  state.activeHand = 0;
  state.dealerUp = null;
  state.dealerHole = null;
  state.dealerDrawn = [];
  state.insuranceAvailable = false;
  state.insuranceBet = 0;
  state.peeked = false;
  state.dealerBlackjack = false;
}

export { DECK_SIZE };
