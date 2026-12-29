/**
 * Client-side staged reveal for Tournament Blackjack settlement.
 *
 * The server settles the hand atomically once both players finish acting (or on
 * a dealer natural), sending the dealer's hole card, drawn cards, opponent's
 * cards, and payouts in one MatchView. Stepping through the dealer's hole flip
 * and each draw locally lets both players watch the dealer play out the hand
 * card-by-card instead of flashing straight to the results — without keeping
 * the Durable Object awake or adding extra wire round-trips.
 *
 * Stage timeline for a settled BJ hand with D = dealerDrawn.length cards:
 *   0           : players done (both players' cards shown), dealer hole still down
 *   1           : dealer flips hole card
 *   2 .. 1 + D  : dealer draws card 0 .. D - 1, one per step
 *   2 + D       : results, credits, and READY controls appear
 */
import { Card } from '../core/cards';
import { handValue } from '../core/blackjack/engine';
import { MatchView, ViewBJ } from '../net/protocol';

export interface DealerRevealView {
  /** True while the dealer hole flip / draw sequence is still stepping. */
  revealing: boolean;
  /** True once all dealer cards have landed and hand results should be shown. */
  resultsVisible: boolean;
  /** True once the dealer's hole card is face-up. */
  holeVisible: boolean;
  /** Prefix of bj.dealerDrawn visible at this stage. */
  visibleDrawn: Card[];
  /** Live total of the currently visible dealer cards. */
  dealerTotal: number;
  dealerSoft: boolean;
  dealerBust: boolean;
  dealerBJ: boolean;
  /** Step-by-step dealer narration while settled (null while players are acting). */
  message: string | null;
}

/** Final stage index where all dealer draws and hand results are visible. */
export function finalRevealStage(bj: ViewBJ | null): number {
  if (!bj || !bj.settled) return 0;
  return 2 + bj.dealerDrawn.length;
}

/** Stable key identifying a specific settled Blackjack hand. */
export function bjSettleKey(view: MatchView | null, matchEpoch: number): string {
  const bj = view?.bj;
  if (!view || !bj || !bj.settled) return '';
  return [
    matchEpoch,
    view.roomId,
    view.round,
    view.handInRound,
    bj.dealerUp,
    bj.dealerHole,
    bj.dealerDrawn.join(','),
  ].join(':');
}

/** Delay (ms) before advancing from `stage` to `stage + 1`. */
export function stepDelayMs(drawnCount: number, stage: number, turbo: boolean): number {
  if (stage === 0) return turbo ? 150 : 450;
  if (stage <= drawnCount) return turbo ? 250 : 650;
  return turbo ? 200 : 500;
}

/** Derive what the Blackjack felt should display for a given reveal stage. */
export function dealerRevealView(bj: ViewBJ, stage: number): DealerRevealView {
  if (!bj.settled || bj.dealerHole === null) {
    const up = handValue({ cards: [bj.dealerUp] });
    return {
      revealing: false,
      resultsVisible: false,
      holeVisible: false,
      visibleDrawn: [],
      dealerTotal: bj.dealerTotal ?? up.total,
      dealerSoft: up.soft,
      dealerBust: false,
      dealerBJ: false,
      message: null,
    };
  }

  const drawnCount = bj.dealerDrawn.length;
  const doneStage = 2 + drawnCount;
  const clamped = Math.max(0, Math.min(stage, doneStage));
  const holeVisible = clamped >= 1;
  const visibleDrawnCount = Math.max(0, Math.min(drawnCount, clamped - 1));
  const visibleDrawn = bj.dealerDrawn.slice(0, visibleDrawnCount);
  const resultsVisible = clamped >= doneStage;
  const revealing = !resultsVisible;

  const visibleCards: Card[] = holeVisible
    ? [bj.dealerUp, bj.dealerHole, ...visibleDrawn]
    : [bj.dealerUp];
  const hv = handValue({ cards: visibleCards });
  const dealerBust = holeVisible && hv.total > 21;
  const dealerBJ = holeVisible && bj.dealerBJ;

  let message: string;
  if (!holeVisible) {
    message = bj.dealerBJ ? 'Dealer checks hole card…' : "Players done — dealer's turn…";
  } else if (dealerBJ) {
    message = resultsVisible
      ? 'Dealer blackjack — press READY for the next hand'
      : 'Dealer has blackjack!';
  } else if (clamped <= drawnCount) {
    const soft = hv.soft ? ' (soft)' : '';
    message =
      clamped === 1
        ? `Dealer reveals ${hv.total}${soft} — drawing…`
        : `Dealer has ${hv.total}${soft} — drawing…`;
  } else if (dealerBust) {
    message = resultsVisible
      ? `Dealer busts with ${hv.total} — press READY for the next hand`
      : `Dealer busts with ${hv.total}!`;
  } else {
    message = resultsVisible
      ? `Dealer stands on ${hv.total} — press READY for the next hand`
      : `Dealer stands on ${hv.total}`;
  }

  return {
    revealing,
    resultsVisible,
    holeVisible,
    visibleDrawn,
    dealerTotal: hv.total,
    dealerSoft: hv.soft,
    dealerBust,
    dealerBJ,
    message,
  };
}

/**
 * Reconstruct each player's pre-settlement credits while the dealer is still
 * drawing so the top strip doesn't spoil the outcome before the last card lands.
 * Mirrors server/tournament/match.ts: gross payout added at settle = sum(net + bet).
 */
export function preSettleBjCredits(view: MatchView): [number, number] | null {
  const bj = view.bj;
  if (!bj || !bj.settled) return null;
  return [0, 1].map((p) => {
    const gross = bj.hands[p].reduce((sum, h) => sum + (h.net ?? 0) + h.bet, 0);
    return Math.max(0, view.players[p].credits - gross);
  }) as [number, number];
}
