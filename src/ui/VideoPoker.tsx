/**
 * Benevolent Jacks or Better — Vegas IGT-inspired Video Poker cabinet.
 * Boosted low/mid paytable (~127.7% theoretical return with simple strategy):
 *   JoB 1× · Two Pair 3× · Trips 4× · Straight 5× · Flush 9× · Full House 12×
 *   Quads 25× · Straight Flush 50× · Royal Flush 250× (800× at 5 coins)
 *
 * Includes glowing CRT paytable matrix, attract-mode Royal Flush, digital LED
 * credit meters, touchscreen + physical 5-button HOLD deck, and 1/2/5 CR denom.
 */
import { useEffect, useRef, useState } from 'react';
import { mulberry32 } from '../core/rng';
import { classify } from '../core/videopoker/classify';
import { HandRank, JOB_BENEVOLENT, payoutFor } from '../core/videopoker/types';
import {
  VideoPokerState,
  deal,
  drawAndSettle,
  makeState,
  toggleHold,
} from '../core/videopoker/engine';
import { adviseHolds, benevolentHolds, describeHoldIndices } from '../core/videopoker/strategy';
import {
  buildAiBrokeMessage,
  buildAiDisengageMessage,
  buildAlreadyAtMilestoneMessage,
  chooseVideoPokerAutoWager,
  clampVideoPokerWager,
  getAiBigWinQuip,
  getAiPropagandaLine,
  getVpAutoTimings,
  nextHoldToggleIndex,
  vpAfterSettleDelayMs,
} from './aiAutoPlay';
import { MachineProps } from './types';
import AiControlBanner from './AiControlBanner';
import CardView from './Card';
import CasinoMachine from './CasinoMachine';
import PaytablePlaque from './PaytablePlaque';
import useHotkeys from './useHotkeys';
import { duckMusic } from './music';
import { preloadVideoPokerAudio, sfx } from './sfx';
import { fmt } from './persist';

const TABLE = JOB_BENEVOLENT;
const DENOMS = [1, 2, 5] as const;

/** Attract-mode Royal Flush of Hearts (10♥ J♥ Q♥ K♥ A♥) before first deal. */
const ATTRACT_ROYAL = [34, 38, 42, 46, 50];

const PAY_ROWS: Array<{ rank: Exclude<HandRank, 'highCard'>; label: string; boosted?: boolean }> = [
  { rank: 'royalFlush', label: 'ROYAL FLUSH' },
  { rank: 'straightFlush', label: 'STRAIGHT FLUSH' },
  { rank: 'fourKind', label: 'FOUR OF A KIND' },
  { rank: 'fullHouse', label: 'FULL HOUSE', boosted: true },
  { rank: 'flush', label: 'FLUSH', boosted: true },
  { rank: 'straight', label: 'STRAIGHT', boosted: true },
  { rank: 'threeKind', label: 'THREE OF A KIND', boosted: true },
  { rank: 'twoPair', label: 'TWO PAIR', boosted: true },
  { rank: 'pairJacksOrBetter', label: 'JACKS OR BETTER' },
];

const HAND_TITLE: Record<HandRank, string> = {
  highCard: 'No Win',
  pairJacksOrBetter: 'JACKS OR BETTER!',
  twoPair: 'TWO PAIR! (3×)',
  threeKind: 'THREE OF A KIND! (4×)',
  straight: 'STRAIGHT! (5×)',
  flush: 'FLUSH! (9×)',
  fullHouse: 'FULL HOUSE! (12×)',
  fourKind: 'FOUR OF A KIND! (25×)',
  straightFlush: 'STRAIGHT FLUSH! (50×)',
  royalFlush: 'ROYAL FLUSH!!',
};

type AiVpBtn = 'deal' | 'draw' | 'hold-0' | 'hold-1' | 'hold-2' | 'hold-3' | 'hold-4';

export default function VideoPoker({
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
  const stRef = useRef<VideoPokerState | null>(null);
  if (!stRef.current) stRef.current = makeState(TABLE);
  const [tick, setTick] = useState(0);
  const [coins, setCoins] = useState(5);
  const [denom, setDenom] = useState<number>(1);
  const [activeDenom, setActiveDenom] = useState<number>(1);
  const [message, setMessage] = useState(
    'SUPER-BOOSTED PAYS · 2P 3× · TRIPS 4× · ST 5× · FL 9× · FH 12×',
  );
  const [showPlaque, setShowPlaque] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [aiActive, setAiActive] = useState(false);
  const [aiAutoBet, setAiAutoBet] = useState(true);
  const [aiHands, setAiHands] = useState(0);
  const [aiActionText, setAiActionText] = useState('Initializing Autonomous Leisure™…');
  const [aiPendingBtn, setAiPendingBtn] = useState<AiVpBtn | null>(null);
  const [aiQuipIdx, setAiQuipIdx] = useState(() => Math.floor(Math.random() * 18));
  const [aiWinQuip, setAiWinQuip] = useState<string | null>(null);
  const handNoRef = useRef(0);
  const activeDenomRef = useRef(1);
  const bankrollRef = useRef(bankroll);
  bankrollRef.current = bankroll;
  const aiActiveRef = useRef(aiActive);
  aiActiveRef.current = aiActive;
  const aiHandsRef = useRef(0);
  const aiWinQuipIdxRef = useRef(0);
  const vpScannedHandRef = useRef(-1);
  const lastRebateRef = useRef(false);
  const aiPaused = overlayPaused || showPlaque;

  const st = stRef.current;
  const rerender = () => setTick((t) => t + 1);

  useEffect(() => {
    preloadVideoPokerAudio();
  }, []);
  const effectiveCoins = Math.min(coins, Math.max(1, Math.floor(bankroll / denom)));
  const currentBet = coins * denom;

  function doDeal(overrideDenom?: number, overrideCoins?: number) {
    const curBank = bankrollRef.current;
    const d = overrideDenom ?? denom;
    const c = overrideCoins ?? coins;
    const wager = c * d;
    if (c < 1 || c > TABLE.maxCoins || wager > curBank) return;
    if (overrideDenom !== undefined && overrideDenom !== denom) setDenom(d);
    if (overrideCoins !== undefined && overrideCoins !== coins) setCoins(c);
    handNoRef.current += 1;
    vpScannedHandRef.current = -1;
    activeDenomRef.current = d;
    setActiveDenom(d);
    setAiWinQuip(null);
    sfx.chip();
    adjust(-wager);
    deal(st, c, mulberry32((Math.random() * 0xffffffff) >>> 0));
    sfx.deal();
    const dealtCls = classify(st.initial);
    const autoHeld = st.held.some(Boolean);
    if (autoHeld) sfx.hold();
    const dealtLabel = PAY_ROWS.find((r) => r.rank === dealtCls.hand)?.label;
    setMessage(
      autoHeld && dealtLabel
        ? `DEALT ${dealtLabel} — AUTO-HELD · PRESS DRAW OR ADJUST HOLDS`
        : 'SELECT CARDS TO HOLD, THEN PRESS DRAW',
    );
    rerender();
  }

  function doToggle(i: number) {
    if (st.phase !== 'draw') return;
    const willHold = !st.held[i];
    toggleHold(st, i);
    if (willHold) sfx.hold();
    else sfx.unhold();
    rerender();
  }

  function doDraw() {
    const st = stRef.current!;
    if (st.phase !== 'draw') return;
    sfx.deal();
    const result = drawAndSettle(st, () => Math.random());
    const d = activeDenomRef.current;
    const payoutCredits = result.payout * d;
    const netCredits = result.net * d;

    adjust(payoutCredits);
    const rec = recordPlay(netCredits);
    lastRebateRef.current = Boolean(rec.blockEnded && rec.refund > 0);
    if (rec.blockEnded && rec.refund > 0) {
      adjust(rec.refund);
      sfx.rebate();
      setFlash(`BENEVOLENT REBATE +${fmt(rec.refund)} CR!`);
      setTimeout(() => setFlash(null), 3500);
    }

    if (result.hand !== 'highCard') {
      const winMeta = sfx.videoPokerWin(result.hand);
      if (winMeta && winMeta.duckMs > 0) {
        duckMusic(winMeta.duckMs);
      }
      if (result.hand === 'royalFlush') {
        celebrate('mega', 'ROYAL FLUSH!!', `+${fmt(payoutCredits)} CR`);
      } else if (
        result.hand === 'straightFlush' ||
        result.hand === 'fourKind' ||
        result.hand === 'fullHouse'
      ) {
        celebrate('big', HAND_TITLE[result.hand], `+${fmt(payoutCredits)} CR`);
      } else if (
        result.hand === 'flush' ||
        result.hand === 'straight' ||
        result.hand === 'threeKind'
      ) {
        celebrate('medium', HAND_TITLE[result.hand], `+${fmt(payoutCredits)} CR`);
      } else {
        celebrate('small', HAND_TITLE[result.hand], `+${fmt(payoutCredits)} CR`);
      }
    } else {
      sfx.lose();
    }

    if (aiActiveRef.current) {
      aiHandsRef.current += 1;
      setAiHands(aiHandsRef.current);
      if (
        result.hand !== 'highCard' &&
        (result.hand !== 'pairJacksOrBetter' || aiHandsRef.current % 2 === 0)
      ) {
        setAiWinQuip(getAiBigWinQuip(aiWinQuipIdxRef.current++, screenName));
      }
    }

    setMessage(
      payoutCredits > 0
        ? `${HAND_TITLE[result.hand]} — PAID ${fmt(payoutCredits)} CR (${netCredits >= 0 ? '+' : ''}${fmt(netCredits)} NET)${rec.blockEnded ? ' · REBATE CLOSED' : ''}`
        : `GAME OVER — NO PAYING HAND (−${fmt(result.coins * d)} CR)${rec.blockEnded ? ' · REBATE CLOSED' : ''}`,
    );
    // Keep next deal immediately playable if bankroll dipped below current coins × denom
    const nextBankroll = Math.max(
      0,
      bankrollRef.current + payoutCredits + (rec.blockEnded ? rec.refund : 0),
    );
    if (nextBankroll >= 1 && coins * denom > nextBankroll) {
      const nextDenom = denom > nextBankroll ? 1 : denom;
      setDenom(nextDenom);
      setCoins(Math.max(1, Math.min(TABLE.maxCoins, Math.floor(nextBankroll / nextDenom))));
    }
    rerender();
  }

  const suggested =
    !aiActive && settings.advisor !== 'off' && st.phase === 'draw'
      ? adviseHolds(st.initial, settings.advisor, TABLE, st.coins)
      : [];
  const advisorPrefix =
    settings.advisor === 'benevolent' ? 'Benevolent advisor' : 'Basic advisor';
  const crtMessage =
    !aiActive && settings.advisor !== 'off' && st.phase === 'draw'
      ? `${advisorPrefix}: ${describeHoldIndices(st.initial, suggested)}`
      : message;
  const displayCoins = st.phase === 'draw' ? st.coins : coins;
  const displayDenom = st.phase === 'draw' ? activeDenom : denom;
  const winningRank =
    st.phase === 'settled' && st.result && st.result.hand !== 'highCard' ? st.result.hand : null;
  const winningParts =
    st.phase === 'settled' && st.finalClass && st.finalClass.hand !== 'highCard'
      ? st.finalClass.parts
      : [];
  const lastPaid =
    st.phase === 'settled' && st.result && st.result.payout > 0 ? st.result.payout * activeDenom : 0;
  const isWin = lastPaid > 0;

  function primaryAction() {
    if (st.phase === 'draw') doDraw();
    else doDeal();
  }

  function numberKey(n: number) {
    if (st.phase === 'draw') doToggle(n - 1);
    else if (n * denom <= bankroll) {
      sfx.click();
      setCoins(n);
    }
  }

  function selectDenom(d: number) {
    if (st.phase === 'draw' || d > bankroll) return;
    if (aiActive) setAiAutoBet(false);
    sfx.chip();
    setDenom(d);
    if (coins * d > bankroll && bankroll >= d) {
      setCoins(Math.max(1, Math.min(TABLE.maxCoins, Math.floor(bankroll / d))));
    }
  }

  function cycleDenom() {
    if (st.phase === 'draw') return;
    const avail = DENOMS.filter((d) => d <= bankroll);
    if (avail.length <= 1) return;
    const idx = avail.indexOf(denom as (typeof DENOMS)[number]);
    const next = avail[(idx + 1) % avail.length];
    selectDenom(next);
  }

  function engageAiNow() {
    aiHandsRef.current = 0;
    vpScannedHandRef.current = -1;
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
    vpScannedHandRef.current = -1;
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
      onRequestAiIntro('videopoker', engageAiNow);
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
      vpScannedHandRef.current = -1;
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

  // Single-timer sequential AI Auto-Play engine for Benevolent Jacks or Better.
  useEffect(() => {
    if (!aiActive || aiPaused || milestoneReached) {
      setAiPendingBtn(null);
      return;
    }
    const cur = stRef.current;
    if (!cur) return;

    const timings = getVpAutoTimings(settings.turbo);
    let timerId: number | null = null;
    let cancelled = false;

    const after = (ms: number, fn: () => void) => {
      timerId = window.setTimeout(() => {
        timerId = null;
        if (!cancelled) fn();
      }, ms);
    };

    if (cur.phase === 'betting') {
      const target = aiAutoBet
        ? chooseVideoPokerAutoWager(bankroll)
        : clampVideoPokerWager(denom, coins, bankroll);
      if (!target) {
        setAiActive(false);
        setAiPendingBtn(null);
        sfx.aiDisengage();
        const brokeMsg = buildAiBrokeMessage(screenName);
        setMessage(brokeMsg);
        showNotice(brokeMsg);
        return;
      }
      if (target.denom !== denom || target.coins !== coins) {
        setDenom(target.denom);
        setCoins(target.coins);
        return;
      }
      setAiActionText(
        `Dealing ${target.coins} × ${target.denom} CR (${fmt(target.coins * target.denom)} CR)…`,
      );
      after(Math.max(60, timings.beforeInitialDeal - timings.buttonFlashMs), () => {
        setAiPendingBtn('deal');
        after(timings.buttonFlashMs, () => {
          setAiPendingBtn(null);
          doDeal(target.denom, target.coins);
        });
      });
    } else if (cur.phase === 'draw') {
      const targetHolds = benevolentHolds(cur.initial, TABLE, cur.coins);
      const holdDesc = describeHoldIndices(cur.initial, targetHolds);
      const nextIdx = nextHoldToggleIndex(cur.held, targetHolds);

      if (vpScannedHandRef.current !== handNoRef.current) {
        setAiActionText('Scanning 5-card matrix…');
        after(timings.afterDealScan, () => {
          vpScannedHandRef.current = handNoRef.current;
          setAiActionText(`Optimal hold: ${holdDesc}`);
          if (nextIdx !== null) {
            setAiPendingBtn(`hold-${nextIdx}` as AiVpBtn);
            after(timings.betweenHoldToggles, () => {
              setAiPendingBtn(null);
              doToggle(nextIdx);
            });
          } else {
            after(Math.max(60, timings.noToggleBeforeDraw - timings.buttonFlashMs), () => {
              setAiPendingBtn('draw');
              after(timings.buttonFlashMs, () => {
                setAiPendingBtn(null);
                doDraw();
              });
            });
          }
        });
      } else if (nextIdx !== null) {
        setAiActionText(`Optimal hold: ${holdDesc}`);
        setAiPendingBtn(`hold-${nextIdx}` as AiVpBtn);
        after(timings.betweenHoldToggles, () => {
          setAiPendingBtn(null);
          doToggle(nextIdx);
        });
      } else {
        setAiActionText(`${holdDesc} → DRAW`);
        after(Math.max(60, timings.afterHoldsBeforeDraw - timings.buttonFlashMs), () => {
          setAiPendingBtn('draw');
          after(timings.buttonFlashMs, () => {
            setAiPendingBtn(null);
            doDraw();
          });
        });
      }
    } else if (cur.phase === 'settled') {
      const target = aiAutoBet
        ? chooseVideoPokerAutoWager(bankroll)
        : clampVideoPokerWager(denom, coins, bankroll);
      if (!target) {
        setAiActive(false);
        setAiPendingBtn(null);
        sfx.aiDisengage();
        const brokeMsg = buildAiBrokeMessage(screenName);
        setMessage(brokeMsg);
        showNotice(brokeMsg);
        return;
      }
      const settledHand = cur.result?.hand ?? 'highCard';
      const delay = vpAfterSettleDelayMs(settledHand, lastRebateRef.current, settings.turbo);
      setAiActionText(
        settledHand !== 'highCard'
          ? 'Letting win resonate on your behalf…'
          : 'Preparing next optimal deal…',
      );
      after(Math.max(120, delay - timings.buttonFlashMs), () => {
        setAiPendingBtn('deal');
        after(timings.buttonFlashMs, () => {
          setAiPendingBtn(null);
          const fresh = aiAutoBet
            ? chooseVideoPokerAutoWager(bankrollRef.current)
            : clampVideoPokerWager(denom, coins, bankrollRef.current);
          if (fresh) doDeal(fresh.denom, fresh.coins);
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
    bankroll,
    denom,
    coins,
    aiAutoBet,
    settings.turbo,
  ]);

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
            m: () => {
              if (st.phase !== 'draw' && TABLE.maxCoins * denom <= bankroll) {
                sfx.chip();
                setCoins(TABLE.maxCoins);
              }
            },
            '1': () => numberKey(1),
            '2': () => numberKey(2),
            '3': () => numberKey(3),
            '4': () => numberKey(4),
            '5': () => numberKey(5),
            escape: onExit,
          },
  );

  const deck = (
    <div className="vp-deck">
      {/* Row 1: 5 Physical Illuminated Vegas HOLD Buttons aligned beneath cards */}
      <div className="vp-hold-deck" role="group" aria-label="Card hold buttons">
        {[0, 1, 2, 3, 4].map((i) => {
          const isHeld = st.phase === 'draw' && st.held[i];
          const isSuggested = suggested.includes(i) && st.phase === 'draw';
          const isAiTarget = aiPendingBtn === `hold-${i}`;
          return (
            <button
              key={i}
              type="button"
              className={`cab-btn cab-btn-hold${isHeld ? ' cab-btn-hold-on' : ''}${
                st.phase === 'draw' ? ' cab-btn-hold-ready' : ''
              }${isSuggested ? ' cab-btn-advised' : ''}${
                aiActive && st.phase === 'draw' ? ' cab-btn-ai-locked' : ''
              }${isAiTarget ? ' cab-btn-ai-target' : ''}`}
              disabled={st.phase !== 'draw'}
              aria-disabled={aiActive || st.phase !== 'draw' || undefined}
              onClick={() => {
                if (!aiActive) doToggle(i);
              }}
            >
              <span className="cab-btn-label">{isHeld ? 'HELD' : 'HOLD'}</span>
              <span className="keycap cab-btn-key">{i + 1}</span>
            </button>
          );
        })}
      </div>

      {/* Row 2: Denom + Coins + Bet Max + Giant Glowing DEAL / DRAW */}
      <div className="vp-deck-main">
        <div className="vp-bet-group">
          <div className="denom-tray" aria-label="Coin denomination">
            <span className="tray-label">DENOM</span>
            {DENOMS.map((d) => (
              <button
                key={d}
                type="button"
                className={`cab-btn cab-btn-sm cab-btn-denom${denom === d ? ' cab-btn-denom-on' : ''}`}
                disabled={st.phase === 'draw' || d > bankroll}
                onClick={() => selectDenom(d)}
              >
                {d} CR
              </button>
            ))}
          </div>

          <div className="coin-tray" aria-label="Coins per hand">
            <span className="tray-label">BET</span>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                className={`cab-btn cab-btn-coin${coins === n ? ' cab-btn-coin-on' : ''}`}
                disabled={st.phase === 'draw' || n * denom > bankroll}
                onClick={() => {
                  if (aiActive) setAiAutoBet(false);
                  sfx.click();
                  setCoins(n);
                }}
              >
                {n}
              </button>
            ))}
            <button
              type="button"
              className="cab-btn cab-btn-sm cab-btn-gold"
              disabled={st.phase === 'draw' || TABLE.maxCoins * denom > bankroll}
              onClick={() => {
                if (aiActive) setAiAutoBet(false);
                sfx.chip();
                setCoins(TABLE.maxCoins);
              }}
            >
              BET MAX <span className="keycap cab-btn-key">M</span>
            </button>
          </div>
        </div>

        {st.phase === 'draw' ? (
          <button
            type="button"
            className={`cab-btn cab-btn-hero cab-btn-deal vp-action-btn${
              aiActive ? ' cab-btn-ai-locked' : ''
            }${aiPendingBtn === 'draw' ? ' cab-btn-ai-target' : ''}`}
            aria-disabled={aiActive || undefined}
            onClick={() => {
              if (!aiActive) doDraw();
            }}
          >
            <span className="cab-btn-hero-main">DRAW</span>
            <span className="keycap cab-btn-key">SPACE</span>
          </button>
        ) : (
          <button
            type="button"
            className={`cab-btn cab-btn-hero cab-btn-deal vp-action-btn${
              aiActive ? ' cab-btn-ai-locked' : ''
            }${aiPendingBtn === 'deal' ? ' cab-btn-ai-target' : ''}`}
            disabled={!aiActive && (currentBet > bankroll || effectiveCoins < 1)}
            aria-disabled={aiActive || undefined}
            onClick={() => {
              if (!aiActive) doDeal();
            }}
          >
            <span className="cab-btn-hero-main">DEAL</span>
            <span className="cab-btn-hero-sub">{fmt(currentBet)} CR</span>
            <span className="keycap cab-btn-key">SPACE</span>
          </button>
        )}
      </div>
    </div>
  );

  const aiPropaganda = aiWinQuip ?? getAiPropagandaLine(aiQuipIdx, screenName);

  return (
    <div className="table-page">
      <CasinoMachine
        variant="vp"
        title="BENEVOLENT JACKS OR BETTER"
        subtitle="SUPER-BOOSTED 12/9/5/4/3 PAYS · 800× ROYAL MAX · 127.7% +EV"
        onExit={onExit}
        onOpenPlaque={() => setShowPlaque(true)}
        plaqueLabel="SEE PAYS"
        winActive={isWin}
        aiActive={aiActive}
        screenName={screenName}
        machineSerial="BCC-GK-800"
        headerStrip={
          aiActive ? (
            <AiControlBanner
              handsPlayed={aiHands}
              actionText={aiActionText}
              propagandaLine={aiPropaganda}
              isWinQuip={Boolean(aiWinQuip)}
              paused={aiPaused}
              autoBet={aiAutoBet}
              wagerLabel={`${displayCoins}×${displayDenom} (${fmt(displayCoins * displayDenom)} CR)`}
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
          <button
            type="button"
            className={`cab-bezel-btn cab-bezel-ai${aiActive ? ' cab-bezel-ai-on' : ''}`}
            onClick={toggleAi}
            title={
              aiActive
                ? 'Stop Benevolence AI™ Auto-Play (A)'
                : 'Let Benevolence AI™ play Video Poker for you (A)'
            }
          >
            <span className="cab-bezel-ai-led" aria-hidden="true" />
            {aiActive ? '🤖 AI ON' : '🤖 AI AUTO'}
            <span className="keycap cab-bezel-key">A</span>
          </button>
        }
        meters={{
          win: lastPaid,
          winLabel: 'PAID',
          bet: displayCoins * displayDenom,
          betLabel: 'BET',
          credits: bankroll,
          creditsLabel: 'CREDITS',
          rightSlot: (
            <button
              type="button"
              className="vp-denom-sticker"
              disabled={st.phase === 'draw'}
              onClick={cycleDenom}
              title="Click to cycle denomination (1 / 2 / 5 CR)"
            >
              <span className="vp-denom-sticker-num">{displayDenom}</span>
              <span className="vp-denom-sticker-unit">CR</span>
            </button>
          ),
        }}
        deck={deck}
      >
        {/* Authentic Illuminated Vegas CRT Paytable Matrix */}
        <div className="vp-matrix-wrap">
          <table className="vp-matrix">
            <thead>
              <tr>
                <th className="vp-m-hand">
                  PAYS <span className="vp-coin-word">({displayDenom} CR/COIN)</span>
                </th>
                {[1, 2, 3, 4, 5].map((c) => (
                  <th key={c} className={displayCoins === c ? 'vp-m-col-on' : undefined}>
                    {c}
                    <span className="vp-coin-word"> {c === 1 ? 'COIN' : 'COINS'}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PAY_ROWS.map((row) => {
                const isWinRow = winningRank === row.rank;
                return (
                  <tr
                    key={row.rank}
                    className={`${row.boosted ? 'vp-m-boosted' : ''}${
                      isWinRow ? ' vp-m-winrow' : ''
                    }`}
                  >
                    <td className="vp-m-hand">{row.label}</td>
                    {[1, 2, 3, 4, 5].map((c) => (
                      <td
                        key={c}
                        className={`${displayCoins === c ? 'vp-m-col-on' : ''}${
                          row.rank === 'royalFlush' && c === 5 ? ' vp-m-royal-max' : ''
                        }`}
                      >
                        {fmt(payoutFor(TABLE, row.rank, c) * displayDenom)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* CRT Card Display Area (Active Hand or Vegas Attract-Mode Royal Flush) */}
        <div className="vp-cards">
          {st.initial.length === 5 ? (
            st.hand.map((c, i) => {
              const isDrawn = st.drawn.includes(c) && st.phase === 'settled';
              const isWinCard = winningParts.includes(i);
              return (
                <button
                  key={`${handNoRef.current}-${i}`}
                  type="button"
                  className={`vp-slot${st.held[i] ? ' vp-held' : ''}${
                    suggested.includes(i) && st.phase === 'draw' ? ' vp-suggested' : ''
                  }${isDrawn ? ' vp-new' : ''}${
                    aiPendingBtn === `hold-${i}` ? ' vp-slot-ai-target' : ''
                  }`}
                  onClick={() => {
                    if (!aiActive) doToggle(i);
                  }}
                  disabled={st.phase !== 'draw'}
                  aria-disabled={aiActive || st.phase !== 'draw' || undefined}
                >
                  <span className={`vp-hold-pill${st.held[i] ? ' vp-hold-pill-on' : ''}`}>
                    {st.held[i] ? 'HELD' : st.phase === 'draw' ? 'HOLD' : ''}
                  </span>
                  <CardView
                    card={c}
                    dealt={st.phase !== 'betting'}
                    highlight={isWinCard}
                  />
                </button>
              );
            })
          ) : (
            <div className="vp-attract">
              <div className="vp-attract-banner">★ ROYAL FLUSH PAYS 800× AT MAX BET ★</div>
              <div className="vp-attract-cards" aria-hidden="true">
                {ATTRACT_ROYAL.map((card, i) => (
                  <div key={card} className="vp-attract-slot" style={{ animationDelay: `${i * 0.08}s` }}>
                    <CardView card={card} highlight />
                  </div>
                ))}
              </div>
              <div className="vp-attract-prompt">PRESS DEAL OR SPACE TO PLAY</div>
            </div>
          )}
        </div>

        {/* Classic CRT Status Readout Strip */}
        <div className={`crt-status-bar${isWin ? ' crt-status-win' : ''}`}>{crtMessage}</div>
        {flash && <div className="rebate-flash">{flash}</div>}
      </CasinoMachine>

      {showPlaque && (
        <PaytablePlaque
          title="BENEVOLENT JACKS OR BETTER — PAY TABLE (PER COIN)"
          rows={[
            {
              label: 'Royal flush',
              value: `${TABLE.royalShort}× (5 coins: ${TABLE.royalMax}×)`,
              highlight: true,
            },
            { label: 'Straight flush', value: `${TABLE.pays.straightFlush}×` },
            { label: 'Four of a kind', value: `${TABLE.pays.fourKind}×` },
            { label: 'Full house', value: `${TABLE.pays.fullHouse}×`, highlight: true },
            { label: 'Flush', value: `${TABLE.pays.flush}×`, highlight: true },
            { label: 'Straight', value: `${TABLE.pays.straight}×`, highlight: true },
            { label: 'Three of a kind', value: `${TABLE.pays.threeKind}×`, highlight: true },
            { label: 'Two pair', value: `${TABLE.pays.twoPair}×`, highlight: true },
            { label: 'Jacks or better', value: `${TABLE.pays.pairJacksOrBetter}×` },
          ]}
          notes={[
            'Highlighted rows are super-boosted over standard 9/6 Video Poker: Two Pair 3×, Three of a Kind 4×, Straight 5×, Flush 9×, and Full House 12×!',
            'With Wizard simple strategy the theoretical return is ≈127.7% — smooth frequent wins with true positive expected return. Choose 1, 2, or 5 CR per coin as your bankroll grows!',
          ]}
          onClose={() => setShowPlaque(false)}
        />
      )}
    </div>
  );
}
