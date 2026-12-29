import { describe, expect, it } from 'vitest';
import { Card } from '../src/core/cards';
import { MatchView, ViewBJ } from '../src/net/protocol';
import {
  bjSettleKey,
  dealerRevealView,
  finalRevealStage,
  preSettleBjCredits,
  stepDelayMs,
} from '../src/ui/bjReveal';

/** Build a card from rank (2..14, where 14 = Ace) and suit (0..3). */
function card(r: number, s = 0): Card {
  return ((r - 2) << 2) | s;
}

function makeBj(overrides: Partial<ViewBJ> = {}): ViewBJ {
  return {
    dealerUp: card(10),
    dealerHole: null,
    dealerDrawn: [],
    dealerTotal: 10,
    dealerBJ: false,
    hands: [
      [
        {
          cards: [card(10, 1), card(9, 1)],
          hidden: false,
          cardCount: 2,
          bet: 5,
          total: 19,
          soft: false,
          result: null,
          net: null,
        },
      ],
      [
        {
          cards: [],
          hidden: true,
          cardCount: 2,
          bet: 5,
          total: null,
          soft: false,
          result: null,
          net: null,
        },
      ],
    ],
    done: [false, false],
    activeHand: 0,
    legalActions: ['hit', 'stand', 'double'],
    settled: false,
    ...overrides,
  };
}

function makeView(bj: ViewBJ, credits: [number, number] = [500, 500]): MatchView {
  return {
    roomId: 'ABCDE',
    matchId: 1,
    phase: bj.settled ? 'settling' : 'playing',
    you: 0,
    config: { rounds: 1, games: 'bj' },
    round: 1,
    handInRound: 1,
    handsPerRound: 40,
    game: 'bj',
    players: [
      { name: 'Alice', credits: credits[0], connected: true, isYou: true },
      { name: 'Bob', credits: credits[1], connected: true, isYou: false },
    ],
    bj,
    job: null,
    winner: null,
    winReason: null,
    rewards: null,
    youReady: false,
    oppReady: false,
  };
}

describe('tournament blackjack dealer draw reveal', () => {
  it('stays idle while the hand is unsettled', () => {
    const bj = makeBj({ dealerUp: card(6), settled: false, dealerTotal: 6 });
    expect(finalRevealStage(bj)).toBe(0);
    expect(bjSettleKey(makeView(bj), 0)).toBe('');

    const r = dealerRevealView(bj, 0);
    expect(r.revealing).toBe(false);
    expect(r.resultsVisible).toBe(false);
    expect(r.holeVisible).toBe(false);
    expect(r.visibleDrawn).toEqual([]);
    expect(r.dealerTotal).toBe(6);
    expect(r.message).toBeNull();
  });

  it('steps through hole flip then stands when dealer draws 0 cards', () => {
    const bj = makeBj({
      dealerUp: card(10),
      dealerHole: card(8),
      dealerDrawn: [],
      dealerTotal: 18,
      settled: true,
    });
    expect(finalRevealStage(bj)).toBe(2);

    const s0 = dealerRevealView(bj, 0);
    expect(s0.revealing).toBe(true);
    expect(s0.holeVisible).toBe(false);
    expect(s0.resultsVisible).toBe(false);
    expect(s0.dealerTotal).toBe(10);

    const s1 = dealerRevealView(bj, 1);
    expect(s1.revealing).toBe(true);
    expect(s1.holeVisible).toBe(true);
    expect(s1.resultsVisible).toBe(false);
    expect(s1.visibleDrawn).toEqual([]);
    expect(s1.dealerTotal).toBe(18);
    expect(s1.message).toContain('stands on 18');

    const s2 = dealerRevealView(bj, 2);
    expect(s2.revealing).toBe(false);
    expect(s2.holeVisible).toBe(true);
    expect(s2.resultsVisible).toBe(true);
    expect(s2.dealerTotal).toBe(18);
    expect(s2.message).toContain('READY');
  });

  it('steps card-by-card through multiple dealer draws including soft totals and bust', () => {
    // Dealer: A + 4 (15 soft) -> draws 10 (15 hard) -> draws 10 (25 bust)
    const bj = makeBj({
      dealerUp: card(14),
      dealerHole: card(4),
      dealerDrawn: [card(10, 2), card(13, 3)],
      dealerTotal: 25,
      settled: true,
    });
    expect(finalRevealStage(bj)).toBe(4);

    const s0 = dealerRevealView(bj, 0);
    expect(s0.holeVisible).toBe(false);
    expect(s0.visibleDrawn).toEqual([]);
    expect(s0.dealerTotal).toBe(11);

    const s1 = dealerRevealView(bj, 1);
    expect(s1.holeVisible).toBe(true);
    expect(s1.visibleDrawn).toEqual([]);
    expect(s1.dealerTotal).toBe(15);
    expect(s1.dealerSoft).toBe(true);
    expect(s1.message).toContain('15 (soft)');
    expect(s1.message).toContain('drawing');

    const s2 = dealerRevealView(bj, 2);
    expect(s2.visibleDrawn).toEqual([card(10, 2)]);
    expect(s2.dealerTotal).toBe(15);
    expect(s2.dealerSoft).toBe(false);
    expect(s2.dealerBust).toBe(false);
    expect(s2.resultsVisible).toBe(false);
    expect(s2.message).toContain('drawing');

    const s3 = dealerRevealView(bj, 3);
    expect(s3.visibleDrawn).toEqual([card(10, 2), card(13, 3)]);
    expect(s3.dealerTotal).toBe(25);
    expect(s3.dealerBust).toBe(true);
    expect(s3.resultsVisible).toBe(false);
    expect(s3.message).toContain('busts with 25');

    const s4 = dealerRevealView(bj, 4);
    expect(s4.revealing).toBe(false);
    expect(s4.resultsVisible).toBe(true);
    expect(s4.dealerBust).toBe(true);
    expect(s4.message).toContain('READY');
  });

  it('reveals dealer natural blackjack cleanly', () => {
    const bj = makeBj({
      dealerUp: card(14),
      dealerHole: card(13),
      dealerDrawn: [],
      dealerTotal: 21,
      dealerBJ: true,
      settled: true,
    });
    expect(finalRevealStage(bj)).toBe(2);

    const s0 = dealerRevealView(bj, 0);
    expect(s0.dealerBJ).toBe(false);
    expect(s0.message).toContain('hole card');

    const s1 = dealerRevealView(bj, 1);
    expect(s1.dealerBJ).toBe(true);
    expect(s1.dealerTotal).toBe(21);
    expect(s1.resultsVisible).toBe(false);
    expect(s1.message).toContain('blackjack');

    const s2 = dealerRevealView(bj, 2);
    expect(s2.resultsVisible).toBe(true);
    expect(s2.dealerBJ).toBe(true);
  });

  it('reconstructs exact pre-settlement credits so scores do not spoil mid-draw', () => {
    // Player 0 started at 500, split (5 + 5) and doubled hand 0 (10 + 5 = 15 staked -> 485).
    // Hand 0 wins (+10, gross 20), hand 1 loses (-5, gross 0) -> settled credits = 505.
    // Player 1 started at 500, bet 5 (-> 495), got blackjack (+10, gross 15) -> settled credits = 510.
    const bj = makeBj({
      dealerUp: card(10),
      dealerHole: card(7),
      dealerTotal: 17,
      settled: true,
      hands: [
        [
          {
            cards: [card(5), card(6), card(10)],
            hidden: false,
            cardCount: 3,
            bet: 10,
            total: 21,
            soft: false,
            result: 'win',
            net: 10,
          },
          {
            cards: [card(5, 1), card(10, 1)],
            hidden: false,
            cardCount: 2,
            bet: 5,
            total: 15,
            soft: false,
            result: 'lose',
            net: -5,
          },
        ],
        [
          {
            cards: [card(14, 2), card(13, 2)],
            hidden: false,
            cardCount: 2,
            bet: 5,
            total: 21,
            soft: true,
            result: 'blackjack',
            net: 10,
          },
        ],
      ],
    });
    const view = makeView(bj, [505, 510]);
    expect(preSettleBjCredits(view)).toEqual([485, 495]);
  });

  it('uses faster timings in turbo mode and changes settle key across epochs', () => {
    expect(stepDelayMs(2, 0, true)).toBeLessThan(stepDelayMs(2, 0, false));
    expect(stepDelayMs(2, 1, true)).toBeLessThan(stepDelayMs(2, 1, false));
    expect(stepDelayMs(2, 3, true)).toBeLessThan(stepDelayMs(2, 3, false));

    const bj = makeBj({ dealerHole: card(7), dealerTotal: 17, settled: true });
    const v = makeView(bj);
    expect(bjSettleKey(v, 0)).not.toBe(bjSettleKey(v, 1));
  });
});
