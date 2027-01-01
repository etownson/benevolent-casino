/**
 * Benevolence AI™ — Autonomous Leisure Engine.
 *
 * Pure, unit-testable brain for BCC's comical AI auto-play across Benevolent
 * Blackjack and Benevolent Jacks or Better:
 *  - Exact milestone stop logic so the player always takes over when the
 *    Huge, Enormous, Awesome Prize™ milestone is reached.
 *  - Bankroll-aware optimal wager sizing (with safe clamping for locked bets).
 *  - Affordability-safe Blackjack Benevolent Strategy action selector.
 *  - Step-by-step Video Poker hold cascade planner so players can watch each
 *    HOLD button light up clearly.
 *  - Tuned pacing delays: brisker than a human can comfortably sustain, clear
 *    enough to follow every card/action, with generous resonant beats after wins.
 *  - Satirical BCC corporate AI propaganda highlighting how AI makes life
 *    better in every way — including playing our games for us.
 */
import { handValue, legalActions } from '../core/blackjack/engine';
import { benevolentStrategy } from '../core/blackjack/strategy';
import { BlackjackAction, BlackjackState } from '../core/blackjack/types';
import { HandRank } from '../core/videopoker/types';
import { getPrizeHype, TOTAL_REWARDS } from './progression';

export type AiGame = 'blackjack' | 'videopoker';

export type BjWinOutcome = 'natural_bj' | 'big_win' | 'twenty_one' | 'win' | 'push' | 'loss';

export const BJ_CHIPS = [1, 5, 10, 25, 50] as const;
export const VP_DENOMS = [1, 2, 5] as const;
export const VP_MAX_COINS = 5;
/** Number of completed AI hands each satirical AI message stays displayed before advancing. */
export const AI_MESSAGE_HANDS = 5;

// ---------------------------------------------------------------------------
// Milestone Stop Guard
// ---------------------------------------------------------------------------

/**
 * Returns true when AI Auto-Play MUST stop so the player can take over for the
 * Grand Prize Ceremony (or the Benevolence Family Finale after all 5 prizes).
 * Once all 5 prizes are claimed AND the finale has been seen, returns false so
 * endless post-game AI watching is unrestricted.
 */
export function shouldStopForMilestone(
  bankroll: number,
  goalCredits: number,
  rewardsClaimed: number,
  familyFinaleSeen: boolean,
): boolean {
  if (rewardsClaimed < TOTAL_REWARDS) {
    return bankroll >= goalCredits;
  }
  return !familyFinaleSeen;
}

// ---------------------------------------------------------------------------
// Wager Sizing (Smart Auto-Bet + Safe Manual Clamping)
// ---------------------------------------------------------------------------

/** Bankroll-scaled Blackjack chip choice (always affordable; 0 if < 1 CR). */
export function chooseBlackjackAutoBet(bankroll: number): number {
  if (!Number.isFinite(bankroll) || bankroll < 1) return 0;
  if (bankroll >= 1000) return 50;
  if (bankroll >= 400) return 25;
  if (bankroll >= 150) return 10;
  if (bankroll >= 40) return 5;
  return 1;
}

/** Clamp a player-chosen Blackjack chip to the highest affordable chip (0 if < 1 CR). */
export function clampBlackjackBet(desiredBet: number, bankroll: number): number {
  if (!Number.isFinite(bankroll) || bankroll < 1) return 0;
  if (desiredBet >= 1 && desiredBet <= bankroll) return desiredBet;
  for (let i = BJ_CHIPS.length - 1; i >= 0; i--) {
    if (BJ_CHIPS[i] <= bankroll) return BJ_CHIPS[i];
  }
  return Math.max(1, Math.floor(bankroll));
}

export interface VideoPokerWager {
  denom: number;
  coins: number;
}

/**
 * Bankroll-scaled Video Poker wager — always prefers 5 coins (800× Royal max)
 * whenever affordable, scaling denomination cleanly up to 5 CR (25 CR/hand).
 */
export function chooseVideoPokerAutoWager(bankroll: number): VideoPokerWager | null {
  if (!Number.isFinite(bankroll) || bankroll < 1) return null;
  if (bankroll >= 450) return { denom: 5, coins: 5 };
  if (bankroll >= 180) return { denom: 2, coins: 5 };
  if (bankroll >= 25) return { denom: 1, coins: 5 };
  return { denom: 1, coins: Math.max(1, Math.min(VP_MAX_COINS, Math.floor(bankroll))) };
}

/** Clamp a player-chosen Video Poker denom/coins to an affordable wager (null if < 1 CR). */
export function clampVideoPokerWager(
  desiredDenom: number,
  desiredCoins: number,
  bankroll: number,
): VideoPokerWager | null {
  if (!Number.isFinite(bankroll) || bankroll < 1) return null;
  const safeCoins = Math.max(1, Math.min(VP_MAX_COINS, Math.floor(desiredCoins)));
  const safeDenom = VP_DENOMS.includes(desiredDenom as (typeof VP_DENOMS)[number])
    ? desiredDenom
    : 1;
  if (safeDenom * safeCoins <= bankroll) {
    return { denom: safeDenom, coins: safeCoins };
  }
  if (safeDenom <= bankroll) {
    return {
      denom: safeDenom,
      coins: Math.max(1, Math.min(VP_MAX_COINS, Math.floor(bankroll / safeDenom))),
    };
  }
  for (let i = VP_DENOMS.length - 1; i >= 0; i--) {
    const d = VP_DENOMS[i];
    if (d <= bankroll) {
      return { denom: d, coins: Math.max(1, Math.min(VP_MAX_COINS, Math.floor(bankroll / d))) };
    }
  }
  return { denom: 1, coins: 1 };
}

// ---------------------------------------------------------------------------
// Affordability-Safe Blackjack Optimal Decision
// ---------------------------------------------------------------------------

function dealerUpPoint(state: BlackjackState): number {
  if (state.dealerUp === null) return 10;
  const r = (state.dealerUp >> 2) + 2;
  if (r === 14) return 11;
  return r >= 10 ? 10 : r;
}

/**
 * Picks the exact payout-optimal Benevolent Strategy action for the active
 * Blackjack hand, with an affordability-safe fallback if Double or Split
 * exceeds the player's remaining bankroll. Guaranteed legal and affordable.
 */
export function chooseBlackjackAutoAction(
  state: BlackjackState,
  availableBankroll: number,
): BlackjackAction {
  const legal = legalActions(state);
  if (legal.length === 0) return 'stand';

  const hand = state.playerHands[state.activeHand];
  const preferred = benevolentStrategy(state);
  const canAffordExtra = hand ? hand.bet <= availableBankroll : false;

  if (legal.includes(preferred)) {
    if ((preferred !== 'double' && preferred !== 'split') || canAffordExtra) {
      return preferred;
    }
  }

  // Fallback when optimal move (double or split) is unaffordable.
  if (!legal.includes('hit')) {
    return 'stand';
  }
  const { total, soft } = handValue(hand);
  const d = dealerUpPoint(state);

  if (preferred === 'double') {
    // Classic Ds spots (soft 18+ vs dealer weak cards) stand when doubling is unavailable.
    if (soft && total >= 18) return 'stand';
    if (!soft && total >= 17) return 'stand';
    return 'hit';
  }

  // Unaffordable split: play the combined total cleanly.
  if (soft) {
    return total >= 18 ? 'stand' : 'hit';
  }
  if (total >= 17) return 'stand';
  if (total >= 13 && d >= 2 && d <= 6) return 'stand';
  if (total === 12 && d >= 4 && d <= 6) return 'stand';
  return 'hit';
}

const BJ_ACTION_VERB: Record<BlackjackAction, string> = {
  hit: 'HIT',
  stand: 'STAND',
  double: 'DOUBLE DOWN',
  split: 'SPLIT',
  surrender: 'SURRENDER',
};

/** Concise readable readout of the Blackjack AI move. */
export function describeBlackjackMove(state: BlackjackState, action: BlackjackAction): string {
  const hand = state.playerHands[state.activeHand];
  if (!hand) return BJ_ACTION_VERB[action];
  const hv = handValue(hand);
  const d = dealerUpPoint(state);
  const dStr = d === 11 ? 'A' : String(d);
  const totalStr = hv.soft ? `Soft ${hv.total}` : `${hv.total}`;
  return `${totalStr} vs ${dStr} → ${BJ_ACTION_VERB[action]}`;
}

// ---------------------------------------------------------------------------
// Video Poker Step-by-Step Hold Cascade Plan
// ---------------------------------------------------------------------------

/**
 * Returns the left-to-right list of card indices (0..4) whose current hold state
 * differs from `targetHolds`. Stepping through these one-by-one lets the player
 * watch BCC AI™ toggle each HOLD button cleanly.
 */
export function computeHoldTogglePlan(currentHeld: readonly boolean[], targetHolds: readonly number[]): number[] {
  const want = new Set(targetHolds);
  const toggles: number[] = [];
  for (let i = 0; i < 5; i++) {
    if (Boolean(currentHeld[i]) !== want.has(i)) {
      toggles.push(i);
    }
  }
  return toggles;
}

/** First card index (0..4) that still needs toggling to reach `targetHolds`, or null if done. */
export function nextHoldToggleIndex(currentHeld: readonly boolean[], targetHolds: readonly number[]): number | null {
  const plan = computeHoldTogglePlan(currentHeld, targetHolds);
  return plan.length > 0 ? plan[0] : null;
}

// ---------------------------------------------------------------------------
// Carefully Tuned Pacing (Faster Than Human, Easy To Follow, Resonant Wins)
// ---------------------------------------------------------------------------

export interface VpAutoTimings {
  beforeInitialDeal: number;
  afterDealScan: number;
  betweenHoldToggles: number;
  afterHoldsBeforeDraw: number;
  noToggleBeforeDraw: number;
  buttonFlashMs: number;
}

export function getVpAutoTimings(turbo: boolean): VpAutoTimings {
  return turbo
    ? {
        beforeInitialDeal: 210,
        afterDealScan: 260,
        betweenHoldToggles: 95,
        afterHoldsBeforeDraw: 210,
        noToggleBeforeDraw: 190,
        buttonFlashMs: 95,
      }
    : {
        beforeInitialDeal: 320,
        afterDealScan: 390,
        betweenHoldToggles: 135,
        afterHoldsBeforeDraw: 310,
        noToggleBeforeDraw: 280,
        buttonFlashMs: 140,
      };
}

const VP_SETTLE_BASE_MS: Record<HandRank, number> = {
  highCard: 540,
  pairJacksOrBetter: 1120,
  twoPair: 1380,
  threeKind: 1680,
  straight: 1980,
  flush: 2320,
  fullHouse: 2820,
  fourKind: 3320,
  straightFlush: 3880,
  royalFlush: 4720,
};

/**
 * Post-draw pause in Video Poker before dealing the next hand.
 * Losses clear briskly; every winning rung holds a distinct, escalating beat
 * synced with the 9-tier coin dispenser and musical fanfare so wins resonate!
 */
export function vpAfterSettleDelayMs(
  hand: HandRank,
  rebateTriggered: boolean,
  turbo: boolean,
): number {
  const isWin = hand !== 'highCard';
  let ms = VP_SETTLE_BASE_MS[hand] ?? 540;
  if (rebateTriggered) {
    ms = Math.max(ms, 1520);
  }
  if (turbo) {
    // Keep wins resonant even in turbo, while tightening non-win clearance.
    ms = Math.round(ms * (isWin || rebateTriggered ? 0.78 : 0.68));
  }
  return ms;
}

export interface BjAutoTimings {
  beforeInitialDeal: number;
  bettingBreath: number;
  insuranceDecision: number;
  beforeActionHighlight: number;
  actionHighlightHold: number;
  buttonFlashMs: number;
}

export function getBjAutoTimings(turbo: boolean): BjAutoTimings {
  return turbo
    ? {
        beforeInitialDeal: 210,
        bettingBreath: 190,
        insuranceDecision: 320,
        beforeActionHighlight: 220,
        actionHighlightHold: 120,
        buttonFlashMs: 95,
      }
    : {
        beforeInitialDeal: 320,
        bettingBreath: 280,
        insuranceDecision: 480,
        beforeActionHighlight: 330,
        actionHighlightHold: 180,
        buttonFlashMs: 140,
      };
}

const BJ_SETTLE_BASE_MS: Record<BjWinOutcome, number> = {
  loss: 680,
  push: 740,
  win: 1280,
  twenty_one: 1700,
  big_win: 2050,
  natural_bj: 2350,
};

/**
 * Post-settlement pause in Blackjack before clearing for the next hand.
 * Losses and pushes stay crisp; wins, 2:1 21s, big doubles/splits, and 3:1
 * Natural Blackjacks hold a resonant beat so the fanfare & coins land fully!
 */
export function bjAfterSettleDelayMs(
  outcome: BjWinOutcome,
  rebateTriggered: boolean,
  turbo: boolean,
): number {
  const isWin = outcome !== 'loss' && outcome !== 'push';
  let ms = BJ_SETTLE_BASE_MS[outcome] ?? 680;
  if (rebateTriggered) {
    ms = Math.max(ms, 1520);
  }
  if (turbo) {
    ms = Math.round(ms * (isWin || rebateTriggered ? 0.78 : 0.68));
  }
  return ms;
}

// ---------------------------------------------------------------------------
// Comical BCC AI™ Satire Copy — Celebrating AI Playing Our Games For Us!
// ---------------------------------------------------------------------------

export interface AiBenefitPitch {
  icon: string;
  title: string;
  body: string;
}

export const AI_BRIEFING_BENEFITS: readonly AiBenefitPitch[] = [
  {
    icon: '✍️',
    title: 'Everyday Life, Effortlessly Outsourced',
    body: 'AI already writes your emails, summarizes your books, paints your art, and plans your vacations. Why should recreation be the one chore left on your plate?',
  },
  {
    icon: '🎮',
    title: 'Zero-Effort Gaming Liberation™',
    body: 'Save your precious human wrists from the grueling labor of clicking DEAL and HOLD. BCC AI™ heroically experiences peak casino thrills on your behalf while you relax and watch.',
  },
  {
    icon: '🧠',
    title: 'Superhuman Benevolent Math',
    body: 'Powered by BCC’s exact +EV Benevolent Strategy solver — faster than a human can sustain, smooth enough to follow every card, with a respectful pause after wins so your joy resonates.',
  },
  {
    icon: '🎁',
    title: 'Polite Awesome-Prize Handoff',
    body: 'The instant your credits cross the Awesome Prize milestone, BCC AI™ gracefully steps aside so YOU can personally take over the glorious reward ceremony!',
  },
];

export const AI_PROPAGANDA_LINES: readonly string[] = [
  'AI writes our emails, paints our art, and now bravely plays our games for us. Truly the golden age of human leisure.',
  'Human finger strain prevented: 100%. Fun successfully offloaded to the cloud.',
  'Why spend evenings making choices in a game when BCC AI™ can make mathematically superior choices while you blink?',
  'First AI summarized our novels. Then it curated our playlists. Today, it conquers the final chore: playing video games.',
  'Sit back and hydrate, {name} — our neural network is experiencing peak Vegas excitement on your behalf.',
  'BCC Productivity Study: Guests who outsource their hobbies to AI gain 400% more free time to stare at progress bars.',
  'Look at those crisp, decisive plays. A human might have hesitated, doubted themselves, or even felt something.',
  'From drafting your wedding vows to splitting eights, AI is quietly upgrading every facet of human existence.',
  'You don’t churn your own butter or forage your own Wi-Fi. Why on earth would you play your own casino games?',
  'Think of all the extra leisure time you now have to watch an algorithm enjoy your leisure time.',
  'Our engineers asked, “What if games didn’t require a player?” The Board wept with joy and funded it immediately.',
  'AI already drives our cars, answers our texts, and picks our dinners — letting it chase your Awesome Prize is just progress.',
  'Rest your wrists, {name}. You’ve worked hard all day — let our silicon intern harvest your fictional dopamine.',
  'Playing manually is so last decade. True luxury is watching software accumulate credits to validate your self-worth.',
  'BCC Wellness Bulletin: Outsourcing gameplay to AI reduces strenuous manual button-pressing by up to 100%.',
  'Don’t worry, {name} — the instant we reach the Awesome Prize milestone, we’ll gently hand the steering wheel back to you!',
  'Every hand BCC AI™ plays frees up 2.1 precious seconds for you to marvel at how convenient modern life has become.',
  'BCC AI™ never gets tired, never tilts, and never questions why a corporation ties human value to fictional credits.',
];

export const AI_BIG_WIN_QUIPS: readonly string[] = [
  'Peak joy achieved with zero human effort! Pausing a beat so it resonates.',
  'You’re welcome, {name}! Celebrating mathematically on your behalf.',
  'Look how much better life is when algorithms catch the hot streaks for you!',
  'Holding a respectful pause so your human nervous system can savor this win.',
  'Another triumph for Autonomous Leisure™! Aren’t you glad you didn’t have to click?',
  'Dopamine harvested efficiently, {name}. Resuming automated fun in a moment…',
];

export function formatAiLine(template: string, screenName: string): string {
  const name = screenName.trim() || 'Valued Guest';
  return template.replace(/\{name\}/g, name);
}

export function getAiPropagandaLine(index: number, screenName: string): string {
  const safeIdx = ((index % AI_PROPAGANDA_LINES.length) + AI_PROPAGANDA_LINES.length) % AI_PROPAGANDA_LINES.length;
  return formatAiLine(AI_PROPAGANDA_LINES[safeIdx], screenName);
}

/**
 * Returns the comical AI text message for the current hand count, keeping the
 * exact same message steady for `AI_MESSAGE_HANDS` (5) hands before advancing.
 */
export function getAiMessageForHand(
  baseIndex: number,
  handsPlayed: number,
  screenName: string,
): string {
  const bucket = Math.floor(Math.max(0, handsPlayed) / AI_MESSAGE_HANDS);
  return getAiPropagandaLine(baseIndex + bucket, screenName);
}

export function getAiBigWinQuip(index: number, screenName: string): string {
  const safeIdx = ((index % AI_BIG_WIN_QUIPS.length) + AI_BIG_WIN_QUIPS.length) % AI_BIG_WIN_QUIPS.length;
  return formatAiLine(AI_BIG_WIN_QUIPS[safeIdx], screenName);
}

export function buildMilestoneHandoffMessage(
  screenName: string,
  goalCredits: number,
  rewardsClaimed: number,
  handsPlayedByAi: number,
): string {
  const name = screenName.trim() || 'Valued Guest';
  const hype = getPrizeHype(rewardsClaimed);
  if (rewardsClaimed >= TOTAL_REWARDS) {
    return `🤖 BCC AI™ STEPPING ASIDE: Urgent Executive Dispatch waiting for ${name}! Returning manual control so you can accept your eternal place in the Benevolence Family™.`;
  }
  const handsPart =
    handsPlayedByAi > 0
      ? ` after effortlessly playing ${handsPlayedByAi.toLocaleString()} ${handsPlayedByAi === 1 ? 'hand' : 'hands'} for you`
      : '';
  return `🤖 BCC AI™ MISSION ACCOMPLISHED! Reached ${goalCredits.toLocaleString()} CR for ${hype.shortLabel}${handsPart} — handing control back to ${name} so you can personally enjoy the reward ceremony!`;
}

export function buildAlreadyAtMilestoneMessage(
  screenName: string,
  rewardsClaimed: number,
): string {
  const name = screenName.trim() || 'Valued Guest';
  const hype = getPrizeHype(rewardsClaimed);
  return `🤖 BCC AI™ POLITELY DECLINES: ${name}, you’ve already reached ${hype.shortLabel}! Claim your Awesome Prize manually first — some moments are too glorious to automate (for now)!`;
}

export function buildAiBrokeMessage(screenName: string): string {
  const name = screenName.trim() || 'Valued Guest';
  return `🤖 BCC AI™ PAUSED: Even world-changing AI hits variance, ${name}! Visit the Floor or Settings (⚙) for a free BCC Dignity Top-Up to resume.`;
}

export function buildAiDisengageMessage(screenName: string, handsPlayedByAi: number): string {
  const name = screenName.trim() || 'Valued Guest';
  if (handsPlayedByAi <= 0) {
    return `🤖 BCC AI™ DISENGAGED — Manual control restored. Brave choice, ${name}!`;
  }
  return `🤖 BCC AI™ DISENGAGED after playing ${handsPlayedByAi.toLocaleString()} ${handsPlayedByAi === 1 ? 'hand' : 'hands'} for you — brave of you to take back manual control, ${name}!`;
}
