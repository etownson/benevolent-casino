/**
 * JoB hand classifier — the exactness anchor.
 *
 * The exhaustive pass enumerates all C(52,5) = 2,598,960 five-card hands and
 * pins the category counts to the textbook values (the same regression anchor
 * `sim/verify.ts` uses). Any change to classify.ts that shifts a single hand
 * fails here.
 */
import { describe, it, expect } from 'vitest';
import { classify } from '../src/core/videopoker/classify';
import { HandRank } from '../src/core/videopoker/types';
import { c } from './helpers';

const EXPECTED: Record<HandRank, number> = {
  royalFlush: 4,
  straightFlush: 36,
  fourKind: 624,
  fullHouse: 3744,
  flush: 5108,
  straight: 10200,
  threeKind: 54912,
  twoPair: 123552,
  pairJacksOrBetter: 337920,
  highCard: 2062860,
};

describe('classifier — exhaustive over all C(52,5) hands', () => {
  it(
    'matches the textbook category counts exactly',
    () => {
      const counts = Object.fromEntries(Object.keys(EXPECTED).map((k) => [k, 0])) as Record<HandRank, number>;
      let n = 0;
      for (let a = 0; a < 52; a++)
        for (let b = a + 1; b < 52; b++)
          for (let d = b + 1; d < 52; d++)
            for (let e = d + 1; e < 52; e++)
              for (let f = e + 1; f < 52; f++) {
                counts[classify([a, b, d, e, f]).hand]++;
                n++;
              }
      expect(n).toBe(2598960);
      for (const [hand, expected] of Object.entries(EXPECTED)) {
        expect(counts[hand as HandRank], hand).toBe(expected);
      }
    },
    120_000,
  );
});

describe('classifier — spot checks', () => {
  it('recognizes a royal flush (and only 4 exist per deck set)', () => {
    const cls = classify([c(14, 3), c(13, 3), c(12, 3), c(11, 3), c(10, 3)]); // A K Q J 10 ♠
    expect(cls.hand).toBe('royalFlush');
    expect([...cls.parts].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);
  });

  it('treats A-2-3-4-5 suited as a straight flush, not royal', () => {
    const cls = classify([c(14, 2), c(2, 2), c(3, 2), c(4, 2), c(5, 2)]); // A 2 3 4 5 ♥
    expect(cls.hand).toBe('straightFlush');
  });

  it('treats A-2-3-4-5 mixed suits as a straight (the wheel)', () => {
    const cls = classify([c(14, 0), c(2, 1), c(3, 2), c(4, 3), c(5, 0)]);
    expect(cls.hand).toBe('straight');
  });

  it('treats 10-J-Q-K-A as the highest straight', () => {
    const cls = classify([c(10, 0), c(11, 1), c(12, 2), c(13, 3), c(14, 0)]);
    expect(cls.hand).toBe('straight');
  });

  it('accepts 9-10-J-Q-K as a straight; rejects A-2-3-4-6 as no hand', () => {
    expect(classify([c(9, 0), c(10, 1), c(11, 2), c(12, 3), c(13, 0)]).hand).toBe('straight');
    expect(classify([c(14, 0), c(2, 1), c(3, 2), c(4, 3), c(6, 0)]).hand).toBe('highCard');
  });

  it('pair of nines pays nothing (Jacks or Better)', () => {
    expect(classify([c(9, 0), c(9, 1), c(2, 2), c(5, 3), c(8, 0)]).hand).toBe('highCard');
  });

  it('pair of tens does NOT pay — only J/Q/K/A pairs qualify (Jacks or Better)', () => {
    expect(classify([c(10, 0), c(10, 1), c(2, 2), c(5, 3), c(8, 0)]).hand).toBe('highCard');
    expect(classify([c(11, 0), c(11, 1), c(2, 2), c(5, 3), c(8, 0)]).hand).toBe('pairJacksOrBetter');
    expect(classify([c(14, 0), c(14, 1), c(2, 2), c(5, 3), c(8, 0)]).hand).toBe('pairJacksOrBetter');
  });

  it('three of a kind: parts are exactly the trips, kicker excluded', () => {
    const cls = classify([c(7, 3), c(7, 2), c(7, 1), c(2, 0), c(5, 1)]);
    expect(cls.hand).toBe('threeKind');
    expect([...cls.parts].sort((a, b) => a - b)).toEqual([0, 1, 2]);
  });

  it('two pair: parts are the four pairing cards, kicker excluded', () => {
    const cls = classify([c(11, 3), c(11, 2), c(4, 0), c(4, 1), c(14, 3)]);
    expect(cls.hand).toBe('twoPair');
    expect([...cls.parts].sort((a, b) => a - b)).toEqual([0, 1, 2, 3]);
  });

  it('full house beats flush; flush beats straight', () => {
    expect(classify([c(7, 0), c(7, 1), c(7, 2), c(2, 3), c(2, 0)]).hand).toBe('fullHouse');
    expect(classify([c(14, 1), c(13, 1), c(9, 1), c(6, 1), c(2, 1)]).hand).toBe('flush');
    expect(classify([c(5, 0), c(6, 1), c(7, 2), c(8, 3), c(9, 0)]).hand).toBe('straight');
  });

  it('four of a kind detected with kicker', () => {
    expect(classify([c(12, 0), c(12, 1), c(12, 2), c(12, 3), c(9, 0)]).hand).toBe('fourKind');
  });
});