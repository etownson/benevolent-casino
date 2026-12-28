import { Card } from '../cards';

export type BlackjackAction = 'hit' | 'stand' | 'double' | 'split' | 'surrender';

export type HandResult = 'win' | 'lose' | 'push' | 'bust' | 'blackjack' | 'surrender';

export type BlackjackPhase = 'betting' | 'player' | 'settling';

export interface BJHand {
  cards: Card[];
  bet: number;
  done: boolean;
  doubled: boolean;
  fromSplit: boolean;
  surrendered: boolean;
  result: HandResult | null;
}

export interface BlackjackConfig {
  /** Blackjack payout multiplier (net win per unit bet). Locked: 2. */
  blackjackPays: number;
  /** Dealer hits soft 17. Locked: false (S17). */
  dealerHitsSoft17: boolean;
  /** Double after split allowed. Locked: true. */
  doubleAfterSplit: boolean;
  /** Max total hands when splitting. Locked: 4. */
  maxHands: number;
  /** Split aces receive one card only. Locked: true. */
  acesSplitOneCard: boolean;
  /** Late surrender allowed. Locked: true. */
  lateSurrender: boolean;
  /** Reshuffle before a round when this many cards (or fewer) remain. Locked: 6. */
  reshuffleAt: number;
}

export const DEFAULT_BJ_CONFIG: BlackjackConfig = {
  blackjackPays: 2,
  dealerHitsSoft17: false,
  doubleAfterSplit: true,
  maxHands: 4,
  acesSplitOneCard: true,
  lateSurrender: true,
  reshuffleAt: 6,
};

export type BlackjackEventType = 'deal' | 'settle' | 'split' | 'hit' | 'stand' | 'double' | 'surrender';

export type BlackjackEvent =
  | { type: 'deal' }
  | { type: 'settle'; net: number; detail: string[] }
  | { type: 'split' }
  | { type: 'hit' }
  | { type: 'stand' }
  | { type: 'double' }
  | { type: 'surrender' };

export interface BlackjackState {
  config: BlackjackConfig;
  /** Remaining shoe (top = end of array). Empty → reshuffle on next draw. */
  shoe: Card[];
  /** Cards drawn since last shuffle (for penetration display). */
  shoeUsed: number;
  dealerUp: Card | null;
  dealerHole: Card | null;
  /** Cards the dealer drew while hitting to 17+ (revealed only at settling). */
  dealerDrawn: Card[];
  playerHands: BJHand[];
  activeHand: number;
  phase: BlackjackPhase;
  insuranceAvailable: boolean;
  insuranceBet: number;
  lastEvent: BlackjackEvent | null;
  /** Dealer checked hole card for blackjack (locked rule: always peeks). */
  peeked: boolean;
  dealerBlackjack: boolean;
}
