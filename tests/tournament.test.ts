/**
 * Tournament server logic — pure orchestrator under vitest (no Worker/DO).
 *
 * Covers the things that must never regress:
 *  - duplicate-deck fairness (one randomized deck per hand, duplicated for
 *    each player; identical starting hands; no duplicate cards per table;
 *    identical play yields identical outcomes),
 *  - simultaneous play in both Blackjack and Jacks or Better,
 *  - credit accounting (bet committed at deal, gross returned at settle),
 *  - elimination / forfeit / draw endings,
 *  - the view filter (hidden cards and mid-hand actions never cross the wire),
 *  - seating + restore.
 */
import { describe, expect, it } from 'vitest';
import { Match } from '../server/tournament/match';
import { actBJ, dealBJ, legalActionsBJ, settleBJ } from '../server/tournament/bj';
import { dealJOB, setHolds, settleJOB } from '../server/tournament/jobj';
import { Card, freshDeck } from '../src/core/cards';
import { mulberry32 } from '../src/core/rng';
import { handValue } from '../src/core/blackjack/engine';
import { currentGameFor, TBJState, TJOBState } from '../server/tournament/types';
import {
  BJ_HANDS_PER_ROUND,
  GameSel,
  HANDS_PER_ROUND,
  ROOM_ALPHABET,
  TOURNAMENT_BET,
  TOURNAMENT_LOSE_PRIZE_RATIO,
  TOURNAMENT_START_CREDITS,
  TOURNAMENT_WIN_PRIZE_PER_ROUND,
  randomRoomCode,
} from '../src/net/protocol';

// --- helpers -----------------------------------------------------------------

function newMatch(seed: number, rounds = 1, games: GameSel = 'bj'): Match {
  const m = new Match('TEST01', { rounds, games }, mulberry32(seed));
  m.attach(0, 'Alice');
  m.attach(1, 'Bob');
  return m;
}

/** A blackjack match whose first hand is actually in play (no dealer natural). */
function bjInPlay(seed: number): Match {
  for (let i = 0; i < 100; i++) {
    const m = newMatch(seed + i * 101);
    m.start();
    if (m.state.phase === 'playing' && m.state.hand?.game === 'bj') return m;
  }
  throw new Error('no natural-free seed found');
}

const NO_HOLD = [false, false, false, false, false];

/**
 * Drive a match to completion with a trivial policy: Blackjack stands on 17+
 * (hits otherwise), JoB always stands pat. `onSettling` runs on every settle
 * screen, before READY — tests use it to force endings.
 */
function playToEnd(m: Match, onSettling?: (m: Match) => void): ('bj' | 'jobj')[] {
  const games: ('bj' | 'jobj')[] = [];
  let lastHand = 0;
  let guard = 0;
  while (m.state.phase !== 'over') {
    if (++guard > 50_000) throw new Error('match did not terminate');
    const s = m.state;
    if (s.hand && s.handCounter !== lastHand) {
      lastHand = s.handCounter;
      games.push(s.hand.game);
    }
    if (s.phase === 'playing' && s.hand) {
      if (s.hand.game === 'bj') {
        const st = s.hand.state as TBJState;
        const p: 0 | 1 = !st.playerDone[0] ? 0 : 1;
        const acts = legalActionsBJ(st, p);
        const hv = handValue(st.hands[p][st.activeHand[p]]);
        const action = hv.total >= 17 || !acts.includes('hit') ? 'stand' : 'hit';
        expect(m.action(p, action).ok).toBe(true);
      } else {
        expect(m.holds(0, NO_HOLD).ok).toBe(true);
        expect(m.holds(1, NO_HOLD).ok).toBe(true);
        expect(m.ready(0).ok).toBe(true);
        expect(m.ready(1).ok).toBe(true);
      }
    } else if (s.phase === 'settling') {
      onSettling?.(m);
      expect(m.ready(0).ok).toBe(true);
      expect(m.ready(1).ok).toBe(true);
    } else {
      throw new Error(`unexpected phase '${s.phase}'`);
    }
  }
  return games;
}

/** One step of the trivial policy (no assertions on hand bookkeeping). */
function playOneStep(m: Match): void {
  const s = m.state;
  if (s.phase === 'playing' && s.hand) {
    if (s.hand.game === 'bj') {
      const st = s.hand.state as TBJState;
      const p: 0 | 1 = !st.playerDone[0] ? 0 : 1;
      const acts = legalActionsBJ(st, p);
      const hv = handValue(st.hands[p][st.activeHand[p]]);
      m.action(p, hv.total >= 17 || !acts.includes('hit') ? 'stand' : 'hit');
    } else {
      m.holds(0, NO_HOLD);
      m.holds(1, NO_HOLD);
      m.ready(0);
      m.ready(1);
    }
  } else if (s.phase === 'settling') {
    m.ready(0);
    m.ready(1);
  }
}

// --- protocol ------------------------------------------------------------------

describe('tournament protocol', () => {
  it('room codes use the unambiguous alphabet', () => {
    const code = randomRoomCode(mulberry32(7));
    expect(code).toHaveLength(5);
    for (const ch of code) expect(ROOM_ALPHABET).toContain(ch);
  });

  it('currentGameFor splits a both-games round 20/20', () => {
    expect(currentGameFor(1, 'both')).toBe('bj');
    expect(currentGameFor(BJ_HANDS_PER_ROUND, 'both')).toBe('bj');
    expect(currentGameFor(BJ_HANDS_PER_ROUND + 1, 'both')).toBe('jobj');
    expect(currentGameFor(HANDS_PER_ROUND, 'both')).toBe('jobj');
    expect(currentGameFor(30, 'bj')).toBe('bj');
    expect(currentGameFor(30, 'jobj')).toBe('jobj');
  });
});

// --- duplicate-deck fairness ---------------------------------------------------------

describe('duplicate-deck fairness', () => {
  it('blackjack duplicates one shuffled deck: identical initial cards and 52 unique cards per table', () => {
    const m = bjInPlay(11);
    const st = m.state.hand!.state as TBJState;
    // Both players receive the exact same starting hand and remaining deck copy.
    expect(st.hands[0][0].cards).toEqual(st.hands[1][0].cards);
    expect(st.decks[0]).toEqual(st.decks[1]);
    expect(st.decks[0]).toHaveLength(48);

    // Diverge play: player 0 hits (if allowed) then stands; player 1 stands immediately.
    if (legalActionsBJ(st, 0).includes('hit')) m.action(0, 'hit');
    if (!st.playerDone[0]) m.action(0, 'stand');
    m.action(1, 'stand');
    expect(st.phase).toBe('settled');

    // On each player's table (their hands + shared dealer), no card appears twice
    // and dealt + remaining deck === 52.
    for (const p of [0, 1] as const) {
      const tableCards: Card[] = [
        ...st.hands[p].flatMap((h) => h.cards),
        st.dealerUp,
        st.dealerHole,
        ...st.dealerDrawn,
      ];
      expect(new Set(tableCards).size).toBe(tableCards.length);
      expect(tableCards.length + st.decks[p].length).toBe(52);
    }
  });

  it('jacks or better duplicates one shuffled deck: identical initial 5 cards and independent draws', () => {
    const m = newMatch(12, 1, 'jobj');
    expect(m.start().ok).toBe(true);
    const st = m.state.hand!.state as TJOBState;
    expect(st.initial[0]).toHaveLength(5);
    expect(st.initial[0]).toEqual(st.initial[1]);
    expect(st.hand[0]).toEqual(st.initial[0]);
    expect(st.hand[1]).toEqual(st.initial[1]);
    expect(st.decks[0]).toEqual(st.decks[1]);
    expect(st.decks[0]).toHaveLength(47);

    // Player 0 discards slot 0 only; Player 1 discards slots 0 and 1.
    // Player 0's drawn card must match Player 1's first drawn card (same duplicated deck).
    expect(m.ready(0, [false, true, true, true, true]).ok).toBe(true);
    expect(m.ready(1, [false, false, true, true, true]).ok).toBe(true);
    expect(st.phase).toBe('settled');
    expect(st.drawn[0]).toHaveLength(1);
    expect(st.drawn[1]).toHaveLength(2);
    expect(st.drawn[0][0]).toBe(st.drawn[1][0]);

    for (const p of [0, 1] as const) {
      const all = [...st.initial[p], ...st.drawn[p]];
      expect(new Set(all).size).toBe(all.length);
      expect(all.length + st.decks[p].length).toBe(52);
    }
  });

  it('identical strategy by both players finishes in an exact tie across a full match', () => {
    const m = newMatch(99, 1, 'both');
    m.start();
    const games = playToEnd(m);
    expect(games).toHaveLength(HANDS_PER_ROUND);
    expect(m.state.players[0].credits).toBe(m.state.players[1].credits);
    expect(m.state.winner).toBeNull();
  });

  it('both players start at 500 and post the fixed bet at deal', () => {
    const m = bjInPlay(13);
    expect(m.state.players[0].credits).toBe(TOURNAMENT_START_CREDITS - TOURNAMENT_BET);
    expect(m.state.players[1].credits).toBe(TOURNAMENT_START_CREDITS - TOURNAMENT_BET);
  });
});

// --- full match simulation -----------------------------------------------------------

describe('full match simulation', () => {
  it('plays a both-games round 20/20 to a valid ending', () => {
    const m = newMatch(42, 1, 'both');
    m.start();
    const games = playToEnd(m);
    expect(games).toHaveLength(HANDS_PER_ROUND);
    expect(games.slice(0, BJ_HANDS_PER_ROUND).every((g) => g === 'bj')).toBe(true);
    expect(games.slice(BJ_HANDS_PER_ROUND).every((g) => g === 'jobj')).toBe(true);

    const s = m.state;
    expect(s.phase).toBe('over');
    expect(s.round).toBe(1);
    const [a, b] = [s.players[0].credits, s.players[1].credits];
    expect(a).toBeGreaterThanOrEqual(0);
    expect(b).toBeGreaterThanOrEqual(0);
    if (s.winner === null) expect(a).toBe(b);
    else expect(s.winner === 0 ? a > b : b > a).toBe(true);
    expect(s.winReason).toBeTruthy();
  });

  it('is deterministic for a given seed', () => {
    const run = () => {
      const m = newMatch(777, 2, 'both');
      m.start();
      playToEnd(m);
      return [
        m.state.players[0].credits,
        m.state.players[1].credits,
        m.state.winner,
        m.state.winReason,
      ];
    };
    expect(run()).toEqual(run());
  });

  it('credits never dip below zero (bets are capped at the stack)', () => {
    const m = newMatch(43, 3, 'both');
    m.start();
    let guard = 0;
    while (m.state.phase !== 'over') {
      if (++guard > 200_000) throw new Error('runaway');
      for (const p of m.state.players) expect(p.credits).toBeGreaterThanOrEqual(0);
      playOneStep(m);
    }
  });
});

// --- elimination / forfeits / draws ------------------------------------------------------

describe('elimination and forfeits', () => {
  it('a player busted at settle loses the match immediately', () => {
    const m = newMatch(21);
    m.start();
    // Pin Bob to 0 on every settle screen: the follow-up all-in-for-zero hand
    // can only return nothing, so the next settle busts him out.
    playToEnd(m, (mm) => {
      if (mm.state.players[1].credits > 0) mm.state.players[1].credits = 0;
    });
    expect(m.state.winner).toBe(0);
    expect(m.state.winReason).toBe('opponent busted');
  });

  it('both busted at the same settle is a draw', () => {
    const m = newMatch(22);
    m.start();
    // Deep negative: even the best possible settle leaves both dead.
    m.state.players[0].credits = -100;
    m.state.players[1].credits = -100;
    playToEnd(m);
    expect(m.state.winner).toBeNull();
    expect(m.state.winReason).toBe('both players busted');
  });

  it('equal credits at the final settle is a draw', () => {
    const m = newMatch(23, 1, 'bj');
    m.start();
    // Play the current hand out to the settle screen…
    while (m.state.phase === 'playing') {
      const st = m.state.hand!.state as TBJState;
      const p: 0 | 1 = !st.playerDone[0] ? 0 : 1;
      const acts = legalActionsBJ(st, p);
      const hv = handValue(st.hands[p][st.activeHand[p]]);
      m.action(p, hv.total >= 17 || !acts.includes('hit') ? 'stand' : 'hit');
    }
    // …then pretend it was the last hand of the match with an even score.
    m.state.handCounter = m.totalHands;
    m.state.players[0].credits = 500;
    m.state.players[1].credits = 500;
    m.ready(0);
    m.ready(1);
    expect(m.state.phase).toBe('over');
    expect(m.state.winner).toBeNull();
    expect(m.state.winReason).toContain('draw');
  });

  it('a disconnect forfeits a live match', () => {
    const m = newMatch(24);
    m.start();
    m.detach(1);
    expect(m.forfeit().ok).toBe(true);
    expect(m.state.winner).toBe(0);
    expect(m.state.winReason).toBe('opponent disconnected');
    expect(m.forfeit().ok).toBe(false); // already over
  });

  it('both leaving is a draw', () => {
    const m = newMatch(25);
    m.start();
    m.detach(0);
    m.detach(1);
    m.forfeit();
    expect(m.state.winner).toBeNull();
    expect(m.state.winReason).toBe('both players left');
  });
});

// --- credit gating & simultaneous blackjack actions ------------------------------------------

describe('credit gating and simultaneous blackjack', () => {
  it('double is refused (and never deducted) when credits are short', () => {
    const m = bjInPlay(28);
    const s = m.state;
    const st = s.hand!.state as TBJState;
    expect(legalActionsBJ(st, 0)).toContain('double');
    s.players[0].credits = 3; // short of the 5-credit hand
    const r = m.action(0, 'double');
    expect(r.ok).toBe(false);
    expect(r.error).toBe('not-enough-credits');
    expect(s.players[0].credits).toBe(3);
    expect(st.hands[0][st.activeHand[0]].bet).toBe(TOURNAMENT_BET);
  });

  it('a funded double deducts exactly one extra bet', () => {
    const m = bjInPlay(29);
    const s = m.state;
    const st = s.hand!.state as TBJState;
    expect(legalActionsBJ(st, 0)).toContain('double');
    s.players[0].credits = 100;
    expect(m.action(0, 'double').ok).toBe(true);
    expect(s.players[0].credits).toBe(100 - TOURNAMENT_BET);
    expect(st.hands[0][0].bet).toBe(TOURNAMENT_BET * 2);
  });

  it('both players can act simultaneously in any order, and cannot act once done', () => {
    const m = bjInPlay(30);
    const st = m.state.hand!.state as TBJState;
    // Guest (player 1) can act before Host (player 0).
    expect(m.action(1, 'stand').ok).toBe(true);
    expect(st.playerDone).toEqual([false, true]);
    expect(m.state.phase).toBe('playing');

    // Guest cannot act again once done.
    const r = m.action(1, 'stand');
    expect(r.ok).toBe(false);
    expect(r.error).toBe('hand-done');

    // Host finishing settles the hand.
    expect(m.action(0, 'stand').ok).toBe(true);
    expect(m.state.phase).toBe('settling');
  });
});

// --- view filtering ----------------------------------------------------------------------------

describe('view filtering (hidden cards never cross the wire)', () => {
  it('blackjack hides dealer hole and opponent actions/credits until settle', () => {
    const m = bjInPlay(31);
    const st = m.state.hand!.state as TBJState;
    const v0 = m.view(0);
    const v1 = m.view(1);

    // Dealer hole + draws hidden from both.
    expect(v0.bj!.dealerHole).toBeNull();
    expect(v1.bj!.dealerHole).toBeNull();
    expect(v0.bj!.dealerDrawn).toHaveLength(0);
    expect(v1.bj!.dealerDrawn).toHaveLength(0);

    // Both players have legal actions simultaneously.
    expect(v0.bj!.legalActions.length).toBeGreaterThan(0);
    expect(v1.bj!.legalActions.length).toBeGreaterThan(0);

    // Each view hides the *other* player's cards.
    for (const [v, other] of [
      [v0, 1],
      [v1, 0],
    ] as const) {
      for (const h of v.bj!.hands[other]) {
        expect(h.hidden).toBe(true);
        expect(h.cards).toHaveLength(0);
        expect(h.total).toBeNull();
        expect(h.result).toBeNull();
        expect(h.net).toBeNull();
        expect(h.cardCount).toBe(2);
      }
    }

    // Own cards visible, with the true total.
    expect(v0.bj!.hands[0][0].hidden).toBe(false);
    expect(v0.bj!.hands[0][0].total).toBe(handValue(st.hands[0][0]).total);

    // If player 1 doubles while player 0 hasn't finished, player 0 must NOT see
    // player 1's 3rd card, doubled bet, or credit drop yet (only done: true).
    const preCredits1 = v0.players[1].credits;
    expect(m.action(1, 'double').ok).toBe(true);
    const v0Mid = m.view(0);
    expect(v0Mid.bj!.done).toEqual([false, true]);
    expect(v0Mid.bj!.hands[1]).toHaveLength(1);
    expect(v0Mid.bj!.hands[1][0].cardCount).toBe(2);
    expect(v0Mid.bj!.hands[1][0].bet).toBe(TOURNAMENT_BET);
    expect(v0Mid.players[1].credits).toBe(preCredits1);

    // Settle → everything revealed (including player 1's 3 cards and doubled bet).
    expect(m.action(0, 'stand').ok).toBe(true);
    const v0s = m.view(0);
    expect(v0s.bj!.dealerHole).not.toBeNull();
    expect(v0s.bj!.hands[1][0].hidden).toBe(false);
    expect(v0s.bj!.hands[1][0].cards).toHaveLength(3);
    expect(v0s.bj!.hands[1][0].bet).toBe(TOURNAMENT_BET * 2);
    expect(v0s.bj!.hands[1][0].result).not.toBeNull();
    expect(v0s.bj!.hands[1][0].net).not.toBeNull();
  });

  it('jacks or better hides the opponent hand and holds until settle', () => {
    const m = newMatch(32, 1, 'jobj');
    m.start();
    const st = m.state.hand!.state as TJOBState;
    const v0 = m.view(0);

    expect(v0.job!.hands[1].hidden).toBe(true);
    expect(v0.job!.hands[1].cards).toHaveLength(0);
    expect(v0.job!.hands[1].held).toEqual(NO_HOLD); // opponent holds are secret
    expect(v0.job!.hands[0].hidden).toBe(false);
    expect(v0.job!.hands[0].cards).toEqual(st.hand[0]);

    // A recorded hold for the opponent stays hidden.
    m.holds(1, [true, false, false, false, false]);
    expect(m.view(0).job!.hands[1].held).toEqual(NO_HOLD);

    // Both confirm → settle → both revealed with results.
    expect(m.ready(0).ok).toBe(true);
    expect(m.ready(1).ok).toBe(true);
    const v0s = m.view(0);
    expect(m.state.phase).toBe('settling');
    expect(v0s.job!.hands[1].hidden).toBe(false);
    expect(v0s.job!.hands[1].result).not.toBeNull();
    expect(v0s.job!.hands[1].payout).not.toBeNull();
    expect(v0s.job!.hands[1].net).toBe((v0s.job!.hands[1].payout ?? 0) - TOURNAMENT_BET);
  });
});

// --- jacks or better engine ----------------------------------------------------------------------

describe('jacks or better engine', () => {
  it('deals identical hands from duplicated decks and rewards better holds', () => {
    // Top of deck (pop order): A♠ K♠ Q♠ J♠ 10♠ (dealt royal), then 3♣ 5♦ 7♥ 9♠ J♣ (high card draws).
    const royal: Card[] = [51, 47, 43, 39, 35]; // A K Q J 10 of spades
    const fillers: Card[] = [4, 13, 22, 31, 36]; // 3♣ 5♦ 7♥ 9♠ J♣
    const popOrder: Card[] = [...royal, ...fillers];
    const used = new Set(popOrder);
    const deck = [...freshDeck().filter((c) => !used.has(c)), ...[...popOrder].reverse()];
    expect(deck).toHaveLength(52);
    expect(new Set(deck).size).toBe(52);

    const st = dealJOB(deck, [5, 5]);
    expect(st.initial[0]).toEqual(royal);
    expect(st.initial[1]).toEqual(royal);

    // Player 0 holds the royal; Player 1 foolishly discards everything and draws fillers.
    setHolds(st, 0, [true, true, true, true, true]);
    setHolds(st, 1, [false, false, false, false, false]);
    settleJOB(st);

    expect(st.phase).toBe('settled');
    expect(st.results![0].hand).toBe('royalFlush');
    expect(st.results![0].payout).toBe(800 * 5);
    expect(st.results![0].net).toBe(800 * 5 - 5);
    expect(st.results![1].hand).toBe('highCard');
    expect(st.results![1].payout).toBe(0);
    expect(st.results![1].net).toBe(-5);
    expect(st.drawn[0]).toHaveLength(0);
    expect(st.drawn[1]).toEqual(fillers);
  });

  it('auto-holds cards in the highest paying hand on deal while keeping player holds independent', () => {
    const makeDeckWithInitial = (initial: Card[]): Card[] => {
      const used = new Set(initial);
      return [...freshDeck().filter((c) => !used.has(c)), ...[...initial].reverse()];
    };

    // Dealt royal flush: all 5 auto-held; immediate settle pays the royal without manual setHolds.
    const royal: Card[] = [51, 47, 43, 39, 35]; // A K Q J 10 of spades
    const stRoyal = dealJOB(makeDeckWithInitial(royal), [5, 5]);
    expect(stRoyal.held[0]).toEqual([true, true, true, true, true]);
    expect(stRoyal.held[1]).toEqual([true, true, true, true, true]);
    // Mutating player 1's holds must not affect player 0's auto-holds.
    setHolds(stRoyal, 1, [false, false, false, false, false]);
    expect(stRoyal.held[0]).toEqual([true, true, true, true, true]);
    settleJOB(stRoyal);
    expect(stRoyal.results![0].hand).toBe('royalFlush');
    expect(stRoyal.results![0].payout).toBe(800 * 5);

    // Dealt three of a kind (7♣ 7♦ 7♥ A♠ 2♣): auto-holds only the three 7s.
    const trips: Card[] = [20, 21, 22, 51, 0];
    const stTrips = dealJOB(makeDeckWithInitial(trips), [5, 5]);
    expect(stTrips.held[0]).toEqual([true, true, true, false, false]);
    expect(stTrips.held[1]).toEqual([true, true, true, false, false]);

    // Dealt low pair (10♣ 10♦ A♠ K♥ Q♣): does not pay, auto-holds nothing.
    const lowPair: Card[] = [32, 33, 51, 46, 40];
    const stLow = dealJOB(makeDeckWithInitial(lowPair), [5, 5]);
    expect(stLow.held[0]).toEqual([false, false, false, false, false]);
    expect(stLow.held[1]).toEqual([false, false, false, false, false]);
  });

  it('exposes own auto-held cards in MatchView while keeping opponent auto-holds hidden until settle', () => {
    // Find a seed whose first JoB hand is a paying hand.
    let found = false;
    for (let seed = 1; seed <= 200; seed++) {
      const m = newMatch(seed, 1, 'jobj');
      m.start();
      const st = m.state.hand!.state as TJOBState;
      if (st.held[0].some(Boolean)) {
        found = true;
        const v0 = m.view(0);
        expect(v0.job!.hands[0].held).toEqual(st.held[0]);
        expect(v0.job!.hands[1].held).toEqual(NO_HOLD);
        break;
      }
    }
    expect(found).toBe(true);
  });
});

// --- seating / lifecycle ------------------------------------------------------------------------------

describe('seating and lifecycle', () => {
  it('a connected seat cannot be taken over; a dropped one can', () => {
    const m = newMatch(26);
    expect(m.attach(0, 'Mallory').ok).toBe(false); // Alice is still there
    m.detach(0);
    expect(m.attach(0, 'Mallory').ok).toBe(true);
    expect(m.state.players[0].name).toBe('Mallory');
    expect(m.state.players[0].connected).toBe(true);
  });

  it('cannot start until both seats are filled', () => {
    const m = new Match('T3', { rounds: 1, games: 'bj' });
    m.attach(0);
    expect(m.start().ok).toBe(false);
    m.attach(1);
    expect(m.start().ok).toBe(true);
  });

  it('rounds are clamped to a sane range', () => {
    const m = new Match('T4', { rounds: 0, games: 'bj' });
    expect(m.totalHands).toBe(HANDS_PER_ROUND);
    const m2 = new Match('T5', { rounds: 1000, games: 'bj' });
    expect(m2.totalHands).toBe(99 * HANDS_PER_ROUND);
  });

  it('restores a persisted state losslessly', () => {
    const m = newMatch(27);
    m.start();
    const json = JSON.parse(JSON.stringify(m.state));
    const r = Match.restore(json);
    expect(r.state).toEqual(m.state);
    expect(r.view(0)).toEqual(m.view(0));
    expect(r.view(1)).toEqual(m.view(1));
  });

  it('start resets credits and can restart a finished match', () => {
    const m = newMatch(33);
    m.start();
    playToEnd(m, (mm) => {
      mm.state.players[1].credits = 0;
    });
    expect(m.state.phase).toBe('over');
    expect(m.start().ok).toBe(true);
    // Credits are deducted on deal (or settled immediately on a dealer natural).
    if (m.state.phase === 'playing') {
      expect(m.state.players[0].credits).toBe(TOURNAMENT_START_CREDITS - TOURNAMENT_BET);
      expect(m.state.players[1].credits).toBe(TOURNAMENT_START_CREDITS - TOURNAMENT_BET);
    }
    expect(['playing', 'settling']).toContain(m.state.phase);
  });

  it('lobby players show the starting stack before the match starts', () => {
    const m = new Match('LOBBY', { rounds: 1, games: 'both' });
    m.attach(0, 'Alice');
    m.attach(1, 'Bob');
    expect(m.view(0).players[0].credits).toBe(TOURNAMENT_START_CREDITS);
    expect(m.view(0).players[1].credits).toBe(TOURNAMENT_START_CREDITS);
  });

  it('marks no-op holds, duplicate ready, and redundant detach as unchanged', () => {
    const m = newMatch(34, 1, 'jobj');
    m.start();
    // Initial holds are all false — sending all false is a no-op.
    expect(m.holds(0, [false, false, false, false, false])).toEqual({ ok: true, changed: false });
    // Real hold change mutates state; repeating the same holds is a no-op.
    expect(m.holds(0, [true, false, true, false, false])).toEqual({ ok: true });
    expect(m.holds(0, [true, false, true, false, false])).toEqual({ ok: true, changed: false });
    // First confirm mutates; second confirm is a no-op; editing holds after confirm fails.
    expect(m.ready(0)).toEqual({ ok: true });
    expect(m.ready(0)).toEqual({ ok: true, changed: false });
    expect(m.holds(0, [false, false, false, false, false]).ok).toBe(false);
    // Opponent can submit holds and confirm in a single ready(role, holds) call.
    expect(m.ready(1, [true, true, false, false, false])).toEqual({ ok: true });
    expect(m.state.phase).toBe('settling');
    expect((m.state.hand!.state as TJOBState).held[1]).toEqual([true, true, false, false, false]);
    // Duplicate settling ready is a no-op.
    expect(m.ready(0)).toEqual({ ok: true });
    expect(m.ready(0)).toEqual({ ok: true, changed: false });
    // Redundant detach returns false.
    expect(m.detach(0)).toBe(true);
    expect(m.detach(0)).toBe(false);
  });
});

// --- dealBJ smoke (pure engine, fixed deck) ----------------------------------------------------------

describe('tournament blackjack engine', () => {
  it('a dealer natural ends the hand before anyone acts', () => {
    // Pop order from each duplicated deck: pCard1, pCard2, dealerUp, dealerHole.
    // Player: 2♣(0) + 3♦(5) = 5; Dealer: A♠(51) + K♥(46) = natural BJ.
    const popOrder: Card[] = [0, 5, 51, 46];
    const deck = [...freshDeck().filter((c) => !popOrder.includes(c)), ...[...popOrder].reverse()];
    const st = dealBJ(deck, [5, 5]);
    expect(st.dealerBJ).toBe(true);
    expect(st.phase).toBe('settled');
    // Both players got the same hand and lost to the dealer natural.
    expect(st.hands[0][0].cards).toEqual([0, 5]);
    expect(st.hands[1][0].cards).toEqual([0, 5]);
    expect(st.hands[0][0].result).toBe('lose');
    expect(st.hands[1][0].result).toBe('lose');
    expect(st.nets).toEqual([-5, -5]);
  });

  it('divergent hits draw from each player duplicate deck while dealer draws from the opposite end', () => {
    // Player starting hand: 7♣(20) + 5♣(12) = 12.
    // Dealer starting hand: 10♣(32) + 6♣(16) = 16 (must draw 1 card).
    // Next card at top of deck (for player hits): 9♣(28) → 12 + 9 = 21!
    // Card at bottom of deck (for dealer draw): 2♣(0) → 16 + 2 = 18!
    const topPop: Card[] = [20, 12, 32, 16, 28]; // p1, p2, dUp, dHole, first hit
    const bottomShift: Card[] = [0]; // dealer's draw
    const used = new Set([...topPop, ...bottomShift]);
    const middle = freshDeck().filter((c) => !used.has(c));
    const deck = [...bottomShift, ...middle, ...[...topPop].reverse()];
    expect(deck).toHaveLength(52);

    const st = dealBJ(deck, [5, 5]);
    // Player 0 hits 12 vs 10 (gets 9 → 21, auto-done); Player 1 stands on 12.
    actBJ(st, 0, 'hit');
    expect(st.playerDone).toEqual([true, false]);
    actBJ(st, 1, 'stand');
    expect(st.phase).toBe('dealer');
    settleBJ(st);

    expect(st.phase).toBe('settled');
    expect(st.dealerDrawn).toEqual([0]); // dealer got 18
    expect(st.hands[0][0].result).toBe('win'); // 21 beats 18 (pays 2:1!)
    expect(st.hands[1][0].result).toBe('lose'); // 12 loses to 18
    expect(st.nets).toEqual([10, -5]);
  });

  it('awards winner full bankroll prize and loser 50% on match completion, increments matchId on rematch', () => {
    const m = newMatch(23, 3, 'bj');
    m.start();
    expect(m.state.matchId).toBe(1);
    expect(m.state.rewards).toBeNull();
    while (m.state.phase === 'playing') {
      const st = m.state.hand!.state as TBJState;
      const p: 0 | 1 = !st.playerDone[0] ? 0 : 1;
      m.action(p, 'stand');
    }
    // Simulate final hand with player 0 winning
    m.state.handCounter = m.totalHands;
    m.state.players[0].credits = 620;
    m.state.players[1].credits = 510;
    m.ready(0);
    m.ready(1);
    expect(m.state.phase).toBe('over');
    expect(m.state.winner).toBe(0);
    const expectedWin = 3 * TOURNAMENT_WIN_PRIZE_PER_ROUND;
    const expectedLose = Math.round(expectedWin * TOURNAMENT_LOSE_PRIZE_RATIO);
    expect(m.state.rewards).toEqual([expectedWin, expectedLose]);
    expect(m.view(0).rewards).toEqual([expectedWin, expectedLose]);
    expect(m.view(1).matchId).toBe(1);

    // Rematch increments matchId and clears rewards
    expect(m.start().ok).toBe(true);
    expect(m.state.matchId).toBe(2);
    expect(m.state.rewards).toBeNull();
  });

  it('awards equal 75% split prize on a draw', () => {
    const m = newMatch(23, 1, 'bj');
    m.start();
    while (m.state.phase === 'playing') {
      const st = m.state.hand!.state as TBJState;
      const p: 0 | 1 = !st.playerDone[0] ? 0 : 1;
      m.action(p, 'stand');
    }
    m.state.handCounter = m.totalHands;
    m.state.players[0].credits = 500;
    m.state.players[1].credits = 500;
    m.ready(0);
    m.ready(1);
    expect(m.state.winner).toBeNull();
    const expectedDraw = Math.round(TOURNAMENT_WIN_PRIZE_PER_ROUND * 0.75);
    expect(m.state.rewards).toEqual([expectedDraw, expectedDraw]);
  });

  it('allows splitting mixed 10-value pairs (e.g. Q♦ K♦)', () => {
    // Q♦ = (12-2)*4 + 1 = 41, K♦ = (13-2)*4 + 1 = 45, dealer 10♥ = 34, 7♣ = 20.
    // Split draws: 8♣(24) and 9♣(28).
    const popOrder: Card[] = [41, 45, 34, 20, 24, 28];
    const deck = [...freshDeck().filter((c) => !popOrder.includes(c)), ...[...popOrder].reverse()];
    const st = dealBJ(deck, [5, 5]);
    expect(legalActionsBJ(st, 0)).toContain('split');

    actBJ(st, 0, 'split');
    expect(st.hands[0]).toHaveLength(2);
    expect(st.hands[0][0].cards).toEqual([41, 24]); // Q♦ 8♣
    expect(st.hands[0][1].cards).toEqual([45, 28]); // K♦ 9♣
  });
});
