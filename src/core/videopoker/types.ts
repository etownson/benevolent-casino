/**
 * Video poker (Jacks or Better) — types and paytable configuration.
 *
 * Card encoding matches src/core/cards.ts (0..51, rank 2..14).
 */

export type HandRank =
  | 'highCard'
  | 'pairJacksOrBetter'
  | 'twoPair'
  | 'threeKind'
  | 'straight'
  | 'flush'
  | 'fullHouse'
  | 'fourKind'
  | 'straightFlush'
  | 'royalFlush';

/**
 * Paytable = credits won per coin bet, indexed by coins wagered (1..5).
 * All JoB tables pay linearly except the royal flush, which is boosted at
 * max coins (the classic incentive): 250×/coin for 1–4 coins, 800×/coin at 5.
 */
export interface PayTable {
  name: string;
  /** Credits per coin, by rank (excluding royal — see royalPerCoin). */
  pays: Record<Exclude<HandRank, 'royalFlush' | 'highCard'>, number>;
  /** Royal flush credits per coin when betting 1–4 coins. */
  royalShort: number;
  /** Royal flush credits per coin at max coins (5). */
  royalMax: number;
  maxCoins: number;
}

/** The Benevolent launch table: boosted low/mid pays for lower variance & strong +EV.
 *  JoB 1×, Two Pair 3×, Trips 4×, Straight 5×, Flush 9×, Full House 12×, Quads 25×, SF 50×, Royal 250×/800×. */
export const JOB_BENEVOLENT: PayTable = {
  name: 'Benevolent Jacks or Better',
  pays: {
    pairJacksOrBetter: 1,
    twoPair: 3,
    threeKind: 4,
    straight: 5,
    flush: 9,
    fullHouse: 12,
    fourKind: 25,
    straightFlush: 50,
  },
  royalShort: 250,
  royalMax: 800,
  maxCoins: 5,
};

/** Legacy 12/9 table (kept as reference for sims). */
export const JOB_12_9: PayTable = {
  name: 'Jacks or Better 12/9',
  pays: {
    pairJacksOrBetter: 1,
    twoPair: 2,
    threeKind: 3,
    straight: 4,
    flush: 9,
    fullHouse: 12,
    fourKind: 25,
    straightFlush: 50,
  },
  royalShort: 250,
  royalMax: 800,
  maxCoins: 5,
};

/** Reference 9/6 table (used by the verification harness as a baseline). */
export const JOB_9_6: PayTable = {
  name: 'Jacks or Better 9/6',
  pays: {
    pairJacksOrBetter: 1,
    twoPair: 2,
    threeKind: 3,
    straight: 4,
    flush: 6,
    fullHouse: 9,
    fourKind: 25,
    straightFlush: 50,
  },
  royalShort: 250,
  royalMax: 800,
  maxCoins: 5,
};

/** Intermediate tables used in the paytable sweep sims. */
export const JOB_10_6: PayTable = { ...JOB_9_6, name: '10/6', pays: { ...JOB_9_6.pays, fullHouse: 10 } };
export const JOB_10_7: PayTable = { ...JOB_9_6, name: '10/7', pays: { ...JOB_9_6.pays, fullHouse: 10, flush: 7 } };
export const JOB_11_8: PayTable = { ...JOB_9_6, name: '11/8', pays: { ...JOB_9_6.pays, fullHouse: 11, flush: 8 } };
export const JOB_13_10: PayTable = { ...JOB_9_6, name: '13/10', pays: { ...JOB_9_6.pays, fullHouse: 13, flush: 10 } };

/** Total credits won for a final hand at a given bet. Royal scales with coins. */
export function payoutFor(table: PayTable, hand: HandRank, coins: number): number {
  if (hand === 'highCard') return 0;
  if (hand === 'royalFlush') {
    const perCoin = coins >= table.maxCoins ? table.royalMax : table.royalShort;
    return perCoin * coins;
  }
  return table.pays[hand] * coins;
}
