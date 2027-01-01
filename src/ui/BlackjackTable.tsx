/**
 * Benevolent Blackjack — Electronic Vegas Video Blackjack Cabinet.
 * 2-deck shoe, Natural BJ pays 3:1, any 21 pays 2:1, player wins pushes on 21,
 * S17, DAS, late surrender, insurance, deep penetration (~+15.3% player edge).
 */
import { useEffect, useRef, useState } from 'react';
import { Card } from '../core/cards';
import { HiLoCounter } from '../core/blackjack/count';
import {
  BlackjackAction,
  BlackjackState,
  DEFAULT_BJ_CONFIG,
} from '../core/blackjack/types';
import {
  act,
  bindRng,
  dealRound,
  dealerShowsAce,
  finishDeal,
  handValue,
  legalActions,
  makeState,
  roundNet,
  takeInsurance,
} from '../core/blackjack/engine';
import { adviseBlackjack, insuranceAdvice } from '../core/blackjack/strategy';
import {
  BjWinOutcome,
  bjAfterSettleDelayMs,
  buildAiBrokeMessage,
  buildAiDisengageMessage,
  buildAlreadyAtMilestoneMessage,
  chooseBlackjackAutoAction,
  chooseBlackjackAutoBet,
  clampBlackjackBet,
  describeBlackjackMove,
  getAiBigWinQuip,
  getAiPropagandaLine,
  getBjAutoTimings,
} from './aiAutoPlay';
import { MachineProps } from './types';
import AiControlBanner from './AiControlBanner';
import CardView from './Card';
import CasinoMachine from './CasinoMachine';
import PaytablePlaque from './PaytablePlaque';
import useHotkeys from './useHotkeys';
import { preloadVideoPokerAudio, sfx } from './sfx';
import { fmt } from './persist';

const CHIPS = [1, 5, 10, 25, 50];

const ACTION_LABEL: Record<BlackjackAction, string> = {
  hit: 'HIT',
  stand: 'STAND',
  double: 'DOUBLE',
  split: 'SPLIT',
  surrender: 'SURRENDER',
};

const ACTION_KEY: Record<BlackjackAction, string> = {
  hit: 'H',
  stand: 'S',
  double: 'D',
  split: 'P',
  surrender: 'R',
};

const ACTION_BTN_CLASS: Record<BlackjackAction, string> = {
  hit: 'cab-btn-deal',
  stand: 'cab-btn-blue',
  double: 'cab-btn-gold',
  split: 'cab-btn-violet',
  surrender: 'cab-btn-red',
};

/** Avoid "-0.0" on the count mirror. */
function formatTrue(tc: number): string {
  return Math.abs(tc) < 0.05 ? '0.0' : tc.toFixed(1);
}

export default function BlackjackTable({
  bankroll,
  screenName,
  goalCredits,
  rewardsClaimed,
  milestoneReached,
  overlayPaused,
  aiIntroSeen,
  autoStartAi = false,
  onAutoStartConsumed,
  onRequestAiIntro,
  onAiMilestoneReached,
  onOpenPrize,
  showNotice,
  adjust,
  recordPlay,
  celebrate,
  settings,
  onExit,
}: MachineProps) {
  const stRef = useRef<BlackjackState | null>(null);
  if (!stRef.current) {
    stRef.current = makeState(DEFAULT_BJ_CONFIG);
    bindRng(stRef.current, () => Math.random());
  }
  const [tick, setTick] = useState(0);
  const [bet, setBet] = useState(() => Math.min(10, Math.max(1, Math.floor(bankroll))));
  const [insurancePrompt, setInsurancePrompt] = useState(false);
  const [message, setMessage] = useState(
    'NATURAL BLACKJACK PAYS 3:1 · ANY 21 PAYS 2:1 · PLAYER WINS 21 PUSHES',
  );
  const [showPlaque, setShowPlaque] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [lastPaid, setLastPaid] = useState(0);
  const [lastWon, setLastWon] = useState(false);
  const [naturalPending, setNaturalPending] = useState(false);
  const [aiActive, setAiActive] = useState(false);
  const [aiAutoBet, setAiAutoBet] = useState(true);
  const [aiHands, setAiHands] = useState(0);
  const [aiActionText, setAiActionText] = useState('Initializing Autonomous Leisure™…');
  const [aiPendingBtn, setAiPendingBtn] = useState<
    'deal' | 'next' | 'ins-no' | BlackjackAction | null
  >(null);
  const [aiQuipIdx, setAiQuipIdx] = useState(() => Math.floor(Math.random() * 18));
  const [aiWinQuip, setAiWinQuip] = useState<string | null>(null);
  const roundNo = useRef(0);
  const deductedRef = useRef(0);
  const autoStandTimerRef = useRef<number | null>(null);
  const countRef = useRef({ counter: new HiLoCounter(), round: -1, fed: new Set<Card>() });
  const bankrollRef = useRef(bankroll);
  bankrollRef.current = bankroll;
  const aiActiveRef = useRef(aiActive);
  aiActiveRef.current = aiActive;
  const aiHandsRef = useRef(0);
  const aiWinQuipIdxRef = useRef(0);
  const lastOutcomeRef = useRef<BjWinOutcome>('loss');
  const lastRebateRef = useRef(false);
  const aiPaused = overlayPaused || showPlaque;

  useEffect(() => {
    preloadVideoPokerAudio();
    return () => {
      if (autoStandTimerRef.current !== null) {
        window.clearTimeout(autoStandTimerRef.current);
      }
    };
  }, []);

  const st = stRef.current;

  function rerender() {
    const st = stRef.current!;
    const k = countRef.current;
    if (k.round !== roundNo.current) {
      k.round = roundNo.current;
      k.fed = new Set();
    }
    const revealed: Card[] = [];
    if (st.dealerUp !== null) revealed.push(st.dealerUp);
    if (st.phase === 'settling' && st.dealerHole !== null) {
      revealed.push(st.dealerHole, ...st.dealerDrawn);
    }
    for (const h of st.playerHands) revealed.push(...h.cards);
    for (const c of revealed) {
      if (!k.fed.has(c)) {
        k.fed.add(c);
        k.counter.add(c);
      }
    }
    setTick((t) => t + 1);
  }

  function finalizeRound() {
    const st = stRef.current!;
    const net = roundNet(st);
    const paid = Math.max(0, Math.round((net + deductedRef.current) * 10) / 10);
    setLastPaid(paid);
    setLastWon(net > 0);
    adjust(net + deductedRef.current);
    const rec = recordPlay(net);
    if (rec.blockEnded && rec.refund > 0) {
      adjust(rec.refund);
      sfx.rebate();
      setFlash(`BENEVOLENT REBATE +${fmt(rec.refund)} CR!`);
      setTimeout(() => setFlash(null), 3500);
    }

    const results = st.playerHands.map((h) => h.result);
    const hasNaturalBJ = results.includes('blackjack');
    const hasTwentyOneWin = st.playerHands.some(
      (h) => h.result === 'win' && handValue(h).total === 21,
    );
    const totalWagered = deductedRef.current || bet;
    let outcome: BjWinOutcome;

    if (hasNaturalBJ) {
      outcome = 'natural_bj';
      sfx.blackjack();
      celebrate('big', 'NATURAL BLACKJACK · 3:1!', `+${fmt(net)} CR`);
    } else if (hasTwentyOneWin && net > 0) {
      if (net >= totalWagered * 2) {
        outcome = 'big_win';
        sfx.blackjackBigWin();
        celebrate('big', 'SUPER 21 · 2:1!', `+${fmt(net)} CR`);
      } else {
        outcome = 'twenty_one';
        sfx.blackjack21();
        celebrate('medium', '21! PAYS 2 TO 1!', `+${fmt(net)} CR`);
      }
    } else if (net >= totalWagered * 2 && net > 0) {
      outcome = 'big_win';
      sfx.blackjackBigWin();
      celebrate('big', 'BIG TABLE WIN!', `+${fmt(net)} CR`);
    } else if (net > 0) {
      outcome = 'win';
      sfx.blackjackWin();
      celebrate('small', 'WINNER!', `+${fmt(net)} CR`);
    } else if (net === 0) {
      outcome = 'push';
      sfx.push();
    } else if (results.every((r) => r === 'bust')) {
      outcome = 'loss';
      sfx.bust();
    } else {
      outcome = 'loss';
      sfx.lose();
    }

    lastOutcomeRef.current = outcome;
    lastRebateRef.current = Boolean(rec.blockEnded && rec.refund > 0);

    if (aiActiveRef.current) {
      aiHandsRef.current += 1;
      setAiHands(aiHandsRef.current);
      if (
        outcome === 'natural_bj' ||
        outcome === 'big_win' ||
        outcome === 'twenty_one' ||
        (outcome === 'win' && aiHandsRef.current % 2 === 0)
      ) {
        setAiWinQuip(getAiBigWinQuip(aiWinQuipIdxRef.current++, screenName));
      }
    }

    const detail = st.lastEvent?.type === 'settle' ? st.lastEvent.detail.join(' · ') : '';
    setMessage(
      `${detail} — ${net >= 0 ? '+' : ''}${fmt(net)} CR${rec.blockEnded ? ' (REBATE CLOSED)' : ''}`,
    );
    rerender();
  }

  function doDeal(overrideBet?: number) {
    const curBank = bankrollRef.current;
    const wager = overrideBet ?? bet;
    if (wager < 1 || wager > curBank || st.phase === 'player') return;
    if (overrideBet !== undefined && overrideBet !== bet) {
      setBet(wager);
    }
    sfx.chip();
    setLastPaid(0);
    setLastWon(false);
    setAiWinQuip(null);
    setNaturalPending(false);
    adjust(-wager);
    deductedRef.current = wager;
    roundNo.current += 1;
    dealRound(st, wager);
    sfx.deal();
    setInsurancePrompt(false);
    if (dealerShowsAce(st)) {
      setMessage('DEALER SHOWS AN ACE — INSURANCE PAYS 2:1');
      setInsurancePrompt(true);
    } else {
      afterDeal(false);
    }
    rerender();
  }

  function afterDeal(tookInsurance: boolean) {
    const st = stRef.current!;
    const curBank = bankrollRef.current;
    const insCost = Math.floor(deductedRef.current / 2);
    if (tookInsurance && insCost > 0 && insCost <= curBank) {
      adjust(-insCost);
      deductedRef.current += insCost;
      takeInsurance(st, insCost);
      sfx.chip();
    }
    const r = finishDeal(st);
    setInsurancePrompt(false);
    if (r.dealerBlackjack) {
      setMessage(
        r.playerBlackjack
          ? 'BOTH HAVE BLACKJACK — YOU WIN THE 21 PUSH AT 3:1!'
          : 'DEALER HAS BLACKJACK.',
      );
      finalizeRound();
      return;
    }
    if (r.playerBlackjack) {
      setMessage('NATURAL BLACKJACK! PAYING 3:1…');
      setNaturalPending(true);
      rerender();
      if (autoStandTimerRef.current !== null) window.clearTimeout(autoStandTimerRef.current);
      autoStandTimerRef.current = window.setTimeout(() => {
        autoStandTimerRef.current = null;
        setNaturalPending(false);
        if (stRef.current?.phase === 'player') {
          act(stRef.current, 'stand');
          finalizeRound();
        }
      }, settings.turbo ? 220 : 620);
      return;
    }
    setMessage('YOUR MOVE — HIT, STAND, DOUBLE, SPLIT OR SURRENDER');
    rerender();
  }

  function doAct(action: BlackjackAction) {
    const st = stRef.current!;
    if (st.phase !== 'player') return;
    const hand = st.playerHands[st.activeHand];
    if (action === 'double' || action === 'split') {
      if (hand.bet > bankrollRef.current) {
        setMessage(`Not enough credits to ${action}.`);
        return;
      }
      adjust(-hand.bet);
      deductedRef.current += hand.bet;
      sfx.chip();
    }
    sfx[action === 'surrender' ? 'flip' : 'deal']();
    act(st, action);
    if (stRef.current!.phase === 'settling') finalizeRound();
    else {
      setMessage('YOUR MOVE.');
      rerender();
    }
  }

  function nextHand() {
    const st = stRef.current!;
    st.phase = 'betting';
    st.playerHands = [];
    st.activeHand = 0;
    st.dealerUp = null;
    st.dealerHole = null;
    st.dealerDrawn = [];
    st.peeked = false;
    st.dealerBlackjack = false;
    st.lastEvent = null;
    setLastWon(false);
    setNaturalPending(false);
    const curBank = bankrollRef.current;
    setBet((cur) => (curBank >= 1 ? Math.max(1, Math.min(cur, Math.floor(curBank))) : cur));
    setMessage('SELECT CHIP DENOMINATION & PRESS DEAL');
    rerender();
  }

  function tryAct(action: BlackjackAction) {
    const st = stRef.current!;
    if (st.phase !== 'player') return;
    if (!legalActions(st).includes(action)) return;
    doAct(action);
  }

  function pickChip(v: number) {
    if (insurancePrompt || st.phase !== 'betting' || v > bankroll) return;
    if (aiActive) setAiAutoBet(false);
    sfx.chip();
    setBet(v);
  }

  function engageAiNow() {
    aiHandsRef.current = 0;
    setAiHands(0);
    setAiWinQuip(null);
    setAiPendingBtn(null);
    setAiActionText('Autonomous Leisure™ online — preparing deal…');
    setAiActive(true);
    sfx.aiEngage();
  }

  function stopAiManual() {
    setAiActive(false);
    setAiPendingBtn(null);
    setAiWinQuip(null);
    sfx.aiDisengage();
    setMessage(buildAiDisengageMessage(screenName, aiHandsRef.current));
  }

  function toggleAi() {
    if (aiActive) {
      stopAiManual();
      return;
    }
    if (milestoneReached) {
      showNotice(buildAlreadyAtMilestoneMessage(screenName, rewardsClaimed));
      onOpenPrize();
      return;
    }
    if (bankrollRef.current < 1) {
      showNotice(buildAiBrokeMessage(screenName));
      return;
    }
    if (!aiIntroSeen) {
      onRequestAiIntro('blackjack', engageAiNow);
      return;
    }
    engageAiNow();
  }

  // One-shot Floor launch into AI mode
  useEffect(() => {
    if (!autoStartAi) return;
    onAutoStartConsumed?.();
    if (milestoneReached) {
      showNotice(buildAlreadyAtMilestoneMessage(screenName, rewardsClaimed));
      onOpenPrize();
      return;
    }
    if (bankrollRef.current < 1) {
      showNotice(buildAiBrokeMessage(screenName));
      return;
    }
    engageAiNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStartAi]);

  // Immediately hand back control the moment the Awesome Prize milestone is reached.
  useEffect(() => {
    if (aiActive && milestoneReached) {
      setAiActive(false);
      setAiPendingBtn(null);
      setAiWinQuip(null);
      setMessage(
        `🤖 BCC AI™ REACHED ${fmt(goalCredits)} CR! HANDING CONTROLS BACK TO YOU FOR YOUR AWESOME PRIZE!`,
      );
      onAiMilestoneReached(aiHandsRef.current);
    }
  }, [aiActive, milestoneReached, goalCredits, onAiMilestoneReached]);

  // Rotate satirical AI lifestyle propaganda while active.
  useEffect(() => {
    if (!aiActive || aiPaused) return;
    const id = window.setInterval(() => {
      setAiQuipIdx((i) => i + 1);
    }, 7500);
    return () => window.clearInterval(id);
  }, [aiActive, aiPaused]);

  // Single-timer sequential AI Auto-Play engine for Benevolent Blackjack.
  useEffect(() => {
    if (!aiActive || aiPaused || milestoneReached) {
      setAiPendingBtn(null);
      return;
    }
    const cur = stRef.current;
    if (!cur) return;

    const timings = getBjAutoTimings(settings.turbo);
    let timerId: number | null = null;
    let cancelled = false;

    const after = (ms: number, fn: () => void) => {
      timerId = window.setTimeout(() => {
        timerId = null;
        if (!cancelled) fn();
      }, ms);
    };

    if (naturalPending) {
      setAiActionText('Natural Blackjack! Collecting 3:1…');
      return () => {
        cancelled = true;
      };
    }

    if (insurancePrompt) {
      setAiActionText('Dealer Ace · Declining Insurance (−EV)');
      after(Math.max(80, timings.insuranceDecision - timings.buttonFlashMs), () => {
        setAiPendingBtn('ins-no');
        after(timings.buttonFlashMs, () => {
          setAiPendingBtn(null);
          afterDeal(false);
        });
      });
    } else if (cur.phase === 'betting') {
      const targetBet = aiAutoBet
        ? chooseBlackjackAutoBet(bankroll)
        : clampBlackjackBet(bet, bankroll);
      if (targetBet < 1) {
        setAiActive(false);
        setAiPendingBtn(null);
        sfx.aiDisengage();
        const brokeMsg = buildAiBrokeMessage(screenName);
        setMessage(brokeMsg);
        showNotice(brokeMsg);
        return;
      }
      if (targetBet !== bet) {
        setBet(targetBet);
        return;
      }
      const waitMs =
        aiHandsRef.current === 0 ? timings.beforeInitialDeal : timings.bettingBreath;
      setAiActionText(`Dealing ${fmt(targetBet)} CR hand…`);
      after(Math.max(60, waitMs - timings.buttonFlashMs), () => {
        setAiPendingBtn('deal');
        after(timings.buttonFlashMs, () => {
          setAiPendingBtn(null);
          doDeal(targetBet);
        });
      });
    } else if (cur.phase === 'player') {
      const action = chooseBlackjackAutoAction(cur, bankroll);
      const moveDesc = describeBlackjackMove(cur, action);
      setAiActionText('Evaluating optimal play…');
      after(timings.beforeActionHighlight, () => {
        setAiActionText(moveDesc);
        setAiPendingBtn(action);
        after(timings.actionHighlightHold, () => {
          setAiPendingBtn(null);
          doAct(action);
        });
      });
    } else if (cur.phase === 'settling') {
      const delay = bjAfterSettleDelayMs(
        lastOutcomeRef.current,
        lastRebateRef.current,
        settings.turbo,
      );
      const isWin = lastOutcomeRef.current !== 'loss' && lastOutcomeRef.current !== 'push';
      setAiActionText(
        isWin ? 'Letting win resonate on your behalf…' : 'Clearing felt for next hand…',
      );
      after(Math.max(120, delay - timings.buttonFlashMs), () => {
        setAiPendingBtn('next');
        after(timings.buttonFlashMs, () => {
          setAiPendingBtn(null);
          sfx.click();
          nextHand();
        });
      });
    }

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    aiActive,
    aiPaused,
    milestoneReached,
    tick,
    insurancePrompt,
    naturalPending,
    bankroll,
    bet,
    aiAutoBet,
    settings.turbo,
  ]);

  const actions = st.phase === 'player' ? legalActions(st) : [];
  const advice =
    !aiActive && settings.advisor !== 'off' && st.phase === 'player'
      ? adviseBlackjack(st, settings.advisor)
      : null;
  const insAdvice =
    !aiActive && settings.advisor !== 'off' && insurancePrompt ? insuranceAdvice() : null;
  const advisorModeLabel =
    settings.advisor === 'benevolent' ? 'Benevolent Strategy' : 'Basic Strategy';
  const dealerVisibleCards: Card[] =
    st.phase === 'settling' && st.dealerUp !== null && st.dealerHole !== null
      ? [st.dealerUp, st.dealerHole, ...st.dealerDrawn]
      : st.dealerUp !== null
        ? [st.dealerUp]
        : [];
  const dealerTotal =
    st.phase !== 'betting' && st.dealerUp !== null
      ? handValue({ cards: dealerVisibleCards })
      : null;
  const shoeCards = st.shoe.length || 104;
  const shoePct = Math.round((shoeCards / 104) * 100);
  const discardPct = Math.max(4, Math.min(96, 100 - shoePct));
  const activeBetTotal =
    st.phase === 'betting'
      ? bet
      : st.playerHands.reduce((s, h) => s + h.bet, 0) || deductedRef.current || bet;
  const chipClass = CHIPS.includes(bet) ? `chip-v${bet}` : 'chip-v10';

  function primaryAction() {
    if (insurancePrompt) return;
    if (st.phase === 'betting') doDeal();
    else if (st.phase === 'settling') {
      sfx.click();
      nextHand();
    }
  }

  useHotkeys(
    showPlaque
      ? { escape: () => setShowPlaque(false) }
      : aiActive
        ? {
            a: stopAiManual,
            escape: stopAiManual,
          }
        : {
            a: toggleAi,
            space: primaryAction,
            enter: primaryAction,
            h: () => tryAct('hit'),
            s: () => tryAct('stand'),
            d: () => tryAct('double'),
            p: () => tryAct('split'),
            r: () => tryAct('surrender'),
            y: () => {
              if (insurancePrompt) afterDeal(true);
            },
            n: () => {
              if (insurancePrompt) afterDeal(false);
            },
            '1': () => pickChip(CHIPS[0]),
            '2': () => pickChip(CHIPS[1]),
            '3': () => pickChip(CHIPS[2]),
            '4': () => pickChip(CHIPS[3]),
            '5': () => pickChip(CHIPS[4]),
            escape: onExit,
          },
  );

  const deck = (
    <div className="bj-deck">
      {st.phase === 'betting' ? (
        <div className="bj-deck-betting">
          <div className="chip-rack" aria-label="Betting chips">
            <span className="tray-label">WAGER</span>
            <div className="chips">
              {CHIPS.map((v, i) => (
                <button
                  key={v}
                  type="button"
                  className={`chip chip-v${v}${bet === v ? ' chip-on' : ''}`}
                  disabled={v > bankroll}
                  onClick={() => pickChip(v)}
                >
                  {v}
                  <span className="keycap chip-key">{i + 1}</span>
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            className={`cab-btn cab-btn-hero cab-btn-deal${aiActive ? ' cab-btn-ai-locked' : ''}${
              aiPendingBtn === 'deal' ? ' cab-btn-ai-target' : ''
            }`}
            disabled={!aiActive && (bet < 1 || bet > bankroll)}
            aria-disabled={aiActive || undefined}
            onClick={() => {
              if (!aiActive) doDeal();
            }}
          >
            <span className="cab-btn-hero-main">DEAL</span>
            <span className="cab-btn-hero-sub">{fmt(bet)} CR</span>
            <span className="keycap cab-btn-key">SPACE</span>
          </button>
        </div>
      ) : (
        <div className="bj-deck-actions">
          {actions.map((a) => {
            const needsFunds =
              (a === 'double' || a === 'split') &&
              st.playerHands[st.activeHand] &&
              st.playerHands[st.activeHand].bet > bankroll;
            return (
              <button
                key={a}
                type="button"
                className={`cab-btn cab-btn-action ${ACTION_BTN_CLASS[a]}${
                  advice === a ? ' cab-btn-advised' : ''
                }${aiActive ? ' cab-btn-ai-locked' : ''}${
                  aiPendingBtn === a ? ' cab-btn-ai-target' : ''
                }`}
                title={advice === a ? `${advisorModeLabel} recommends ${ACTION_LABEL[a]}` : undefined}
                disabled={Boolean(needsFunds)}
                aria-disabled={aiActive || Boolean(needsFunds) || undefined}
                onClick={() => {
                  if (!aiActive) doAct(a);
                }}
              >
                <span className="cab-btn-label">
                  {ACTION_LABEL[a]}
                  {advice === a && <span className="advice-star">★</span>}
                </span>
                <span className="keycap cab-btn-key">{ACTION_KEY[a]}</span>
              </button>
            );
          })}
          {st.phase === 'settling' && (
            <button
              type="button"
              className={`cab-btn cab-btn-hero cab-btn-deal${aiActive ? ' cab-btn-ai-locked' : ''}${
                aiPendingBtn === 'next' ? ' cab-btn-ai-target' : ''
              }`}
              aria-disabled={aiActive || undefined}
              onClick={() => {
                if (!aiActive) {
                  sfx.click();
                  nextHand();
                }
              }}
            >
              <span className="cab-btn-hero-main">NEXT HAND</span>
              <span className="keycap cab-btn-key">SPACE</span>
            </button>
          )}
        </div>
      )}
    </div>
  );

  const aiPropaganda = aiWinQuip ?? getAiPropagandaLine(aiQuipIdx, screenName);

  return (
    <div className="table-page">
      <CasinoMachine
        variant="bj"
        title="BENEVOLENT BLACKJACK"
        subtitle="NATURAL 3:1 · ANY 21 PAYS 2:1 · PLAYER WINS 21 PUSHES · +15.3% EDGE"
        onExit={onExit}
        onOpenPlaque={() => setShowPlaque(true)}
        plaqueLabel="RULES"
        winActive={lastWon && st.phase === 'settling'}
        aiActive={aiActive}
        candleState={
          insurancePrompt
            ? 'alert'
            : lastWon && st.phase === 'settling'
              ? 'win'
              : aiActive
                ? 'ai'
                : 'idle'
        }
        screenName={screenName}
        machineSerial="BCC-BJ-301"
        headerStrip={
          aiActive ? (
            <AiControlBanner
              handsPlayed={aiHands}
              actionText={aiActionText}
              propagandaLine={aiPropaganda}
              isWinQuip={Boolean(aiWinQuip)}
              paused={aiPaused}
              autoBet={aiAutoBet}
              wagerLabel={`${fmt(bet)} CR`}
              bankroll={bankroll}
              goalCredits={goalCredits}
              rewardsClaimed={rewardsClaimed}
              onToggleAutoBet={() => {
                sfx.click();
                setAiAutoBet((v) => !v);
              }}
              onOpenBrochure={() => onRequestAiIntro('info')}
              onStop={stopAiManual}
            />
          ) : undefined
        }
        extraHeaderRight={
          <>
            {settings.countMirror && st.phase !== 'betting' && (
              <span className="count-mirror" title="Hi-Lo running / true count">
                RC {countRef.current.counter.running} · TC{' '}
                {formatTrue(countRef.current.counter.trueCount(st.shoe.length / 2))}
              </span>
            )}
            <button
              type="button"
              className={`cab-bezel-btn cab-bezel-ai${aiActive ? ' cab-bezel-ai-on' : ''}`}
              onClick={toggleAi}
              title={
                aiActive
                  ? 'Stop Benevolence AI™ Auto-Play (A)'
                  : 'Let Benevolence AI™ play Blackjack for you (A)'
              }
            >
              <span className="cab-bezel-ai-led" aria-hidden="true" />
              {aiActive ? '🤖 AI ON' : '🤖 AI AUTO'}
              <span className="keycap cab-bezel-key">A</span>
            </button>
          </>
        }
        meters={{
          win: lastPaid,
          winLabel: 'PAID',
          bet: activeBetTotal,
          betLabel: 'BET',
          credits: bankroll,
          creditsLabel: 'CREDITS',
          rightSlot: (
            <div className="shoe-led-widget" title={`2-deck shoe · reshuffles at ${st.config.reshuffleAt} cards`}>
              <div className="shoe-led-top">
                <span>SHOE</span>
                <b>{shoeCards}/104</b>
              </div>
              <div className="shoe-gauge">
                <div className="shoe-gauge-fill" style={{ width: `${shoePct}%` }} />
              </div>
            </div>
          ),
        }}
        deck={deck}
      >
        <div className="felt bj-machine-felt">
          {/* Hardware Table Props: Acrylic Discard Rack (left) & Dealing Shoe (right) */}
          <div className="felt-discard-tray" aria-hidden="true" title="Discard tray">
            <div className="felt-tray-label">DISCARD</div>
            <div className="felt-tray-acrylic">
              <div className="felt-tray-stack" style={{ height: `${discardPct}%` }} />
            </div>
          </div>

          <div className="felt-shoe-box" aria-hidden="true" title="2-Deck Dealing Shoe">
            <div className="felt-tray-label">2-DECK SHOE</div>
            <div className="felt-shoe-acrylic">
              <div className="felt-shoe-stack" style={{ width: `${shoePct}%` }} />
              <div className="felt-shoe-lip" />
            </div>
          </div>

          {/* Authentic Curved Casino Felt Gold-Leaf Inscription */}
          <div className="felt-arc">
            <div className="felt-rule">
              BLACKJACK PAYS 3 TO 1 · ANY 21 PAYS 2 TO 1 · PLAYER WINS 21 PUSHES
            </div>
            <div className="felt-rule-sub">
              DEALER MUST STAND ON ALL 17s · INSURANCE PAYS 2 TO 1 · DAS
            </div>
          </div>

          {/* Dealer Hand Zone */}
          <div className="dealer-area">
            <div className="seat-label">DEALER</div>
            <div className="cards-row">
              {dealerVisibleCards.map((c, i) => (
                <CardView key={`d-${roundNo.current}-${i}`} card={c} dealt />
              ))}
              {st.phase !== 'betting' && st.dealerHole !== null && st.phase !== 'settling' && (
                <CardView faceDown dealt />
              )}
              {st.phase === 'betting' && (
                <div className="dealer-idle-ghost" aria-hidden="true">
                  <CardView faceDown small />
                  <CardView faceDown small />
                </div>
              )}
            </div>
            {dealerTotal && (
              <div className="hand-total-pill">
                {dealerTotal.total}
                {dealerTotal.soft ? ' SOFT' : ''}
              </div>
            )}
          </div>

          {/* Player Seat / Active Split Hands */}
          <div className="players-area">
            {st.playerHands.length === 0 ? (
              <div className="bj-idle-seat">
                <div className="seat-label">{(screenName || 'PLAYER').toUpperCase()}</div>
                <div className="bet-circle">
                  <div className={`bet-circle-chip ${chipClass}`}>
                    <span className="bet-circle-amt">{fmt(bet)}</span>
                    <span className="bet-circle-unit">CR</span>
                  </div>
                </div>
              </div>
            ) : (
              st.playerHands.map((h, i) => {
                const hv = handValue(h);
                const active = st.phase === 'player' && i === st.activeHand;
                const isWin = h.result === 'win' || h.result === 'blackjack';
                const isTwentyOne = h.result === 'win' && hv.total === 21;
                const badgeText =
                  h.result === 'blackjack'
                    ? 'BLACKJACK · 3:1'
                    : isTwentyOne
                      ? '21 · 2:1'
                      : h.result;
                return (
                  <div
                    key={i}
                    className={`player-hand${active ? ' hand-active' : ''}${
                      isWin ? ' hand-winner' : ''
                    }`}
                  >
                    <div className="seat-label">
                      {(screenName || 'PLAYER').toUpperCase()}
                      {st.playerHands.length > 1 ? ` · HAND ${i + 1}` : ''}
                    </div>
                    <div className="cards-row">
                      {h.cards.map((c, j) => (
                        <CardView
                          key={`p-${roundNo.current}-${i}-${j}`}
                          card={c}
                          dealt
                          highlight={isWin}
                        />
                      ))}
                    </div>
                    <div className="hand-meta">
                      <span className="hand-total-pill">
                        {hv.total}
                        {hv.soft ? ' SOFT' : ''}
                      </span>
                      <span className="hand-bet">{fmt(h.bet)} CR</span>
                      {badgeText && (
                        <span
                          className={`hand-result res-${h.result}${
                            isTwentyOne ? ' res-twentyone' : ''
                          }`}
                        >
                          {badgeText}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className={`crt-status-bar${lastWon && st.phase === 'settling' ? ' crt-status-win' : ''}`}>
            {message}
          </div>

          {flash && <div className="rebate-flash">{flash}</div>}

          {insurancePrompt && (
            <div className="insurance-prompt">
              <div className="insurance-prompt-title">INSURANCE OFFERED (PAYS 2:1)</div>
              <div className="insurance-prompt-sub">
                Protect your hand for <b>{fmt(Math.floor(bet / 2))} CR</b>?
              </div>
              <div className="insurance-prompt-actions">
                <button
                  type="button"
                  className={`cab-btn cab-btn-action cab-btn-gold${
                    insAdvice === true ? ' cab-btn-advised' : ''
                  }${aiActive ? ' cab-btn-ai-locked' : ''}`}
                  title={insAdvice === true ? `${advisorModeLabel} recommends taking insurance` : undefined}
                  disabled={bankroll < Math.floor(bet / 2) || Math.floor(bet / 2) <= 0}
                  aria-disabled={aiActive || undefined}
                  onClick={() => {
                    if (!aiActive) afterDeal(true);
                  }}
                >
                  <span className="cab-btn-label">
                    YES
                    {insAdvice === true && <span className="advice-star">★</span>}
                  </span>
                  <span className="keycap cab-btn-key">Y</span>
                </button>
                <button
                  type="button"
                  className={`cab-btn cab-btn-action cab-btn-red${
                    insAdvice === false ? ' cab-btn-advised' : ''
                  }${aiActive ? ' cab-btn-ai-locked' : ''}${
                    aiPendingBtn === 'ins-no' ? ' cab-btn-ai-target' : ''
                  }`}
                  title={insAdvice === false ? `${advisorModeLabel} recommends declining insurance` : undefined}
                  aria-disabled={aiActive || undefined}
                  onClick={() => {
                    if (!aiActive) afterDeal(false);
                  }}
                >
                  <span className="cab-btn-label">
                    NO
                    {insAdvice === false && <span className="advice-star">★</span>}
                  </span>
                  <span className="keycap cab-btn-key">N</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </CasinoMachine>

      {showPlaque && (
        <PaytablePlaque
          title="BENEVOLENT BLACKJACK — RULES OF PLAY"
          rows={[
            { label: 'Natural Blackjack', value: 'pays 3 : 1', highlight: true },
            { label: 'Any other 21 (hit, double, split)', value: 'pays 2 : 1', highlight: true },
            { label: 'Push on 21 (including both BJ)', value: 'PLAYER WINS!', highlight: true },
            { label: 'Dealer', value: 'peeks · stands on all 17s' },
            { label: 'Insurance', value: 'pays 2 : 1' },
            { label: 'Double', value: 'any two cards · after split' },
            { label: 'Split', value: 'up to 4 hands' },
            { label: 'Split aces', value: 'one card each · resplit aces OK' },
            { label: 'Surrender', value: 'late · original hand only' },
            { label: 'Decks', value: '2 · reshuffle at 6 cards (~94% penetration)' },
          ]}
          notes={[
            'The house publishes its own odds: with basic strategy, these super-generous rules give YOU roughly a +15.3% player edge per hand!',
            'Natural Blackjack pays 3:1, any made 21 pays 2:1, and if you and the dealer tie on 21, YOU WIN! Play smart and watch your self-worth soar.',
          ]}
          onClose={() => setShowPlaque(false)}
        />
      )}
    </div>
  );
}
