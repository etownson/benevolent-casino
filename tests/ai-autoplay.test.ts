/**
 * Unit tests for Benevolence AI™ Auto-Play logic:
 * milestone handoff stop conditions, smart wager scaling & clamping,
 * affordability-safe Blackjack optimal play, Video Poker hold cascade planning,
 * resonant win pacing, and satirical BCC AI copy formatting.
 */
import { describe, expect, it } from 'vitest';
import { Card } from '../src/core/cards';
import { legalActions, makeState } from '../src/core/blackjack/engine';
import { DEFAULT_BJ_CONFIG } from '../src/core/blackjack/types';
import { VP_PAYTABLE_ORDER } from '../src/ui/vpSfx';
import { GOAL_CREDITS, TOTAL_REWARDS } from '../src/ui/progression';
import {
  AI_BIG_WIN_QUIPS,
  AI_BRIEFING_BENEFITS,
  AI_MESSAGE_HANDS,
  AI_PROPAGANDA_LINES,
  BJ_CHIPS,
  bjAfterSettleDelayMs,
  buildAiBrokeMessage,
  buildAiDisengageMessage,
  buildAlreadyAtMilestoneMessage,
  buildMilestoneHandoffMessage,
  chooseBlackjackAutoAction,
  chooseBlackjackAutoBet,
  chooseVideoPokerAutoWager,
  clampBlackjackBet,
  clampVideoPokerWager,
  computeHoldTogglePlan,
  describeBlackjackMove,
  getAiBigWinQuip,
  getAiMessageForHand,
  getAiPropagandaLine,
  getBjAutoTimings,
  getVpAutoTimings,
  nextHoldToggleIndex,
  shouldStopForMilestone,
  vpAfterSettleDelayMs,
} from '../src/ui/aiAutoPlay';

function card(rank: number, suit = 0): Card {
  return ((rank - 2) << 2) | suit;
}

function makePlayerBjState(playerCards: Card[], dealerUp: Card, bet = 25) {
  const st = makeState(DEFAULT_BJ_CONFIG);
  st.phase = 'player';
  st.dealerUp = dealerUp;
  st.dealerHole = card(7, 3);
  st.playerHands = [
    {
      cards: playerCards,
      bet,
      done: false,
      doubled: false,
      fromSplit: false,
      surrendered: false,
      result: null,
    },
  ];
  st.activeHand = 0;
  return st;
}

describe('milestone stop guard', () => {
  it('stops immediately when crossing goalCredits for any unclaimed reward tier (0..4)', () => {
    for (let claimed = 0; claimed < TOTAL_REWARDS; claimed++) {
      expect(shouldStopForMilestone(500, GOAL_CREDITS, claimed, false)).toBe(false);
      expect(shouldStopForMilestone(GOAL_CREDITS - 0.5, GOAL_CREDITS, claimed, false)).toBe(false);
      expect(shouldStopForMilestone(GOAL_CREDITS, GOAL_CREDITS, claimed, false)).toBe(true);
      expect(shouldStopForMilestone(GOAL_CREDITS + 125, GOAL_CREDITS, claimed, false)).toBe(true);
    }
  });

  it('stops for unseen Benevolence Family finale, then permits endless post-game watching', () => {
    expect(shouldStopForMilestone(500, GOAL_CREDITS, TOTAL_REWARDS, false)).toBe(true);
    expect(shouldStopForMilestone(500, GOAL_CREDITS, TOTAL_REWARDS, true)).toBe(false);
    expect(shouldStopForMilestone(99999, GOAL_CREDITS, TOTAL_REWARDS, true)).toBe(false);
  });
});

describe('wager sizing & safe clamping', () => {
  it('scales Blackjack chips safely with bankroll and never exceeds available funds', () => {
    expect(chooseBlackjackAutoBet(0)).toBe(0);
    expect(chooseBlackjackAutoBet(0.5)).toBe(0);
    expect(chooseBlackjackAutoBet(1)).toBe(1);
    expect(chooseBlackjackAutoBet(39)).toBe(1);
    expect(chooseBlackjackAutoBet(40)).toBe(5);
    expect(chooseBlackjackAutoBet(150)).toBe(10);
    expect(chooseBlackjackAutoBet(400)).toBe(25);
    expect(chooseBlackjackAutoBet(1000)).toBe(50);
    expect(chooseBlackjackAutoBet(7490)).toBe(50);

    for (const br of [1, 4, 5, 12, 40, 100, 399, 500, 999, 5000]) {
      const b = chooseBlackjackAutoBet(br);
      expect(BJ_CHIPS).toContain(b);
      expect(b).toBeLessThanOrEqual(br);
    }
  });

  it('clamps manually chosen Blackjack bets cleanly when bankroll dips', () => {
    expect(clampBlackjackBet(50, 500)).toBe(50);
    expect(clampBlackjackBet(50, 30)).toBe(25);
    expect(clampBlackjackBet(25, 12)).toBe(10);
    expect(clampBlackjackBet(10, 4)).toBe(1);
    expect(clampBlackjackBet(10, 0.5)).toBe(0);
  });

  it('scales Video Poker denom and prefers 5 coins whenever affordable', () => {
    expect(chooseVideoPokerAutoWager(0)).toBeNull();
    expect(chooseVideoPokerAutoWager(0.5)).toBeNull();
    expect(chooseVideoPokerAutoWager(3)).toEqual({ denom: 1, coins: 3 });
    expect(chooseVideoPokerAutoWager(25)).toEqual({ denom: 1, coins: 5 });
    expect(chooseVideoPokerAutoWager(180)).toEqual({ denom: 2, coins: 5 });
    expect(chooseVideoPokerAutoWager(450)).toEqual({ denom: 5, coins: 5 });

    for (const br of [1, 2, 5, 19, 100, 200, 500, 7400]) {
      const w = chooseVideoPokerAutoWager(br);
      expect(w).not.toBeNull();
      expect(w!.denom * w!.coins).toBeLessThanOrEqual(br);
    }
  });

  it('clamps manually chosen Video Poker wagers cleanly when bankroll dips', () => {
    expect(clampVideoPokerWager(5, 5, 500)).toEqual({ denom: 5, coins: 5 });
    expect(clampVideoPokerWager(5, 5, 15)).toEqual({ denom: 5, coins: 3 });
    expect(clampVideoPokerWager(5, 5, 4)).toEqual({ denom: 2, coins: 2 });
    expect(clampVideoPokerWager(2, 5, 1)).toEqual({ denom: 1, coins: 1 });
    expect(clampVideoPokerWager(1, 5, 0)).toBeNull();
  });
});

describe('affordability-safe Blackjack AI decisions', () => {
  it('doubles 11 vs 6 when affordable and falls back safely to hit when short on funds', () => {
    const st = makePlayerBjState([card(6, 0), card(5, 1)], card(6, 2), 25);
    expect(chooseBlackjackAutoAction(st, 100)).toBe('double');
    expect(chooseBlackjackAutoAction(st, 10)).toBe('hit');
    expect(describeBlackjackMove(st, 'double')).toBe('11 vs 6 → DOUBLE DOWN');
  });

  it('doubles soft 18 vs 4 when affordable and falls back to stand when unaffordable', () => {
    const st = makePlayerBjState([card(14, 0), card(7, 1)], card(4, 2), 25);
    expect(chooseBlackjackAutoAction(st, 100)).toBe('double');
    expect(chooseBlackjackAutoAction(st, 0)).toBe('stand');
  });

  it('splits 8,8 vs 6 when affordable and falls back to stand (hard 16 vs 6) when unaffordable', () => {
    const st = makePlayerBjState([card(8, 0), card(8, 1)], card(6, 2), 25);
    expect(chooseBlackjackAutoAction(st, 100)).toBe('split');
    expect(chooseBlackjackAutoAction(st, 5)).toBe('stand');
  });

  it('always returns a legal and affordable action even with 0 remaining credits', () => {
    const spots: Array<[Card[], Card]> = [
      [[card(14, 0), card(14, 1)], card(10, 2)],
      [[card(9, 0), card(9, 1)], card(6, 2)],
      [[card(10, 0), card(6, 1)], card(10, 2)],
      [[card(14, 0), card(6, 1)], card(5, 2)],
      [[card(5, 0), card(5, 1)], card(8, 2)],
    ];
    for (const [cards, up] of spots) {
      const st = makePlayerBjState(cards, up, 50);
      const legal = legalActions(st);
      const action = chooseBlackjackAutoAction(st, 0);
      expect(legal).toContain(action);
      expect(action).not.toBe('double');
      expect(action).not.toBe('split');
    }
  });
});

describe('Video Poker step-by-step hold cascade', () => {
  it('plans left-to-right toggles and cleanly breaks auto-held hands when needed', () => {
    expect(computeHoldTogglePlan([false, false, false, false, false], [1, 3])).toEqual([1, 3]);
    expect(nextHoldToggleIndex([false, false, false, false, false], [1, 3])).toBe(1);

    // Suppose auto-hold kept a pair at [0, 2], but optimal play breaks it for 4-to-a-Royal [0, 1, 3, 4]:
    const plan = computeHoldTogglePlan([true, false, true, false, false], [0, 1, 3, 4]);
    expect(plan).toEqual([1, 2, 3, 4]);

    // Already matching optimal holds:
    expect(computeHoldTogglePlan([true, false, true, false, false], [0, 2])).toEqual([]);
    expect(nextHoldToggleIndex([true, false, true, false, false], [0, 2])).toBeNull();
  });
});

describe('pacing and win resonance beats', () => {
  it('holds a strictly longer beat after Video Poker wins and escalates across all 9 paytable rungs', () => {
    const lossMs = vpAfterSettleDelayMs('highCard', false, false);
    let prev = lossMs;
    for (const rank of VP_PAYTABLE_ORDER) {
      const ms = vpAfterSettleDelayMs(rank, false, false);
      expect(ms).toBeGreaterThan(prev);
      prev = ms;
    }

    // Even in turbo mode, wins clearly resonate longer than losses and turbo stays brisker than normal.
    const turboLoss = vpAfterSettleDelayMs('highCard', false, true);
    const turboJob = vpAfterSettleDelayMs('pairJacksOrBetter', false, true);
    const turboRoyal = vpAfterSettleDelayMs('royalFlush', false, true);
    expect(turboLoss).toBeLessThan(lossMs);
    expect(turboJob).toBeGreaterThan(turboLoss);
    expect(turboRoyal).toBeGreaterThan(turboJob);

    // Rebate refunds always get a readable resonance pause even on a losing hand.
    expect(vpAfterSettleDelayMs('highCard', true, false)).toBeGreaterThanOrEqual(1500);
  });

  it('holds a strictly longer beat after Blackjack wins and escalates by win tier', () => {
    const loss = bjAfterSettleDelayMs('loss', false, false);
    const push = bjAfterSettleDelayMs('push', false, false);
    const win = bjAfterSettleDelayMs('win', false, false);
    const twentyOne = bjAfterSettleDelayMs('twenty_one', false, false);
    const bigWin = bjAfterSettleDelayMs('big_win', false, false);
    const natBj = bjAfterSettleDelayMs('natural_bj', false, false);

    expect(win).toBeGreaterThan(loss);
    expect(win).toBeGreaterThan(push);
    expect(twentyOne).toBeGreaterThan(win);
    expect(bigWin).toBeGreaterThan(twentyOne);
    expect(natBj).toBeGreaterThan(bigWin);

    expect(bjAfterSettleDelayMs('loss', true, false)).toBeGreaterThanOrEqual(1500);
    expect(bjAfterSettleDelayMs('win', false, true)).toBeLessThan(win);
    expect(bjAfterSettleDelayMs('win', false, true)).toBeGreaterThan(
      bjAfterSettleDelayMs('loss', false, true),
    );
  });

  it('keeps normal pacing brisker than human sustained speed while readable after card deal animations', () => {
    const vp = getVpAutoTimings(false);
    const bj = getBjAutoTimings(false);
    // Card deal CSS animation is 280ms; scan/read delays exceed 280ms so cards land cleanly first.
    expect(vp.afterDealScan).toBeGreaterThan(280);
    expect(bj.beforeActionHighlight).toBeGreaterThan(280);
    expect(getVpAutoTimings(true).afterDealScan).toBeLessThan(vp.afterDealScan);
    expect(getBjAutoTimings(true).beforeActionHighlight).toBeLessThan(bj.beforeActionHighlight);
  });
});

describe('comical BCC AI satire copy', () => {
  it('provides rich satirical copy celebrating AI playing games for us and formats player names', () => {
    expect(AI_BRIEFING_BENEFITS.length).toBeGreaterThanOrEqual(4);
    expect(AI_PROPAGANDA_LINES.length).toBeGreaterThanOrEqual(15);
    expect(AI_BIG_WIN_QUIPS.length).toBeGreaterThanOrEqual(5);

    const line = getAiPropagandaLine(4, 'AcePlayer');
    expect(line).toContain('AcePlayer');
    expect(line).not.toContain('{name}');

    const fallback = getAiBigWinQuip(1, '');
    expect(fallback).toContain('Valued Guest');

    const handoff = buildMilestoneHandoffMessage('AcePlayer', GOAL_CREDITS, 0, 42);
    expect(handoff).toContain('AcePlayer');
    expect(handoff).toContain('7,500');
    expect(handoff).toContain('42 hands');

    expect(buildAlreadyAtMilestoneMessage('AcePlayer', 0)).toContain('AcePlayer');
    expect(buildAiBrokeMessage('AcePlayer')).toContain('Dignity Top-Up');
    expect(buildAiDisengageMessage('AcePlayer', 12)).toContain('12 hands');
  });

  it('keeps the exact same AI text message steady for 5 full hands before advancing', () => {
    expect(AI_MESSAGE_HANDS).toBe(5);
    const base = 2;
    const first = getAiMessageForHand(base, 0, 'AcePlayer');
    for (let h = 1; h < 5; h++) {
      expect(getAiMessageForHand(base, h, 'AcePlayer')).toBe(first);
    }
    const second = getAiMessageForHand(base, 5, 'AcePlayer');
    expect(second).not.toBe(first);
    for (let h = 6; h < 10; h++) {
      expect(getAiMessageForHand(base, h, 'AcePlayer')).toBe(second);
    }
    const third = getAiMessageForHand(base, 10, 'AcePlayer');
    expect(third).not.toBe(second);
  });
});
