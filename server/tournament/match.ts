/**
 * Tournament match orchestration — pure rules, no Worker/Durable-Object APIs
 * (unit-testable under vitest/node). The Durable Object (./room.ts) owns the
 * sockets and persistence; this class owns the game.
 *
 * Credit model (both games):
 *  - The stake is committed at deal (deducted from the player's credits).
 *  - At settlement the engine's net P&L is applied back. Blackjack nets are
 *    ±stake / +2×stake (BJ); JoB nets are payout − coins. A player is out the
 *    moment their credits hit 0 or below.
 *  - Bets are fixed at TOURNAMENT_BET; a player with fewer credits goes all-in
 *    for whatever they have (double/split are then simply unaffordable).
 */
import { freshDeck } from '../../src/core/cards';
import { RNG, shuffle } from '../../src/core/rng';
import { BlackjackAction } from '../../src/core/blackjack/types';
import {
  GameSel,
  HANDS_PER_ROUND,
  MatchView,
  TOURNAMENT_BET,
  TOURNAMENT_LOSE_PRIZE_RATIO,
  TOURNAMENT_START_CREDITS,
  TOURNAMENT_WIN_PRIZE_PER_ROUND,
} from '../../src/net/protocol';
import { actBJ, dealBJ, legalActionsBJ, settleBJ } from './bj';
import { dealJOB, setHolds, settleJOB } from './jobj';
import { currentGameFor, makePlayer, MatchState, TBJState, TJOBState } from './types';
import { viewFor } from './view';

export interface MatchConfig {
  rounds: number;
  games: GameSel;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  /** False when the intent was accepted as a no-op (nothing mutated). */
  changed?: boolean;
}

const MAX_ROUNDS = 99;

function clampRounds(n: number): number {
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(MAX_ROUNDS, Math.floor(n)));
}

function cleanName(name: string | undefined, fallback: string): string {
  const t = (name ?? '').trim().slice(0, 24);
  return t || fallback;
}

export class Match {
  state: MatchState;
  private rng: RNG;

  constructor(roomId: string, config: MatchConfig, rng: RNG = () => Math.random()) {
    this.rng = rng;
    this.state = {
      roomId,
      matchId: 0,
      config: { rounds: clampRounds(config.rounds), games: config.games },
      phase: 'lobby',
      players: [makePlayer('Host'), makePlayer('Guest')],
      hostPresent: false,
      guestPresent: false,
      round: 0,
      handInRound: 0,
      handCounter: 0,
      hand: null,
      winner: null,
      winReason: null,
      rewards: null,
    };
  }

  /** Rebind a persisted state (fresh RNG — the server need not be reproducible). */
  static restore(state: MatchState, rng: RNG = () => Math.random()): Match {
    const m = new Match(state.roomId, state.config, rng);
    m.state = {
      ...state,
      matchId: typeof state.matchId === 'number' ? state.matchId : 0,
      rewards: state.rewards ?? null,
    };
    return m;
  }

  get totalHands(): number {
    return this.state.config.rounds * HANDS_PER_ROUND;
  }

  // --- seating ---------------------------------------------------------------

  /** Claim a seat. Fails if the seat is taken by a *connected* player. */
  attach(role: 0 | 1, name?: string): ActionResult {
    const s = this.state;
    const taken = role === 0 ? s.hostPresent : s.guestPresent;
    if (taken && s.players[role].connected) {
      return { ok: false, error: 'seat-taken' };
    }
    s.players[role].name = cleanName(name, role === 0 ? 'Host' : 'Guest');
    s.players[role].connected = true;
    if (role === 0) s.hostPresent = true;
    else s.guestPresent = true;
    return { ok: true };
  }

  /** Mark a seat disconnected (socket went away). Returns true if the seat
   *  was previously connected. The match is kept so the player can reconnect
   *  with the room code; the DO's forfeit alarm decides the ultimate fate if
   *  they never come back. */
  detach(role: 0 | 1): boolean {
    if (!this.state.players[role].connected) return false;
    this.state.players[role].connected = false;
    return true;
  }

  // --- match lifecycle ---------------------------------------------------------

  /** Host starts (or restarts after a finished match) the tournament. */
  start(): ActionResult {
    const s = this.state;
    if (!s.hostPresent || !s.guestPresent) return { ok: false, error: 'waiting-for-player' };
    if (!s.players[0].connected || !s.players[1].connected) {
      return { ok: false, error: 'waiting-for-player' };
    }
    if (s.phase !== 'lobby' && s.phase !== 'over') return { ok: false, error: 'already-running' };
    for (const p of s.players) {
      p.credits = TOURNAMENT_START_CREDITS;
      p.ready = false;
      p.holdsConfirmed = false;
      p.holds = [false, false, false, false, false];
    }
    s.matchId = (s.matchId ?? 0) + 1;
    s.round = 0;
    s.handInRound = 0;
    s.handCounter = 0;
    s.hand = null;
    s.winner = null;
    s.winReason = null;
    s.rewards = null;
    s.phase = 'playing';
    this.dealHand();
    return { ok: true };
  }

  private dealHand(): void {
    const s = this.state;
    s.handCounter += 1;
    s.handInRound = ((s.handCounter - 1) % HANDS_PER_ROUND) + 1;
    s.round = Math.floor((s.handCounter - 1) / HANDS_PER_ROUND) + 1;
    const game = currentGameFor(s.handInRound, s.config.games);
    for (const p of s.players) {
      p.ready = false;
      p.holdsConfirmed = false;
      p.holds = [false, false, false, false, false];
    }

    // One randomized deck per hand, duplicated inside dealBJ / dealJOB so both
    // players are tested on the exact same deck sequence.
    const deck = shuffle(freshDeck(), this.rng);
    // Bets are clamped to available credits (all-in); in a live match a player
    // at 0 credits is already eliminated at the previous settle, so this only
    // ever produces a smaller — never a negative — stake.
    const stake = (p: 0 | 1): number =>
      Math.max(0, Math.min(TOURNAMENT_BET, s.players[p].credits));
    if (game === 'bj') {
      const bets: [number, number] = [stake(0), stake(1)];
      s.players[0].credits -= bets[0];
      s.players[1].credits -= bets[1];
      const st = dealBJ(deck, bets);
      s.hand = { game: 'bj', state: st };
      if (st.phase === 'settled') this.finishHand(); // dealer natural
      else s.phase = 'playing';
    } else {
      const coins: [number, number] = [stake(0), stake(1)];
      s.players[0].credits -= coins[0];
      s.players[1].credits -= coins[1];
      const st = dealJOB(deck, coins);
      s.hand = { game: 'jobj', state: st };
      s.phase = 'playing';
    }
  }

  /** A hand just settled: pay out gross returns, then move to 'settling' — or
   *  end the match on a bust.
   *
   *  Credit accounting per hand: the stake was committed at deal (and again for
   *  each double/split), so settlement credits the GROSS return:
   *   - Blackjack: per hand, gross = net + bet  (lose 0 · push bet · win 2×bet
   *     · natural 3×bet), which makes the hand's true P&L exactly `net`.
   *   - JoB: gross = payout (the locked paytable is already gross-of-stake).
   */
  private finishHand(): void {
    const s = this.state;
    if (s.hand) {
      if (s.hand.game === 'bj') {
        const st = s.hand.state as TBJState;
        for (const p of [0, 1] as const) {
          s.players[p].credits += st.hands[p].reduce((sum, h) => sum + h.net + h.bet, 0);
        }
      } else {
        const st = s.hand.state as TJOBState;
        if (st.results) {
          s.players[0].credits += st.results[0].payout;
          s.players[1].credits += st.results[1].payout;
        }
      }
    }
    s.phase = 'settling';
    const dead0 = s.players[0].credits <= 0;
    const dead1 = s.players[1].credits <= 0;
    if (dead0 && dead1) this.endMatch(null, 'both players busted');
    else if (dead0) this.endMatch(1, 'opponent busted');
    else if (dead1) this.endMatch(0, 'opponent busted');
  }

  private endMatch(winner: 0 | 1 | null, reason: string, isForfeit = false): void {
    const s = this.state;
    s.phase = 'over';
    s.winner = winner;
    s.winReason = reason;
    if (isForfeit) {
      if (winner === null) {
        s.rewards = [0, 0];
      } else {
        const effRounds = Math.min(s.config.rounds, Math.max(0.25, s.handCounter / HANDS_PER_ROUND));
        const winPrize = Math.round(TOURNAMENT_WIN_PRIZE_PER_ROUND * effRounds);
        s.rewards = winner === 0 ? [winPrize, 0] : [0, winPrize];
      }
    } else {
      const winPrize = s.config.rounds * TOURNAMENT_WIN_PRIZE_PER_ROUND;
      const losePrize = Math.round(winPrize * TOURNAMENT_LOSE_PRIZE_RATIO);
      const drawPrize = Math.round(winPrize * ((1 + TOURNAMENT_LOSE_PRIZE_RATIO) / 2));
      if (winner === 0) s.rewards = [winPrize, losePrize];
      else if (winner === 1) s.rewards = [losePrize, winPrize];
      else s.rewards = [drawPrize, drawPrize];
    }
    for (const p of s.players) p.ready = false;
  }

  /** Forfeit a disconnected player once the grace period expires. */
  forfeit(): ActionResult {
    const s = this.state;
    if (s.phase !== 'playing' && s.phase !== 'settling') return { ok: false, error: 'not-live' };
    const disc0 = !s.players[0].connected;
    const disc1 = !s.players[1].connected;
    if (disc0 && disc1) {
      this.endMatch(null, 'both players left', true);
      return { ok: true };
    }
    if (disc0) {
      this.endMatch(1, 'opponent disconnected', true);
      return { ok: true };
    }
    if (disc1) {
      this.endMatch(0, 'opponent disconnected', true);
      return { ok: true };
    }
    return { ok: false, error: 'nobody-disconnected' };
  }

  // --- client intents ------------------------------------------------------------

  /** Blackjack action for a player who still has an incomplete hand. */
  action(role: 0 | 1, action: BlackjackAction): ActionResult {
    const s = this.state;
    if (s.phase !== 'playing' || !s.hand || s.hand.game !== 'bj') {
      return { ok: false, error: 'no-hand' };
    }
    const st = s.hand.state as TBJState;
    if (st.playerDone[role]) {
      return { ok: false, error: 'hand-done' };
    }
    if (!legalActionsBJ(st, role).includes(action)) return { ok: false, error: 'illegal-action' };
    const hand = st.hands[role][st.activeHand[role]];
    if ((action === 'double' || action === 'split') && s.players[role].credits < hand.bet) {
      return { ok: false, error: 'not-enough-credits' };
    }
    // Commit the extra stake before the engine doubles/splits the hand.
    if (action === 'double' || action === 'split') s.players[role].credits -= hand.bet;
    actBJ(st, role, action);
    if (st.phase === 'dealer') settleBJ(st);
    if (st.phase === 'settled') this.finishHand();
    return { ok: true };
  }

  /** JoB: record a (not-yet-confirmed) hold selection. */
  holds(role: 0 | 1, holds: boolean[]): ActionResult {
    const s = this.state;
    if (s.phase !== 'playing' || !s.hand || s.hand.game !== 'jobj') {
      return { ok: false, error: 'no-hand' };
    }
    const st = s.hand.state as TJOBState;
    if (st.phase !== 'holds' || s.players[role].holdsConfirmed) {
      return { ok: false, error: 'too-late' };
    }
    const cur = st.held[role];
    let same = true;
    for (let i = 0; i < 5; i++) {
      if (!!holds[i] !== cur[i]) {
        same = false;
        break;
      }
    }
    if (same) return { ok: true, changed: false };
    setHolds(st, role, holds);
    return { ok: true };
  }

  /**
   * JoB: confirm the current hold selection (optionally supplying the final
   * holds in the same message to avoid extra round-trips). Settling phase:
   * signal readiness for the next hand.
   */
  ready(role: 0 | 1, holds?: boolean[]): ActionResult {
    const s = this.state;
    const p = s.players[role];
    if (s.phase === 'playing' && s.hand?.game === 'jobj') {
      const st = s.hand.state as TJOBState;
      if (st.phase !== 'holds') return { ok: false, error: 'too-late' };
      if (p.holdsConfirmed) return { ok: true, changed: false };
      if (holds) setHolds(st, role, holds);
      p.holdsConfirmed = true;
      if (s.players[0].holdsConfirmed && s.players[1].holdsConfirmed) {
        settleJOB(st);
        this.finishHand();
      }
      return { ok: true };
    }
    if (s.phase === 'settling') {
      if (p.ready) return { ok: true, changed: false };
      p.ready = true;
      if (s.players[0].ready && s.players[1].ready) {
        if (s.handCounter >= this.totalHands) {
          const [a, b] = [s.players[0].credits, s.players[1].credits];
          if (a === b) this.endMatch(null, 'draw — equal credits');
          else this.endMatch(a > b ? 0 : 1, 'most credits');
        } else {
          this.dealHand();
        }
      }
      return { ok: true };
    }
    return { ok: false, error: 'nothing-to-confirm' };
  }

  // --- views ---------------------------------------------------------------------

  /** The per-player filtered view (hidden cards never cross the wire). */
  view(role: 0 | 1): MatchView {
    return viewFor(this.state, role);
  }
}
