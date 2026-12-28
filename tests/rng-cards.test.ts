/**
 * Primitives: seeded RNG, shuffle, card encoding, Hi-Lo tags.
 * Everything downstream (sims, pins, UI) trusts these — pin them hard.
 */
import { describe, it, expect } from 'vitest';
import { mulberry32, shuffle, sampleDistinct } from '../src/core/rng';
import {
  freshDeck,
  rank,
  suit,
  rankLabel,
  cardLabel,
  hiLoValue,
} from '../src/core/cards';

import { c } from './helpers';

describe('mulberry32', () => {
  it('is deterministic per seed', () => {
    const a = mulberry32(12345);
    const b = mulberry32(12345);
    for (let i = 0; i < 1000; i++) expect(a()).toBe(b());
  });

  it('produces different sequences for different seeds', () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    let same = 0;
    for (let i = 0; i < 100; i++) if (a() === b()) same++;
    expect(same).toBeLessThan(5);
  });

  it('stays in [0, 1)', () => {
    const rng = mulberry32(0xdeadbeef);
    for (let i = 0; i < 10000; i++) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('shuffle', () => {
  it('is a permutation and deterministic per seed', () => {
    const deck = freshDeck();
    const a = shuffle([...deck], mulberry32(7));
    const b = shuffle([...deck], mulberry32(7));
    expect(a).toEqual(b);
    expect([...a].sort((x, y) => x - y)).toEqual(deck);
  });

  it('actually reorders (not identity)', () => {
    const deck = freshDeck();
    const shuffled = shuffle(deck, mulberry32(99));
    expect(shuffled).not.toEqual(freshDeck());
  });
});

describe('sampleDistinct', () => {
  it('returns k distinct values in [0, n)', () => {
    const rng = mulberry32(5);
    const s = sampleDistinct(52, 5, rng);
    expect(s).toHaveLength(5);
    expect(new Set(s).size).toBe(5);
    for (const v of s) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(52);
    }
  });
});

describe('card encoding', () => {
  it('round-trips all 52 cards', () => {
    const deck = freshDeck();
    expect(deck).toHaveLength(52);
    expect(new Set(deck).size).toBe(52);
    for (const card of deck) {
      const r = rank(card);
      const s = suit(card);
      expect(r).toBeGreaterThanOrEqual(2);
      expect(r).toBeLessThanOrEqual(14);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(3);
      expect(c(r, s)).toBe(card);
    }
  });

  it('labels ranks and cards', () => {
    expect(rankLabel(10)).toBe('10');
    expect(rankLabel(11)).toBe('J');
    expect(rankLabel(14)).toBe('A');
    expect(cardLabel(c(14, 3))).toBe('As'); // suits are ASCII: c d h s
    expect(cardLabel(c(2, 0))).toBe('2c');
    expect(cardLabel(c(11, 1))).toBe('Jd');
  });
});

describe('hiLoValue', () => {
  it('tags 2-6 as +1, 7-9 as 0, 10-A as -1', () => {
    for (let r = 2; r <= 6; r++) expect(hiLoValue(c(r, 0))).toBe(1);
    for (let r = 7; r <= 9; r++) expect(hiLoValue(c(r, 0))).toBe(0);
    for (let r = 10; r <= 14; r++) expect(hiLoValue(c(r, 0))).toBe(-1);
  });
});