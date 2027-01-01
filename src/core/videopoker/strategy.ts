/**
 * Jacks or Better strategy advisors — both classic Basic Strategy (Wizard's
 * 9/6 simple strategy) and payout-optimal Benevolent Strategy.
 *
 * - `recommendHolds`: the classic 9/6 Wizard of Odds "simple strategy" chart
 *   (99.46% on 9/6, ~127.71% on JOB_BENEVOLENT @ 5 coins). Familiar to video
 *   poker players; paytable- and coin-agnostic.
 * - `benevolentHolds`: exact combinatorial EV solver over all 32 hold masks
 *   for the active `PayTable` and `coins` wagered (128.50% on JOB_BENEVOLENT
 *   @ 5 coins, 127.42% @ 1–4 coins). Uses lazy-cached subset payout sums +
 *   Möbius inversion (~25 ms once per per-coin paytable, < 0.01 ms per hand).
 *
 * Classic simple strategy priority list (highest first; take the first match):
 *  1. Four of a kind, straight flush, royal flush, full house → hold all
 *  2. 4 to a royal flush                            → hold those 4
 *  3. Straight, flush                               → hold all
 *     Three of a kind                               → hold the trips (draw 2)
 *  4. 4 to a straight flush                         → hold those 4
 *  5. Two pair                                      → hold both pairs
 *  6. High pair (J/Q/K/A)                           → hold the pair
 *  7. 3 to a royal flush                            → hold those 3
 *  8. 4 to a flush                                  → hold those 4
 *  9. Low pair (2–10)                               → hold the pair
 * 10. 4 to an outside straight                      → hold those 4
 * 11. 2 suited high cards                           → hold those 2
 * 12. 3 to a straight flush                         → hold those 3
 * 13. 2 unsuited high cards (if more than 2, keep the lowest 2)
 * 14. Suited 10/J, 10/Q, or 10/K                    → hold those 2
 * 15. One high card                                 → hold it
 * 16. Discard everything
 */
import { Card, rank } from '../cards';
import { Classification, classify } from './classify';
import { HandRank, JOB_BENEVOLENT, PayTable, payoutFor } from './types';

export type VideoPokerStrategyMode = 'basic' | 'benevolent';

const ROYAL = new Set([10, 11, 12, 13, 14]);

function idxOf(cards: Card[], pred: (c: Card, i: number) => boolean): number[] {
  const out: number[] = [];
  cards.forEach((c, i) => {
    if (pred(c, i)) out.push(i);
  });
  return out;
}

/** Indices of cards whose rank satisfies pred. */
function rankIndices(cards: Card[], pred: (r: number) => boolean): number[] {
  return idxOf(cards, (c) => pred(rank(c)));
}

/** Same-suit cards whose ranks are all in `set`. */
function suitedRankGroup(cards: Card[], set: Set<number>, suit: number): number[] {
  return idxOf(cards, (c) => (c & 3) === suit && set.has(rank(c)));
}

/** Do the given distinct sorted ranks fit within a 5-rank window (1 card completes a straight)?
 *  Ace counts as 14 or 1. */
function fitsStraightWindow(ranksAsc: number[]): boolean {
  if (ranksAsc.length === 0) return false;
  const span = ranksAsc[ranksAsc.length - 1] - ranksAsc[0];
  if (span <= 4) return true;
  // wheel: ace-as-1 reinterpretation
  const low = ranksAsc.map((r) => (r === 14 ? 1 : r)).sort((a, b) => a - b);
  return low[low.length - 1] - low[0] <= 4;
}

// --- Classic Basic Strategy pattern detectors -------------------------------

function fourToRoyal(cards: Card[]): number[] | null {
  for (let s = 0; s < 4; s++) {
    const g = suitedRankGroup(cards, ROYAL, s);
    if (g.length >= 4) return g.slice(0, 4);
  }
  return null;
}

function threeToRoyal(cards: Card[]): number[] | null {
  for (let s = 0; s < 4; s++) {
    const g = suitedRankGroup(cards, ROYAL, s);
    if (g.length === 3) return g;
  }
  return null;
}

/** Scan one suit for `need` distinct-rank cards inside some 5-rank window.
 *  Ace counts as 14 or 1 (wheel). Returns hold indices, or null. */
function suitedWindow(cards: Card[], suit: number, need: number): number[] | null {
  const idx = idxOf(cards, (c) => (c & 3) === suit);
  if (idx.length < need) return null;
  for (const aceVal of [14, 1]) {
    const rs = idx.map((i) => ({ i, r: rank(cards[i]) === 14 ? aceVal : rank(cards[i]) }));
    for (let start = 1; start <= 10; start++) {
      const inWin = rs.filter((x) => x.r >= start && x.r <= start + 4);
      if (new Set(inWin.map((x) => x.r)).size < need) continue;
      const seen = new Set<number>();
      const hold: number[] = [];
      for (const x of inWin) {
        if (!seen.has(x.r)) {
          seen.add(x.r);
          hold.push(x.i);
        }
        if (hold.length === need) break;
      }
      if (hold.length === need) return hold;
    }
  }
  return null;
}

function fourToStraightFlush(cards: Card[]): number[] | null {
  for (let s = 0; s < 4; s++) {
    const g = suitedWindow(cards, s, 4);
    if (g) return g;
  }
  return null;
}

function fourToFlush(cards: Card[]): number[] | null {
  for (let s = 0; s < 4; s++) {
    const g = idxOf(cards, (c) => (c & 3) === s);
    if (g.length === 4) return g;
  }
  return null;
}

/** 4 consecutive ranks with both ends completable (outside straight). */
function fourToOutsideStraight(cards: Card[]): number[] | null {
  const byRank = new Map<number, number[]>();
  cards.forEach((c, i) => {
    const r = rank(c);
    if (!byRank.has(r)) byRank.set(r, []);
    byRank.get(r)!.push(i);
  });
  for (let r = 1; r <= 11; r++) {
    const quad = [r, r + 1, r + 2, r + 3];
    if (!quad.every((x) => byRank.has(x))) continue;
    if (r - 1 < 1 || r + 4 > 14) continue;
    if (r === 1) continue; // A-2-3-4 is inside, not outside
    return quad.map((x) => byRank.get(x)![0]);
  }
  return null;
}

function pairIndices(cards: Card[], minRank: number, maxRank: number): number[] | null {
  const byRank = new Map<number, number[]>();
  cards.forEach((c, i) => {
    const r = rank(c);
    if (!byRank.has(r)) byRank.set(r, []);
    byRank.get(r)!.push(i);
  });
  for (const [r, idx] of byRank) {
    if (idx.length === 2 && r >= minRank && r <= maxRank) return idx;
  }
  return null;
}

function highCardIndices(cards: Card[]): number[] {
  return rankIndices(cards, (r) => r >= 11);
}

function suitedHighPair(cards: Card[]): number[] | null {
  for (let s = 0; s < 4; s++) {
    const g = idxOf(cards, (c) => (c & 3) === s && rank(c) >= 11);
    if (g.length >= 2) return g.slice(0, 2);
  }
  return null;
}

function threeToStraightFlush(cards: Card[]): number[] | null {
  for (let s = 0; s < 4; s++) {
    const g = suitedWindow(cards, s, 3);
    if (g) return g;
  }
  return null;
}

function suitedTenFace(cards: Card[]): number[] | null {
  for (let i = 0; i < 5; i++) {
    if (rank(cards[i]) !== 10) continue;
    for (let j = 0; j < 5; j++) {
      if (i === j) continue;
      if ((cards[i] & 3) === (cards[j] & 3) && rank(cards[j]) >= 11 && rank(cards[j]) <= 13) {
        return [i, j];
      }
    }
  }
  return null;
}

/**
 * Classic Wizard Simple Strategy holds for a 5-card JoB hand.
 * Returns the indices (0..4) of cards to KEEP.
 */
export function recommendHolds(cards: Card[]): number[] {
  const cls: Classification = classify(cards);

  // 1. dealt quads / SF / RF / full house → stand pat
  if (
    cls.hand === 'fourKind' ||
    cls.hand === 'straightFlush' ||
    cls.hand === 'royalFlush' ||
    cls.hand === 'fullHouse'
  ) {
    return [0, 1, 2, 3, 4];
  }

  // 2. 4 to a royal
  const rd = fourToRoyal(cards);
  if (rd) return rd;

  // 3. dealt straight / flush → stand pat; three of a kind → keep the trips
  if (cls.hand === 'straight' || cls.hand === 'flush') return [0, 1, 2, 3, 4];
  if (cls.hand === 'threeKind') return cls.parts;

  // 4. 4 to a straight flush
  const sf = fourToStraightFlush(cards);
  if (sf) return sf;

  // 5. two pair
  if (cls.hand === 'twoPair') return cls.parts;

  // 6. high pair
  if (cls.hand === 'pairJacksOrBetter') return cls.parts;

  // 7. 3 to a royal
  const tr = threeToRoyal(cards);
  if (tr) return tr;

  // 8. 4 to a flush
  const fl = fourToFlush(cards);
  if (fl) return fl;

  // 9. low pair
  const lp = pairIndices(cards, 2, 10);
  if (lp) return lp;

  // 10. 4 to an outside straight
  const os = fourToOutsideStraight(cards);
  if (os) return os;

  // 11. 2 suited high cards
  const sh = suitedHighPair(cards);
  if (sh) return sh;

  // 12. 3 to a straight flush
  const tsf = threeToStraightFlush(cards);
  if (tsf) return tsf;

  // 13. 2 unsuited high cards — if more than 2, keep the lowest 2
  const highs = highCardIndices(cards);
  if (highs.length >= 2) {
    if (highs.length === 2) return highs;
    const sorted = [...highs].sort((a, b) => rank(cards[a]) - rank(cards[b]));
    return sorted.slice(0, 2);
  }

  // 14. suited 10/J, 10/Q, 10/K
  const st = suitedTenFace(cards);
  if (st) return st;

  // 15. one high card
  if (highs.length === 1) return highs;

  // 16. discard everything
  return [];
}

// ---------------------------------------------------------------------------
// Benevolent Strategy — exact combinatorial EV solver (paytable & coin aware)
// ---------------------------------------------------------------------------

const HAND_RANKS: readonly HandRank[] = [
  'highCard',
  'pairJacksOrBetter',
  'twoPair',
  'threeKind',
  'straight',
  'flush',
  'fullHouse',
  'fourKind',
  'straightFlush',
  'royalFlush',
];

// Binomial coefficients C(n, k) for 0 <= n <= 52, 0 <= k <= 5.
const BINOM: number[][] = Array.from({ length: 53 }, () => Array(6).fill(0));
for (let n = 0; n <= 52; n++) {
  BINOM[n][0] = 1;
  for (let k = 1; k <= Math.min(n, 5); k++) {
    BINOM[n][k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k];
  }
}

const DRAW_DENOM = [
  BINOM[47][5],
  BINOM[47][4],
  BINOM[47][3],
  BINOM[47][2],
  BINOM[47][1],
  1,
];

const POPCOUNT = new Uint8Array(32);
for (let m = 0; m < 32; m++) {
  let x = m;
  let cnt = 0;
  while (x) {
    cnt += x & 1;
    x >>= 1;
  }
  POPCOUNT[m] = cnt;
}

/** Fast hand-rank index (0..9) for sorted cards a < b < c < d < e. */
function fastClassifySorted5(a: number, b: number, c: number, d: number, e: number): number {
  const r0 = a >> 2;
  const r1 = b >> 2;
  const r2 = c >> 2;
  const r3 = d >> 2;
  const r4 = e >> 2;
  const s0 = a & 3;
  const flush = (b & 3) === s0 && (c & 3) === s0 && (d & 3) === s0 && (e & 3) === s0;

  if (r0 !== r1 && r1 !== r2 && r2 !== r3 && r3 !== r4) {
    const straight =
      r4 - r0 === 4 || (r0 === 0 && r1 === 1 && r2 === 2 && r3 === 3 && r4 === 12);
    if (flush && straight) return r0 === 8 && r4 === 12 ? 9 : 8;
    if (flush) return 5;
    if (straight) return 4;
    return 0;
  }

  if (r0 === r3 || r1 === r4) return 7; // four of a kind
  if ((r0 === r2 && r3 === r4) || (r0 === r1 && r2 === r4)) return 6; // full house
  if (r0 === r2 || r1 === r3 || r2 === r4) return 3; // three of a kind

  let eq = 0;
  let pairRank = -1;
  if (r0 === r1) {
    eq++;
    pairRank = r0;
  }
  if (r1 === r2) {
    eq++;
    pairRank = r1;
  }
  if (r2 === r3) {
    eq++;
    pairRank = r2;
  }
  if (r3 === r4) {
    eq++;
    pairRank = r3;
  }
  if (eq === 2) return 2; // two pair
  return pairRank >= 9 ? 1 : 0; // J (rank 11 -> r=9) or better
}

interface SubsetPayoutSums {
  pays: Float64Array;
  F0: number;
  F1: Float64Array;
  F2: Float64Array;
  F3: Float64Array;
  F4: Float64Array;
}

const subsetSumsCache = new Map<string, SubsetPayoutSums>();

function payKey(table: PayTable, coins: number): string {
  const royalPerCoin = coins >= table.maxCoins ? table.royalMax : table.royalShort;
  const p = table.pays;
  return [
    p.pairJacksOrBetter,
    p.twoPair,
    p.threeKind,
    p.straight,
    p.flush,
    p.fullHouse,
    p.fourKind,
    p.straightFlush,
    royalPerCoin,
  ].join('|');
}

function getSubsetSums(table: PayTable, coins: number): SubsetPayoutSums {
  const key = payKey(table, coins);
  const cached = subsetSumsCache.get(key);
  if (cached) return cached;

  const pays = new Float64Array(10);
  for (let r = 0; r < 10; r++) {
    pays[r] = payoutFor(table, HAND_RANKS[r], coins) / coins;
  }

  let F0 = 0;
  const F1 = new Float64Array(52);
  const F2 = new Float64Array(BINOM[52][2]);
  const F3 = new Float64Array(BINOM[52][3]);
  const F4 = new Float64Array(BINOM[52][4]);

  for (let e = 4; e < 52; e++) {
    const ce2 = BINOM[e][2];
    const ce3 = BINOM[e][3];
    const ce4 = BINOM[e][4];
    for (let d = 3; d < e; d++) {
      const cd2 = BINOM[d][2];
      const cd3 = BINOM[d][3];
      const cd4 = BINOM[d][4];
      const cde3 = ce3 + cd2;
      const cde4 = ce4 + cd3;
      for (let c = 2; c < d; c++) {
        const cc2 = BINOM[c][2];
        const cc3 = BINOM[c][3];
        const ccd3 = cd3 + cc2;
        const cce3 = ce3 + cc2;
        const ccd4 = cd4 + cc3;
        const cce4 = ce4 + cc3;
        const ccde4 = cde4 + cc2;
        for (let b = 1; b < c; b++) {
          const cb2 = BINOM[b][2];
          const cbc3 = cc3 + cb2;
          const cbd3 = cd3 + cb2;
          const cbe3 = ce3 + cb2;
          const cbcd4 = ccd4 + cb2;
          const cbce4 = cce4 + cb2;
          const cbde4 = cde4 + cb2;
          for (let a = 0; a < b; a++) {
            const hr = fastClassifySorted5(a, b, c, d, e);
            if (hr === 0) continue;
            const pay = pays[hr];
            F0 += pay;
            F1[a] += pay;
            F1[b] += pay;
            F1[c] += pay;
            F1[d] += pay;
            F1[e] += pay;

            F2[cb2 + a] += pay;
            F2[cc2 + a] += pay;
            F2[cc2 + b] += pay;
            F2[cd2 + a] += pay;
            F2[cd2 + b] += pay;
            F2[cd2 + c] += pay;
            F2[ce2 + a] += pay;
            F2[ce2 + b] += pay;
            F2[ce2 + c] += pay;
            F2[ce2 + d] += pay;

            F3[cbc3 + a] += pay;
            F3[cbd3 + a] += pay;
            F3[ccd3 + a] += pay;
            F3[ccd3 + b] += pay;
            F3[cbe3 + a] += pay;
            F3[cce3 + a] += pay;
            F3[cce3 + b] += pay;
            F3[cde3 + a] += pay;
            F3[cde3 + b] += pay;
            F3[cde3 + c] += pay;

            F4[cbcd4 + a] += pay;
            F4[cbce4 + a] += pay;
            F4[cbde4 + a] += pay;
            F4[ccde4 + a] += pay;
            F4[ccde4 + b] += pay;
          }
        }
      }
    }
  }

  const sums: SubsetPayoutSums = { pays, F0, F1, F2, F3, F4 };
  subsetSumsCache.set(key, sums);
  return sums;
}

const evalBuf = new Float64Array(32);

/**
 * Exact EV-optimal holds for a 5-card Jacks or Better hand under `table` and `coins`.
 * Returns the indices (0..4, sorted ascending) of cards to KEEP.
 */
export function benevolentHolds(
  cards: Card[],
  table: PayTable = JOB_BENEVOLENT,
  coins: number = table.maxCoins,
): number[] {
  if (cards.length !== 5) throw new Error('benevolentHolds needs exactly 5 cards');

  // Sort cards ascending while remembering their original positions in `cards`.
  const order = [0, 1, 2, 3, 4].sort((i, j) => cards[i] - cards[j]);
  const c0 = cards[order[0]];
  const c1 = cards[order[1]];
  const c2 = cards[order[2]];
  const c3 = cards[order[3]];
  const c4 = cards[order[4]];

  const sums = getSubsetSums(table, coins);
  const { pays, F0, F1, F2, F3, F4 } = sums;
  const hr5 = fastClassifySorted5(c0, c1, c2, c3, c4);

  const b1 = BINOM[c1][2];
  const b2 = BINOM[c2][2];
  const b3 = BINOM[c3][2];
  const b4 = BINOM[c4][2];
  const t2 = BINOM[c2][3];
  const t3 = BINOM[c3][3];
  const t4 = BINOM[c4][3];
  const q3 = BINOM[c3][4];
  const q4 = BINOM[c4][4];

  evalBuf[0] = F0;
  evalBuf[1] = F1[c0];
  evalBuf[2] = F1[c1];
  evalBuf[4] = F1[c2];
  evalBuf[8] = F1[c3];
  evalBuf[16] = F1[c4];

  evalBuf[3] = F2[b1 + c0];
  evalBuf[5] = F2[b2 + c0];
  evalBuf[6] = F2[b2 + c1];
  evalBuf[9] = F2[b3 + c0];
  evalBuf[10] = F2[b3 + c1];
  evalBuf[12] = F2[b3 + c2];
  evalBuf[17] = F2[b4 + c0];
  evalBuf[18] = F2[b4 + c1];
  evalBuf[20] = F2[b4 + c2];
  evalBuf[24] = F2[b4 + c3];

  evalBuf[7] = F3[t2 + b1 + c0];
  evalBuf[11] = F3[t3 + b1 + c0];
  evalBuf[13] = F3[t3 + b2 + c0];
  evalBuf[14] = F3[t3 + b2 + c1];
  evalBuf[19] = F3[t4 + b1 + c0];
  evalBuf[21] = F3[t4 + b2 + c0];
  evalBuf[22] = F3[t4 + b2 + c1];
  evalBuf[25] = F3[t4 + b3 + c0];
  evalBuf[26] = F3[t4 + b3 + c1];
  evalBuf[28] = F3[t4 + b3 + c2];

  evalBuf[15] = F4[q3 + t2 + b1 + c0];
  evalBuf[23] = F4[q4 + t2 + b1 + c0];
  evalBuf[27] = F4[q4 + t3 + b1 + c0];
  evalBuf[29] = F4[q4 + t3 + b2 + c0];
  evalBuf[30] = F4[q4 + t3 + b2 + c1];

  evalBuf[31] = pays[hr5];

  // Superset Möbius inversion over the 5-bit hypercube:
  // G(K) = sum_{T subset of H \ K} (-1)^|T| F(K U T)
  for (let bit = 0; bit < 5; bit++) {
    const step = 1 << bit;
    for (let m = 0; m < 32; m++) {
      if ((m & step) === 0) evalBuf[m] -= evalBuf[m | step];
    }
  }

  let bestMask = 0;
  let bestEv = -1;
  let bestCount = 6;
  for (let m = 0; m < 32; m++) {
    const cnt = POPCOUNT[m];
    const ev = evalBuf[m] / DRAW_DENOM[cnt];
    // On exact EV ties (e.g. quads 4-card vs 5-card), prefer holding fewer cards
    // so quads hold the 4 matching cards (matching auto-hold).
    if (ev > bestEv + 1e-11 || (Math.abs(ev - bestEv) <= 1e-11 && cnt < bestCount)) {
      bestEv = ev;
      bestMask = m;
      bestCount = cnt;
    }
  }

  const out: number[] = [];
  for (let bit = 0; bit < 5; bit++) {
    if ((bestMask & (1 << bit)) !== 0) out.push(order[bit]);
  }
  return out.sort((a, b) => a - b);
}

/** Dispatch to the requested Video Poker strategy advisor mode. */
export function adviseHolds(
  cards: Card[],
  mode: VideoPokerStrategyMode,
  table: PayTable = JOB_BENEVOLENT,
  coins: number = table.maxCoins,
): number[] {
  return mode === 'benevolent' ? benevolentHolds(cards, table, coins) : recommendHolds(cards);
}

// ---------------------------------------------------------------------------
// Advisor labels
// ---------------------------------------------------------------------------

const PAT_HAND_LABEL: Record<HandRank, string> = {
  highCard: 'hand',
  pairJacksOrBetter: 'high pair',
  twoPair: 'two pair',
  threeKind: 'three of a kind',
  straight: 'straight',
  flush: 'flush',
  fullHouse: 'full house',
  fourKind: 'four of a kind',
  straightFlush: 'straight flush',
  royalFlush: 'royal flush',
};

/** Human-readable name of an explicit hold selection `holds` for `cards`. */
export function describeHoldIndices(cards: Card[], holds: number[]): string {
  if (holds.length === 0) return 'Discard everything';
  if (holds.length === 5) {
    const cls = classify(cards);
    return `Keep ${PAT_HAND_LABEL[cls.hand]}`;
  }

  const ranks = holds.map((i) => rank(cards[i]));
  const sorted = [...ranks].sort((a, b) => a - b);
  const suits = holds.map((i) => cards[i] & 3);
  const sameSuit = suits.every((s) => s === suits[0]);

  if (sorted.length === 4) {
    if (sorted[0] === sorted[3]) return 'Four of a kind';
    if (sorted[0] === sorted[1] && sorted[2] === sorted[3] && sorted[1] !== sorted[2]) {
      return 'Two pair';
    }
    if (sameSuit) {
      if (sorted.every((r) => ROYAL.has(r))) return '4 to a royal flush';
      if (fitsStraightWindow(sorted)) return '4 to a straight flush';
      return '4 to a flush';
    }
    const openConsec =
      sorted[0] >= 2 &&
      sorted[3] <= 13 &&
      sorted.every((r, i) => i === 0 || r === sorted[i - 1] + 1);
    if (openConsec) return '4 to an outside straight';
    if (fitsStraightWindow(sorted)) return '4 to an inside straight';
  }

  if (sorted.length === 3) {
    if (sorted[0] === sorted[2]) return 'Three of a kind';
    if (sameSuit) {
      if (sorted.every((r) => ROYAL.has(r))) return '3 to a royal flush';
      if (fitsStraightWindow(sorted)) return '3 to a straight flush';
      return '3 to a flush';
    }
    if (sorted.every((r) => r >= 11)) return '3 high cards';
  }

  if (sorted.length === 2) {
    if (sorted[0] === sorted[1]) return sorted[0] >= 11 ? 'High pair' : 'Low pair';
    if (sameSuit) {
      if (sorted.every((r) => r >= 11)) return '2 suited high cards';
      if (sorted[0] === 10 && sorted[1] >= 11 && sorted[1] <= 13) return 'Suited 10/face card';
      if (sorted[0] === 10 && sorted[1] === 14) return 'Suited 10/Ace';
      if (fitsStraightWindow(sorted)) return '2 to a straight flush';
      return '2 suited cards';
    }
    return '2 high cards';
  }

  return '1 high card';
}

/** Human-readable name of the recommended hold pattern (for the advisor UI). */
export function describeHold(
  cards: Card[],
  mode: VideoPokerStrategyMode = 'basic',
  table: PayTable = JOB_BENEVOLENT,
  coins: number = table.maxCoins,
): string {
  return describeHoldIndices(cards, adviseHolds(cards, mode, table, coins));
}

export { classify };
