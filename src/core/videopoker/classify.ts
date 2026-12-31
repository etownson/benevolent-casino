/**
 * Jacks or Better hand classifier — exact, validated exhaustively against
 * all C(52,5) = 2,598,960 five-card hands during the design phase.
 *
 * Expected category counts (the regression anchor for the exhaustive test):
 *   royalFlush        4
 *   straightFlush    36
 *   fourKind        624
 *   fullHouse      3,744
 *   flush          5,108
 *   straight      10,200
 *   threeKind     54,912
 *   twoPair      123,552
 *   pairJacksOrBetter (J/Q/K/A pairs) 337,920
 *   (remaining 2,062,860 hands pay nothing)
 */
import { Card, rank } from '../cards';
import { HandRank, PayTable, payoutFor } from './types';

export interface Classification {
  hand: HandRank;
  /** Indices (0..4) of cards comprising the paying hand — for display. */
  parts: number[];
}

function isStraightRanks(sortedUnique: number[]): boolean {
  // sortedUnique ascending, all distinct. Ace plays high OR low (A-2-3-4-5).
  if (sortedUnique.length !== 5) return false;
  let ok = true;
  for (let i = 1; i < 5; i++) if (sortedUnique[i] !== sortedUnique[i - 1] + 1) ok = false;
  if (ok) return true;
  // wheel: A,2,3,4,5 → ranks [14,2,3,4,5]; treat ace as 1
  const asWheel = sortedUnique.map((r) => (r === 14 ? 1 : r));
  const sorted = [...asWheel].sort((a, b) => a - b);
  for (let i = 1; i < 5; i++) if (sorted[i] !== sorted[i - 1] + 1) return false;
  return true;
}

export function classify(cards: Card[]): Classification {
  if (cards.length !== 5) throw new Error('classify needs exactly 5 cards');

  const ranks = cards.map(rank);
  const rankCount = new Map<number, number>();
  for (const r of ranks) rankCount.set(r, (rankCount.get(r) ?? 0) + 1);

  // Group indices by rank, descending by count then rank.
  const groups = [...rankCount.entries()]
    .map(([r, n]) => ({ r, n, idx: cards.flatMap((_, i) => (rank(cards[i]) === r ? [i] : [])) }))
    .sort((a, b) => b.n - a.n || b.r - a.r);

  const counts = groups.map((g) => g.n).sort((a, b) => b - a);
  const isFlush = cards.every((c) => (c & 3) === (cards[0] & 3));
  const uniqueRanks = [...rankCount.keys()].sort((a, b) => a - b);
  const isStraight = isStraightRanks(uniqueRanks);

  const all = [0, 1, 2, 3, 4];

  // Royal flush: A-K-Q-J-10 same suit.
  if (isFlush && isStraight && uniqueRanks[0] === 10 && uniqueRanks[4] === 14) {
    return { hand: 'royalFlush', parts: all };
  }
  if (isFlush && isStraight) return { hand: 'straightFlush', parts: all };
  if (counts[0] === 4) {
    const g = groups.find((x) => x.n === 4)!;
    return { hand: 'fourKind', parts: g.idx };
  }
  if (counts[0] === 3 && counts[1] === 2) {
    const trip = groups.find((x) => x.n === 3)!;
    const pair = groups.find((x) => x.n === 2)!;
    return { hand: 'fullHouse', parts: [...trip.idx, ...pair.idx] };
  }
  if (isFlush) return { hand: 'flush', parts: all };
  if (isStraight) return { hand: 'straight', parts: all };
  if (counts[0] === 3) {
    const g = groups.find((x) => x.n === 3)!;
    return { hand: 'threeKind', parts: g.idx };
  }
  if (counts[0] === 2 && counts[1] === 2) {
    const pairs = groups.filter((x) => x.n === 2).sort((a, b) => b.r - a.r);
    return { hand: 'twoPair', parts: [...pairs[0].idx, ...pairs[1].idx] };
  }
  if (counts[0] === 2) {
    const g = groups.find((x) => x.n === 2)!;
    if (g.r >= 11) return { hand: 'pairJacksOrBetter', parts: g.idx };
    return { hand: 'highCard', parts: [] };
  }
  return { hand: 'highCard', parts: [] };
}

/** True if the hand is a paying Jacks-or-Better-or-better hand. */
export function isPayable(hand: HandRank): boolean {
  return hand !== 'highCard';
}

/**
 * Auto-hold mask for the highest paying hand currently dealt.
 * Holds only the cards comprising that paying hand (`classify(cards).parts`),
 * or all `false` when the dealt hand does not pay.
 */
export function autoHoldPayingHand(cards: Card[], table?: PayTable): boolean[] {
  const held = [false, false, false, false, false];
  const cls = classify(cards);
  if (!isPayable(cls.hand)) return held;
  if (table && payoutFor(table, cls.hand, 1) <= 0) return held;
  for (const i of cls.parts) held[i] = true;
  return held;
}
