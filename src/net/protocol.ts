/**
 * Tournament wire protocol — shared by the browser client (src/net) and the
 * Cloudflare Worker / Durable Object server (server/). One source of truth so
 * the two sides can never drift.
 *
 * Design notes:
 *  - The server is authoritative. Clients send intents; the server computes
 *    state and pushes a *per-player filtered view* (hidden cards never cross
 *    the wire — see server/tournament/view.ts).
 *  - Every message is a small JSON object tagged with `t`.
 */
import { Card } from '../core/cards';
import { BlackjackAction, HandResult } from '../core/blackjack/types';
import { HandRank } from '../core/videopoker/types';

// --- shared constants -------------------------------------------------------

/** Credits wagered on every tournament hand (both games). Locked. */
export const TOURNAMENT_BET = 5;
/** Hands per round. Locked by spec. */
export const HANDS_PER_ROUND = 40;
/** Starting credits for each player. Matches the solo bankroll. */
export const TOURNAMENT_START_CREDITS = 500;
/** Blackjack hands per round when both games are selected (then JoB). */
export const BJ_HANDS_PER_ROUND = 20;
/** Bankroll credits awarded to the tournament winner per round played. */
export const TOURNAMENT_WIN_PRIZE_PER_ROUND = 400;
/** Runner-up receives 50% of the winner's prize added to their persistent bankroll. */
export const TOURNAMENT_LOSE_PRIZE_RATIO = 0.5;

/** Which machines are in the tournament. */
export type GameSel = 'bj' | 'jobj' | 'both';

/** Match lifecycle, as seen by clients. */
export type MatchPhase = 'lobby' | 'playing' | 'settling' | 'over';

/** The game being played on the current hand. */
export type CurrentGame = 'bj' | 'jobj';

// --- client → server --------------------------------------------------------

export interface CreateMatch {
  rounds: number;
  games: GameSel;
}

export type ClientMsg =
  | { t: 'hello'; role: 'host' | 'guest'; name?: string; create?: CreateMatch }
  | { t: 'start' }
  | { t: 'action'; action: BlackjackAction }
  | { t: 'holds'; holds: boolean[] }
  | { t: 'ready'; holds?: boolean[] }
  | { t: 'leave' };

// --- server → client --------------------------------------------------------

export interface PlayerView {
  name: string;
  credits: number;
  connected: boolean;
  isYou: boolean;
}

/** One player's blackjack hand as visible to the viewing client. */
export interface ViewBJHand {
  /** Card values — present only for your own hand, or anyone's once settled. */
  cards: Card[];
  /** True when the cards are still concealed (opponent, mid-hand). */
  hidden: boolean;
  cardCount: number;
  bet: number;
  total: number | null;
  soft: boolean;
  result: HandResult | null;
  net: number | null;
}

export interface ViewBJ {
  dealerUp: Card;
  /** null until the hand settles. */
  dealerHole: Card | null;
  dealerDrawn: Card[];
  dealerTotal: number | null;
  dealerBJ: boolean;
  /** Indexed by player (0 = host, 1 = guest). Concealed until settled. */
  hands: [ViewBJHand[], ViewBJHand[]];
  /** Whether each player has finished acting on all their hands. */
  done: [boolean, boolean];
  /** The viewing client's active split hand index (meaningful while !done[you]). */
  activeHand: number;
  /** Legal actions for the viewing client right now (empty once done or settled). */
  legalActions: BlackjackAction[];
  settled: boolean;
}

/** One player's Jacks or Better hand as visible to the viewing client. */
export interface ViewJOHand {
  cards: Card[];
  hidden: boolean;
  cardCount: number;
  held: boolean[];
  result: HandRank | null;
  payout: number | null;
  net: number | null;
}

export interface ViewJOB {
  /** Indexed by player (0 = host, 1 = guest). Concealed until settled. */
  hands: [ViewJOHand, ViewJOHand];
  phase: 'holds' | 'settled';
  /** You may submit/replace your hold decision right now. */
  canHold: boolean;
  /** Your current (unsent) hold selection is tracked client-side; this is the
   *  server's record of whether you've confirmed. */
  youConfirmed: boolean;
  oppConfirmed: boolean;
  settled: boolean;
}

/** The complete, per-player view the server broadcasts after every mutation. */
export interface MatchView {
  roomId: string;
  /** Monotonic match number within this room (1, 2, …) for payout deduplication. */
  matchId: number;
  phase: MatchPhase;
  you: 0 | 1;
  config: { rounds: number; games: GameSel };
  round: number;
  handInRound: number;
  handsPerRound: number;
  /** Game on the current hand (null when there is no active hand). */
  game: CurrentGame | null;
  players: [PlayerView, PlayerView];
  bj: ViewBJ | null;
  job: ViewJOB | null;
  winner: 0 | 1 | null;
  winReason: string | null;
  /** Bankroll credits awarded to [host, guest] once the match ends (null before over). */
  rewards: [number, number] | null;
  /** Settlement pacing: who has pressed READY for the next hand. */
  youReady: boolean;
  oppReady: boolean;
}

export type ServerMsg =
  | { t: 'welcome'; view: MatchView }
  | { t: 'state'; view: MatchView }
  | { t: 'error'; code: string; message: string }
  | { t: 'opp'; status: 'joined' | 'left'; name?: string };

// --- room codes -------------------------------------------------------------

/** Unambiguous alphabet (no 0/O/1/I) for human-shareable room codes. */
export const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 5;

export function randomRoomCode(rand: () => number = Math.random): string {
  let out = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    out += ROOM_ALPHABET[Math.floor(rand() * ROOM_ALPHABET.length)];
  }
  return out;
}
