/**
 * Server-internal tournament state. This is the authoritative shape persisted
 * in the Durable Object; clients never see it directly (they receive a filtered
 * MatchView — see ./view.ts).
 */
import { Card } from '../../src/core/cards';
import { BlackjackAction, HandResult } from '../../src/core/blackjack/types';
import { HandRank } from '../../src/core/videopoker/types';
import { CurrentGame, GameSel, MatchPhase, TOURNAMENT_START_CREDITS } from '../../src/net/protocol';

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
  /** Per-player duplicate copies of the hand's shuffled 52-card deck.
   *  Each player draws from the top (pop()) of their own copy; the shared
   *  dealer draws from the opposite end (shift()) of both copies so both
   *  players face the exact same dealer total with zero duplicate cards. */
  decks: [Card[], Card[]];
  /** Initial stake posted at deal per player (used to mask opponent mid-hand
   *  doubles/splits until settlement). */
  bets: [number, number];
  dealerUp: Card;
  dealerHole: Card;
  dealerDrawn: Card[];
  /** hands[playerIndex] = that player's (possibly split) hands. */
  hands: [TBJHand[], TBJHand[]];
  /** Per-player active hand index (for split hands). */
  activeHand: [number, number];
  /** Whether each player has finished acting on all of their hands. */
  playerDone: [boolean, boolean];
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
  /** Per-player duplicate copies of the hand's shuffled 52-card deck. */
  decks: [Card[], Card[]];
  /** Wager per player (credits committed at deal; all-in if < TOURNAMENT_BET). */
  coins: [number, number];
  /** As dealt (5 each — identical for both players). */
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
  /** Incremented each time a match starts (rematches get a new id for reward deduplication). */
  matchId: number;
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
  /** Monotonic hand counter across the whole match (drives the RNG seed). */
  handCounter: number;
  hand: ActiveHand | null;
  winner: 0 | 1 | null;
  winReason: string | null;
  /** Bankroll credits awarded to [host, guest] once the match ends. */
  rewards: [number, number] | null;
}

export function makePlayer(name: string): PlayerState {
  return {
    name,
    credits: TOURNAMENT_START_CREDITS,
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
