/**
 * Jacks or Better strategy — the "simple strategy" chart (99.46% on 9/6),
 * the same near-perfect tier used to validate the 12/9 paytable in the
 * design-phase simulations. Priority list (highest first; take the first
 * match — this is exactly how Wizard of Odds says to use the chart):
 *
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
 *
 * Notes:
 * - "High card" = J or higher. Suited high cards are caught by #11/#7/#2
 *   before reaching #13, so #13 only ever sees mutually unsuited high cards.
 * - 4 to an inside straight is never played as a draw (falls through to the
 *   high-card rules), matching the chart's "hands that are never played".
 * - The chart is paytable-agnostic (that's what makes it "simple"); it is the
 *   validated chart for both 9/6 and the launch 12/9 table.
 */
import { Card, rank } from '../cards';
import { Classification, classify } from './classify';

const ROYAL = new Set([10, 11, 12, 13, 14]);

function idxOf(cards: Card[], pred: (c: Card, i: number) => boolean): number[] {
  const out: number[] = [];
  cards.forEach((c, i) => {
    if (pred(c, i)) out.push(i);
  });
  return out;
}

/** Indices of cards whose rank satisfies pred, considering ace as 1 or 14. */
function rankIndices(cards: Card[], pred: (r: number) => boolean): number[] {
  return idxOf(cards, (c) => pred(rank(c)));
}

/** Same-suit cards whose ranks are all in `set`; returns indices if count >= need. */
function suitedRankGroup(cards: Card[], set: Set<number>, suit: number): number[] {
  return idxOf(cards, (c) => (c & 3) === suit && set.has(rank(c)));
}

/** Distinct ranks of the given indices, ascending. */
function sortedRanks(cards: Card[], idx: number[]): number[] {
  return idx.map((i) => rank(cards[i])).sort((a, b) => a - b);
}

/** Do the given ranks fit within a 5-rank window (1 card completes a straight)?
 *  Ace counts as 14 or 1. */
function fitsStraightWindow(ranksAsc: number[]): boolean {
  if (ranksAsc.length === 0) return false;
  const span = ranksAsc[ranksAsc.length - 1] - ranksAsc[0];
  if (span <= 4) return true;
  // wheel: ace-as-1 reinterpretation
  const low = ranksAsc.map((r) => (r === 14 ? 1 : r)).sort((a, b) => a - b);
  return low[low.length - 1] - low[0] <= 4;
}

// --- Pattern detectors (return hold indices, or null) -----------------------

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
  // group indices by rank (ace stays 14; the wheel is handled by the window check)
  const byRank = new Map<number, number[]>();
  cards.forEach((c, i) => {
    const r = rank(c);
    if (!byRank.has(r)) byRank.set(r, []);
    byRank.get(r)!.push(i);
  });
  // find 4 distinct consecutive ranks each appearing >= 1 time; choose one card per rank
  for (let r = 1; r <= 11; r++) {
    const quad = [r, r + 1, r + 2, r + 3];
    if (!quad.every((x) => byRank.has(x))) continue;
    // both ends open: completions r-1 and r+4 must be valid ranks
    if (r - 1 < 1 || r + 4 > 14) continue;
    // wheel (A-2-3-4-5) is inside, not outside — require r >= 2 so A-2-3-4 doesn't match as 10-J-Q-K/A
    if (r === 1) continue;
    // one card per rank (lowest index per rank for determinism)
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

// --- Main entry -------------------------------------------------------------

/**
 * Recommended holds for a 5-card JoB hand.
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

  // 3. dealt straight / flush → stand pat; three of a kind → keep the trips,
  //    draw two (the chart's "three of a kind" entry — drawing two is where
  //    the quads/full-house upside comes from)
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

/** Human-readable name of the hold pattern matched (for the advisor UI). */
export function describeHold(cards: Card[]): string {
  const holds = recommendHolds(cards);
  if (holds.length === 0) return 'Discard everything';
  const kept = holds.map((i) => cards[i]);
  const cls = classify(kept.length === 5 ? kept : cards);
  if (holds.length === 5) return `Keep ${cls.hand}`;
  // name the draw by checking the kept cards
  const ranks = holds.map((i) => rank(cards[i]));
  const suits = holds.map((i) => cards[i] & 3);
  const sameSuit = suits.every((s) => s === suits[0]);
  if (ranks.length === 3 && ranks[0] === ranks[1] && ranks[1] === ranks[2]) {
    return 'Three of a kind';
  }
  if (ranks.length === 4 && sameSuit) {
    if (ranks.every((r) => ROYAL.has(r))) return '4 to a royal flush';
    if (fitsStraightWindow([...ranks].sort((a, b) => a - b))) return '4 to a straight flush';
    return '4 to a flush';
  }
  if (ranks.length === 3 && sameSuit) {
    if (ranks.every((r) => ROYAL.has(r))) return '3 to a royal flush';
    if (fitsStraightWindow([...ranks].sort((a, b) => a - b))) return '3 to a straight flush';
  }
  if (ranks.length === 4) {
    const sorted = [...ranks].sort((a, b) => a - b);
    // Two pair: two distinct ranks, two cards each ([a, a, b, b], a < b).
    // The only 4-card hold with a repeated rank — quads stand pat on all five.
    if (sorted[0] === sorted[1] && sorted[2] === sorted[3] && sorted[1] !== sorted[2]) {
      return 'Two pair';
    }
    const consec = sorted.every((r, i) => i === 0 || r === sorted[i - 1] + 1);
    if (consec) return '4 to an outside straight';
  }
  if (ranks.length === 2) {
    if (ranks[0] === ranks[1]) return ranks[0] >= 11 ? 'High pair' : 'Low pair';
    if (sameSuit && ranks.every((r) => r >= 11)) return '2 suited high cards';
    if (sameSuit && ranks.includes(10) && ranks.some((r) => r >= 11 && r <= 13)) {
      return 'Suited 10/face card';
    }
    return '2 high cards';
  }
  return '1 high card';
}

export { classify };
