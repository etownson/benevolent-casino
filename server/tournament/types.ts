/**
 * Server-internal tournament state. This is the authoritative shape persisted
 * in the Durable Object; clients never see it directly (they receive a filtered
 * MatchView — see ./view.ts).
 */
import { Card } from '../../src/core/cards';
import { BlackjackAction, HandResult } from '../../src/core/blackjack/types';
import { HandRank } from '../../src/core/videopoker/types';
import { CurrentGame, GameSel, MatchPhase } from '../../src/net/protocol';

export interface PlayerState {
  name: string;
  credits: number;
  connected: boolean;
  /** Settlement pacing: pressed READY for the next hand. */
  ready: boolean;
  /** JoB: confirmed hold decision for the current hand. */
  holdsConfirmed: boolean;
  /** JoB: this player's hold selection (only meaningful while unconfirmed). */
  holds: boolean[];
}

/** A single blackjack hand for one player (split creates several). */
export interface TBJHand {
  cards: Card[];
  bet: number;
  done: boolean;
  doubled: boolean;
  fromSplit: boolean;
  result: HandResult | null;
  /** Net profit for this hand, filled at settlement. */
  net: number;
}

export interface TBJState {
  /** Shared single deck; draw with pop(). Empty when exhausted (shouldn't happen). */
  deck: Card[];
  dealerUp: Card;
  dealerHole: Card;
  dealerDrawn: Card[];
  /** hands[playerIndex] = that player's (possibly split) hands. */
  hands: [TBJHand[], TBJHand[]];
  /** Whose turn to act; null once both are done (dealer/settled). */
  turn: 0 | 1 | null;
  activeHand: number;
  phase: 'player' | 'dealer' | 'settled';
  dealerBJ: boolean;
  peeked: boolean;
  /** Per-hand net profit per player, filled at settlement. */
  nets: [number, number];
}

export interface TJOBResult {
  hand: HandRank;
  payout: number;
  net: number;
}

export interface TJOBState {
  deck: Card[];
  /** Wager per player (credits committed at deal; all-in if < TOURNAMENT_BET). */
  coins: [number, number];
  /** As dealt (5 each). */
  initial: [Card[], Card[]];
  /** Current cards after the draw. */
  hand: [Card[], Card[]];
  held: [boolean[], boolean[]];
  drawn: [Card[], Card[]];
  phase: 'holds' | 'settled';
  results: [TJOBResult, TJOBResult] | null;
}

export type ActiveHand =
  | { game: 'bj'; state: TBJState }
  | { game: 'jobj'; state: TJOBState };

export interface MatchState {
  roomId: string;
  config: { rounds: number; games: GameSel };
  phase: MatchPhase;
  /** players[0] = host, players[1] = guest. */
  players: [PlayerState, PlayerState];
  hostPresent: boolean;
  guestPresent: boolean;
  /** 1-based round number. */
  round: number;
  /** 1-based hand index within the round (1..HANDS_PER_ROUND). */
  handInRound: number;
  /** Who acts/deals first this hand — alternates every hand for fairness. */
  firstActor: 0 | 1;
  /** Monotonic hand counter across the whole match (drives the RNG seed). */
  handCounter: number;
  hand: ActiveHand | null;
  winner: 0 | 1 | null;
  winReason: string | null;
}

export function makePlayer(name: string): PlayerState {
  return {
    name,
    credits: 0, // set by createMatch from the shared constant
    connected: false,
    ready: false,
    holdsConfirmed: false,
    holds: [false, false, false, false, false],
  };
}

export function currentGameFor(handInRound: number, games: GameSel): CurrentGame {
  if (games === 'both') {
    return handInRound <= 20 ? 'bj' : 'jobj';
  }
  return games === 'bj' ? 'bj' : 'jobj';
}

export type { BlackjackAction, Card };
