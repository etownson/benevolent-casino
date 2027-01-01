/**
 * Blackjack strategy advisors — both classic Basic Strategy and payout-aligned
 * Benevolent Strategy.
 *
 * - `basicStrategy`: classic 2-deck S17, DAS, late surrender, dealer-peek
 *   basic strategy chart familiar to casino players.
 * - `benevolentStrategy`: exact config-aware DP solver optimized for the active
 *   table rules (3:1 natural BJ, 2:1 any 21, player wins pushes on 21, S17,
 *   DAS, resplit to 4 hands, split aces one card, late surrender, peek).
 *
 * Both functions guarantee returning an action that is legal for the current
 * active hand.
 */
import { handValue, isBlackjack, splitValue } from './engine';
import { BlackjackAction, BlackjackConfig, BJHand, BlackjackState } from './types';

export type BlackjackStrategyMode = 'basic' | 'benevolent';

function rankOf(c: number): number {
  return (c >> 2) + 2; // 2..14
}

/** Dealer up-card point value: 2..9 as face, 10/J/Q/K → 10, Ace → 11. */
function dealerUp(state: BlackjackState): number {
  const r = rankOf(state.dealerUp!);
  if (r === 14) return 11;
  return r >= 10 ? 10 : r;
}

function isOneCardSplitAce(state: BlackjackState, hand: BJHand): boolean {
  return hand.fromSplit && state.config.acesSplitOneCard && rankOf(hand.cards[0]) === 14;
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
    if (isOneCardSplitAce(state, hand)) return false;
    if (hand.fromSplit && !state.config.doubleAfterSplit) return false;
    return true;
  }
  if (action === 'surrender') {
    // Late surrender is only on the original two cards (never after a hit or split).
    return hand.cards.length === 2 && !hand.fromSplit && !hand.doubled && state.config.lateSurrender;
  }
  if (action === 'hit') {
    return !isOneCardSplitAce(state, hand);
  }
  return true; // stand always legal
}

// ---------------------------------------------------------------------------
// Classic Basic Strategy (2-deck S17, DAS, late surrender, dealer peeks)
// ---------------------------------------------------------------------------

/** Hard or paired classic basic-strategy action (all legality handled explicitly). */
function hardBasicAdvice(
  total: number,
  pairRank: number | null,
  d: number,
  canSplit: boolean,
  canDouble: boolean,
  canSurrender: boolean,
): BlackjackAction {
  // Pairs (only when splitting is actually legal — otherwise play as hard total)
  if (pairRank !== null && canSplit) {
    switch (pairRank) {
      case 14: // A,A — always split
      case 8: // 8,8 — always split under S17 DAS peek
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
        return d === 5 || d === 6 ? 'split' : 'hit';
      case 2:
      case 3: // 2,2 / 3,3 — split 2-7 (DAS)
        return d >= 2 && d <= 7 ? 'split' : 'hit';
      default:
        break; // 10,10 and 5,5 fall through to hard totals
    }
  }

  // Late surrender spots (original two cards only)
  if (canSurrender) {
    if (total === 16 && (d === 9 || d === 10 || d === 11)) return 'surrender';
    if (total === 15 && d === 10) return 'surrender';
  }

  // Hard totals
  if (total >= 17) return 'stand';
  if (total >= 13) return d >= 2 && d <= 6 ? 'stand' : 'hit';
  if (total === 12) return d >= 4 && d <= 6 ? 'stand' : 'hit';
  if (total === 11) return canDouble ? 'double' : 'hit'; // with peek, double vs A too
  if (total === 10) return d >= 2 && d <= 9 && canDouble ? 'double' : 'hit';
  if (total === 9) return d >= 3 && d <= 6 && canDouble ? 'double' : 'hit';
  return 'hit';
}

/** Soft totals (ace counted as 11), supporting both 2-card and 3+ card hands. */
function softBasicAdvice(total: number, d: number, canDouble: boolean): BlackjackAction {
  if (total >= 19) return 'stand'; // A,8 / A,9 / soft 19+ (S17)
  if (total === 18) {
    if (d >= 3 && d <= 6) return canDouble ? 'double' : 'stand'; // Ds
    if (d === 2 || d === 7 || d === 8) return 'stand';
    return 'hit'; // 9, 10, A
  }
  if (total === 17) return d >= 3 && d <= 6 && canDouble ? 'double' : 'hit';
  if (total === 16 || total === 15) return d >= 4 && d <= 6 && canDouble ? 'double' : 'hit';
  if (total === 14 || total === 13) return d >= 5 && d <= 6 && canDouble ? 'double' : 'hit';
  return 'hit';
}

/** Recommended classic basic-strategy action for the current hand. */
export function basicStrategy(state: BlackjackState): BlackjackAction {
  const hand: BJHand = state.playerHands[state.activeHand];
  const canSplit = can(state, 'split');

  // One-card split aces may only resplit (when dealt another ace) or stand.
  if (isOneCardSplitAce(state, hand)) {
    return canSplit ? 'split' : 'stand';
  }

  const d = dealerUp(state);
  const { total, soft } = handValue(hand);
  const pairRank =
    hand.cards.length === 2 && splitValue(hand.cards[0]) === splitValue(hand.cards[1])
      ? splitValue(hand.cards[0])
      : null;

  const canDouble = can(state, 'double');
  const canSurrender = can(state, 'surrender');

  if (soft && total <= 21) {
    if (pairRank === 14 && canSplit) return 'split';
    return softBasicAdvice(total, d, canDouble);
  }
  return hardBasicAdvice(total, pairRank, d, canSplit, canDouble, canSurrender);
}

// ---------------------------------------------------------------------------
// Benevolent Strategy (exact config-aware DP solver)
// ---------------------------------------------------------------------------

const CARD_VALS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;
const CARD_PROBS = [
  1 / 13,
  1 / 13,
  1 / 13,
  1 / 13,
  1 / 13,
  1 / 13,
  1 / 13,
  1 / 13,
  4 / 13,
  1 / 13,
] as const;

function addCardVal(total: number, soft: boolean, v: number): [number, boolean] {
  let t = total + v;
  let s = soft || v === 11;
  if (t > 21 && s) {
    t -= 10;
    s = false;
  }
  return [t, s];
}

interface BjSolver {
  standEV(total: number, d: number): number;
  hitEV(total: number, soft: boolean, d: number): number;
  doubleEV(total: number, soft: boolean, d: number): number;
  splitEV(pairVal: number, d: number, extraSplitBudget: number): number;
}

const solverCache = new Map<string, BjSolver>();

function configKey(cfg: BlackjackConfig): string {
  return [
    cfg.twentyOnePays,
    cfg.playerWinsPushOn21 ? 1 : 0,
    cfg.dealerHitsSoft17 ? 1 : 0,
    cfg.doubleAfterSplit ? 1 : 0,
    cfg.maxHands,
    cfg.acesSplitOneCard ? 1 : 0,
  ].join('|');
}

function getSolver(cfg: BlackjackConfig): BjSolver {
  const key = configKey(cfg);
  const existing = solverCache.get(key);
  if (existing) return existing;

  // Dealer final distribution [p17, p18, p19, p20, p21, pBust] conditioned on
  // up-card d (2..11) and dealer NOT having a natural blackjack (peeked).
  const dealerDists = new Map<number, number[]>();
  for (const up of CARD_VALS) {
    const memo = new Map<number, number[]>();
    const dp = (t: number, s: boolean): number[] => {
      if (t > 21) return [0, 0, 0, 0, 0, 1];
      if (t >= 17 && !(t === 17 && s && cfg.dealerHitsSoft17)) {
        const dist = [0, 0, 0, 0, 0, 0];
        dist[t - 17] = 1;
        return dist;
      }
      const k = t * 2 + (s ? 1 : 0);
      const cached = memo.get(k);
      if (cached) return cached;
      const dist = [0, 0, 0, 0, 0, 0];
      for (let i = 0; i < CARD_VALS.length; i++) {
        const [nt, ns] = addCardVal(t, s, CARD_VALS[i]);
        const sub = dp(nt, ns);
        const pr = CARD_PROBS[i];
        for (let j = 0; j < 6; j++) dist[j] += pr * sub[j];
      }
      memo.set(k, dist);
      return dist;
    };

    const dist = [0, 0, 0, 0, 0, 0];
    let norm = 0;
    for (let i = 0; i < CARD_VALS.length; i++) {
      const hole = CARD_VALS[i];
      if ((up === 11 && hole === 10) || (up === 10 && hole === 11)) continue;
      const pr = CARD_PROBS[i];
      norm += pr;
      const [t, s] = addCardVal(up, up === 11, hole);
      const sub = dp(t, s);
      for (let j = 0; j < 6; j++) dist[j] += pr * sub[j];
    }
    dealerDists.set(
      up,
      dist.map((x) => x / norm),
    );
  }

  const standTable = new Map<number, number>();
  function standEV(total: number, d: number): number {
    if (total > 21) return -1;
    const k = total * 16 + d;
    const cached = standTable.get(k);
    if (cached !== undefined) return cached;
    const dist = dealerDists.get(d)!;
    let ev: number;
    if (total === 21) {
      ev = cfg.playerWinsPushOn21 ? cfg.twentyOnePays : cfg.twentyOnePays * (1 - dist[4]);
    } else {
      ev = dist[5]; // dealer bust
      for (let dt = 17; dt <= 21; dt++) {
        if (total > dt) ev += dist[dt - 17];
        else if (total < dt) ev -= dist[dt - 17];
      }
    }
    standTable.set(k, ev);
    return ev;
  }

  const bestHSTable = new Map<number, number>();
  function bestHitStandEV(total: number, soft: boolean, d: number): number {
    if (total > 21) return -1;
    if (total === 21) return standEV(21, d);
    const k = (total * 2 + (soft ? 1 : 0)) * 16 + d;
    const cached = bestHSTable.get(k);
    if (cached !== undefined) return cached;
    const es = standEV(total, d);
    let eh = 0;
    for (let i = 0; i < CARD_VALS.length; i++) {
      const [nt, ns] = addCardVal(total, soft, CARD_VALS[i]);
      eh += CARD_PROBS[i] * bestHitStandEV(nt, ns, d);
    }
    const best = es >= eh ? es : eh;
    bestHSTable.set(k, best);
    return best;
  }

  const hitTable = new Map<number, number>();
  function hitEV(total: number, soft: boolean, d: number): number {
    const k = (total * 2 + (soft ? 1 : 0)) * 16 + d;
    const cached = hitTable.get(k);
    if (cached !== undefined) return cached;
    let eh = 0;
    for (let i = 0; i < CARD_VALS.length; i++) {
      const [nt, ns] = addCardVal(total, soft, CARD_VALS[i]);
      eh += CARD_PROBS[i] * bestHitStandEV(nt, ns, d);
    }
    hitTable.set(k, eh);
    return eh;
  }

  const doubleTable = new Map<number, number>();
  function doubleEV(total: number, soft: boolean, d: number): number {
    const k = (total * 2 + (soft ? 1 : 0)) * 16 + d;
    const cached = doubleTable.get(k);
    if (cached !== undefined) return cached;
    let ed = 0;
    for (let i = 0; i < CARD_VALS.length; i++) {
      const [nt] = addCardVal(total, soft, CARD_VALS[i]);
      ed += CARD_PROBS[i] * 2 * standEV(nt, d);
    }
    doubleTable.set(k, ed);
    return ed;
  }

  const splitTable = new Map<number, number>();
  function splitEV(pairVal: number, d: number, extraSplitBudget: number): number {
    const budget = Math.max(0, extraSplitBudget);
    const k = (pairVal * 16 + d) * 8 + budget;
    const cached = splitTable.get(k);
    if (cached !== undefined) return cached;

    const pV = pairVal === 10 ? 4 / 13 : 1 / 13;
    let evNonV = 0;
    for (let i = 0; i < CARD_VALS.length; i++) {
      const c2 = CARD_VALS[i];
      if (c2 === pairVal) continue;
      const pr = CARD_PROBS[i] / (1 - pV);
      const [t, s] = addCardVal(pairVal, pairVal === 11, c2);
      if (pairVal === 11 && cfg.acesSplitOneCard) {
        evNonV += pr * standEV(t, d);
      } else {
        let best = Math.max(standEV(t, d), hitEV(t, s, d));
        if (cfg.doubleAfterSplit) best = Math.max(best, doubleEV(t, s, d));
        evNonV += pr * best;
      }
    }

    const [pt, ps] = addCardVal(pairVal, pairVal === 11, pairVal);
    let evNoResplit: number;
    if (pairVal === 11 && cfg.acesSplitOneCard) {
      evNoResplit = standEV(pt, d);
    } else {
      evNoResplit = Math.max(standEV(pt, d), hitEV(pt, ps, d));
      if (cfg.doubleAfterSplit) evNoResplit = Math.max(evNoResplit, doubleEV(pt, ps, d));
    }

    const memo = new Map<number, number>();
    const dpSplit = (hands: number, rem: number): number => {
      if (hands === 0) return 0;
      const mk = hands * 8 + rem;
      const c = memo.get(mk);
      if (c !== undefined) return c;
      const stay = evNoResplit + dpSplit(hands - 1, rem);
      const resplit = rem > 0 ? dpSplit(hands + 1, rem - 1) : -1e9;
      const val = (1 - pV) * (evNonV + dpSplit(hands - 1, rem)) + pV * Math.max(stay, resplit);
      memo.set(mk, val);
      return val;
    };

    const ev = dpSplit(2, budget);
    splitTable.set(k, ev);
    return ev;
  }

  const solver: BjSolver = { standEV, hitEV, doubleEV, splitEV };
  solverCache.set(key, solver);
  return solver;
}

/** Recommended payout-optimal Benevolent strategy action for the current hand. */
export function benevolentStrategy(state: BlackjackState): BlackjackAction {
  const hand: BJHand = state.playerHands[state.activeHand];
  const canSplit = can(state, 'split');
  const d = dealerUp(state);
  const { total, soft } = handValue(hand);
  const solver = getSolver(state.config);

  // One-card split aces may only resplit (when dealt another ace) or stand.
  if (isOneCardSplitAce(state, hand)) {
    if (!canSplit) return 'stand';
    const extraBudget = state.config.maxHands - state.playerHands.length - 1;
    return solver.splitEV(11, d, extraBudget) > solver.standEV(total, d) ? 'split' : 'stand';
  }

  if (total >= 21) return 'stand';

  let best: BlackjackAction = 'stand';
  let bestEv = solver.standEV(total, d);

  const hEv = solver.hitEV(total, soft, d);
  if (hEv > bestEv) {
    bestEv = hEv;
    best = 'hit';
  }

  if (can(state, 'double')) {
    const dEv = solver.doubleEV(total, soft, d);
    if (dEv > bestEv) {
      bestEv = dEv;
      best = 'double';
    }
  }

  if (canSplit) {
    const sv = splitValue(hand.cards[0]);
    const pairVal = sv === 14 ? 11 : sv;
    const extraBudget = state.config.maxHands - state.playerHands.length - 1;
    const pEv = solver.splitEV(pairVal, d, extraBudget);
    if (pEv > bestEv) {
      bestEv = pEv;
      best = 'split';
    }
  }

  if (can(state, 'surrender') && -0.5 > bestEv) {
    best = 'surrender';
  }

  return best;
}

/** Dispatch to the requested Blackjack strategy advisor mode. */
export function adviseBlackjack(
  state: BlackjackState,
  mode: BlackjackStrategyMode,
): BlackjackAction {
  return mode === 'benevolent' ? benevolentStrategy(state) : basicStrategy(state);
}

/** Insurance decision: never take it (validated: insurance is −EV under this rule set). */
export function insuranceAdvice(): boolean {
  return false;
}

export { isBlackjack };
