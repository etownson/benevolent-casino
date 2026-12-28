/**
 * Tournament server logic — pure orchestrator under vitest (no Worker/DO).
 *
 * Covers the things that must never regress:
 *  - shared-deck fairness (one deck per hand, no duplicate cards),
 *  - credit accounting (bet committed at deal, gross returned at settle),
 *  - elimination / forfeit / draw endings,
 *  - the view filter (hidden cards never cross the wire),
 *  - seating + restore.
 */
import { describe, expect, it } from 'vitest';
import { Match } from '../server/tournament/match';
import { dealBJ, legalActionsBJ } from '../server/tournament/bj';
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
  TOURNAMENT_START_CREDITS,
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
    if (s.phase === 'playing' && s.hand) {
      if (s.handCounter !== lastHand) {
        lastHand = s.handCounter;
        games.push(s.hand.game);
        // firstActor alternates every hand
        expect(s.firstActor).toBe(((s.handCounter - 1) % 2) as 0 | 1);
      }
      if (s.hand.game === 'bj') {
        const st = s.hand.state as TBJState;
        const turn = st.turn!;
        const acts = legalActionsBJ(st);
        const hv = handValue(st.hands[turn][st.activeHand]);
        const action = hv.total >= 17 || !acts.includes('hit') ? 'stand' : 'hit';
        expect(m.action(turn, action).ok).toBe(true);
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

// --- shared-deck fairness ---------------------------------------------------------

describe('shared-deck fairness', () => {
  it('blackjack deals from ONE deck: no card appears twice', () => {
    const m = newMatch(11);
    expect(m.start().ok).toBe(true);
    const st = m.state.hand!.state as TBJState;
    const all: Card[] = [
      ...st.hands[0].flatMap((h) => h.cards),
      ...st.hands[1].flatMap((h) => h.cards),
      st.dealerUp,
      st.dealerHole,
      ...st.dealerDrawn,
    ];
    expect(new Set(all).size).toBe(all.length);
    expect(all.length + st.deck.length).toBe(52);
  });

  it('jacks or better deals 5+5 from ONE deck', () => {
    const m = newMatch(12, 1, 'jobj');
    expect(m.start().ok).toBe(true);
    const st = m.state.hand!.state as TJOBState;
    const dealt = [...st.initial[0], ...st.initial[1]];
    expect(dealt).toHaveLength(10);
    expect(new Set(dealt).size).toBe(10);
    expect(st.hand[0]).toEqual(st.initial[0]);
    expect(st.hand[1]).toEqual(st.initial[1]);
    expect(st.deck).toHaveLength(42);
  });

  it('both players start at 500 and post the fixed bet at deal', () => {
    const m = newMatch(13);
    m.start();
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

/** One step of the trivial policy (no assertions on hand bookkeeping). */
function playOneStep(m: Match): void {
  const s = m.state;
  if (s.phase === 'playing' && s.hand) {
    if (s.hand.game === 'bj') {
      const st = s.hand.state as TBJState;
      const turn = st.turn!;
      const acts = legalActionsBJ(st);
      const hv = handValue(st.hands[turn][st.activeHand]);
      m.action(turn, hv.total >= 17 || !acts.includes('hit') ? 'stand' : 'hit');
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
      const turn = st.turn!;
      const acts = legalActionsBJ(st);
      const hv = handValue(st.hands[turn][st.activeHand]);
      m.action(turn, hv.total >= 17 || !acts.includes('hit') ? 'stand' : 'hit');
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

// --- credit gating -------------------------------------------------------------------------

describe('credit gating', () => {
  it('double is refused (and never deducted) when credits are short', () => {
    const m = bjInPlay(28);
    const s = m.state;
    const st = s.hand!.state as TBJState;
    const turn = st.turn!;
    expect(legalActionsBJ(st)).toContain('double');
    s.players[turn].credits = 3; // short of the 5-credit hand
    const r = m.action(turn, 'double');
    expect(r.ok).toBe(false);
    expect(r.error).toBe('not-enough-credits');
    expect(s.players[turn].credits).toBe(3);
    expect(st.hands[turn][st.activeHand].bet).toBe(TOURNAMENT_BET);
  });

  it('a funded double deducts exactly one extra bet', () => {
    const m = bjInPlay(29);
    const s = m.state;
    const st = s.hand!.state as TBJState;
    const turn = st.turn!;
    expect(legalActionsBJ(st)).toContain('double');
    s.players[turn].credits = 100;
    expect(m.action(turn, 'double').ok).toBe(true);
    expect(s.players[turn].credits).toBe(100 - TOURNAMENT_BET);
    expect(st.hands[turn][0].bet).toBe(TOURNAMENT_BET * 2);
  });

  it('a player cannot act out of turn', () => {
    const m = bjInPlay(30);
    const st = m.state.hand!.state as TBJState;
    const wrong = (1 - st.turn!) as 0 | 1;
    const r = m.action(wrong, 'stand');
    expect(r.ok).toBe(false);
    expect(r.error).toBe('not-your-turn');
  });
});

// --- view filtering ----------------------------------------------------------------------------

describe('view filtering (hidden cards never cross the wire)', () => {
  it('blackjack hides the dealer hole and the opponent until settle', () => {
    const m = bjInPlay(31);
    const st = m.state.hand!.state as TBJState;
    const v0 = m.view(0);
    const v1 = m.view(1);

    // Dealer hole + draws hidden from both.
    expect(v0.bj!.dealerHole).toBeNull();
    expect(v1.bj!.dealerHole).toBeNull();
    expect(v0.bj!.dealerDrawn).toHaveLength(0);
    expect(v1.bj!.dealerDrawn).toHaveLength(0);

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
        expect(h.cardCount).toBeGreaterThan(0);
      }
    }

    // Own cards visible, with the true total.
    expect(v0.bj!.hands[0][0].hidden).toBe(false);
    expect(v0.bj!.hands[0][0].total).toBe(handValue(st.hands[0][0]).total);

    // Legal actions only for whoever is to act.
    const turn = st.turn!;
    if (turn === 0) {
      expect(v0.bj!.legalActions.length).toBeGreaterThan(0);
      expect(v1.bj!.legalActions).toHaveLength(0);
    } else {
      expect(v0.bj!.legalActions).toHaveLength(0);
      expect(v1.bj!.legalActions.length).toBeGreaterThan(0);
    }

    // Settle → everything revealed.
    while (m.state.phase === 'playing') {
      const stt = m.state.hand!.state as TBJState;
      const t = stt.turn!;
      const acts = legalActionsBJ(stt);
      const hv = handValue(stt.hands[t][stt.activeHand]);
      m.action(t, hv.total >= 17 || !acts.includes('hit') ? 'stand' : 'hit');
    }
    const v0s = m.view(0);
    expect(v0s.bj!.dealerHole).not.toBeNull();
    for (const h of v0s.bj!.hands[1]) {
      expect(h.hidden).toBe(false);
      expect(h.cards).toHaveLength(h.cardCount);
      expect(h.result).not.toBeNull();
      expect(h.net).not.toBeNull();
    }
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
  it('deals alternately and pays a royal 800/coin at max bet', () => {
    // Pop order (deck is drawn from the end): p0, p1, p0, p1, …
    // Give p0 A♠ K♠ Q♠ J♠ 10♠ (a royal), p1 five unrelated cards.
    const royal: Card[] = [51, 47, 43, 39, 35]; // A K Q J 10 of spades
    // 3♣ 5♦ 7♥ 9♠ J♣ — distinct ranks, no straight, mixed suits → high card.
    const fillers: Card[] = [4, 13, 22, 31, 36];
    const popOrder: Card[] = [
      royal[0], fillers[0],
      royal[1], fillers[1],
      royal[2], fillers[2],
      royal[3], fillers[3],
      royal[4], fillers[4],
    ];
    const used = new Set(popOrder);
    const deck = [...freshDeck().filter((c) => !used.has(c)), ...[...popOrder].reverse()];
    expect(deck).toHaveLength(52);
    expect(new Set(deck).size).toBe(52);

    const st = dealJOB(deck, [5, 5], 0);
    expect(st.initial[0]).toEqual(royal);
    expect(st.initial[1]).toEqual(fillers);

    // Both stand pat → no draws.
    setHolds(st, 0, [true, true, true, true, true]);
    setHolds(st, 1, [true, true, true, true, true]);
    settleJOB(st, 0);

    expect(st.phase).toBe('settled');
    expect(st.results![0].hand).toBe('royalFlush');
    expect(st.results![0].payout).toBe(800 * 5);
    expect(st.results![0].net).toBe(800 * 5 - 5);
    expect(st.results![1].hand).toBe('highCard');
    expect(st.results![1].payout).toBe(0);
    expect(st.results![1].net).toBe(-5);
    expect(st.drawn[0]).toHaveLength(0);
    expect(st.drawn[1]).toHaveLength(0);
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
    expect(m.state.players[0].credits).toBe(TOURNAMENT_START_CREDITS - TOURNAMENT_BET);
    expect(m.state.players[1].credits).toBe(TOURNAMENT_START_CREDITS - TOURNAMENT_BET);
    expect(m.state.phase).toBe('playing');
  });
});

// --- dealBJ smoke (pure engine, fixed deck) ----------------------------------------------------------

describe('tournament blackjack engine', () => {
  it('a dealer natural ends the hand before anyone acts', () => {
    // Build a deck whose last 6 pops are: p0 A♠, p1 2♣, p0 K♥, p1 3♦, dealer A♥, dealer 9♣
    // → dealer has A + 9 = not natural; instead give dealer A♠ + K♥.
    // Pop order: p0[0], p1[0], p0[1], p1[1], up, hole.
    // p0: A♠(51) + K♥(46) = 21 natural? isBlackjack needs 2 cards A+10JQK → yes!
    // To avoid a *player* natural we want dealer A+K: pop order
    //   p0: 2♣(0), 3♦(5)  p1: 4♥(8), 5♠(12)  up: A♠(51)  hole: K♥(46)
    const popOrder: Card[] = [0, 5, 8, 12, 51, 46];
    const deck = [...freshDeck().filter((c) => !popOrder.includes(c)), ...[...popOrder].reverse()];
    const st = dealBJ(deck, [5, 5], 0);
    expect(st.dealerBJ).toBe(true);
    expect(st.phase).toBe('settled');
    // Nobody acted; both hands lost (no player naturals).
    expect(st.hands[0][0].result).toBe('lose');
    expect(st.hands[1][0].result).toBe('lose');
    expect(st.nets).toEqual([-5, -5]);
  });
});