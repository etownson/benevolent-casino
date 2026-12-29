/**
 * Benevolent Blackjack — 2-deck shoe, Natural BJ pays 3:1, any 21 pays 2:1,
 * player wins pushes on 21, S17, DAS, late surrender, insurance, deep penetration.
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
import { basicStrategy } from '../core/blackjack/strategy';
import { MachineProps } from './types';
import CardView from './Card';
import PaytablePlaque from './PaytablePlaque';
import useHotkeys from './useHotkeys';
import { sfx } from './sfx';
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

/** Avoid "-0.0" on the count mirror. */
function formatTrue(tc: number): string {
  return Math.abs(tc) < 0.05 ? '0.0' : tc.toFixed(1);
}

export default function BlackjackTable({
  bankroll,
  screenName,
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
  const [, setTick] = useState(0);
  const [bet, setBet] = useState(() => Math.min(10, Math.max(1, Math.floor(bankroll))));
  const [insurancePrompt, setInsurancePrompt] = useState(false);
  const [message, setMessage] = useState(
    'Natural Blackjack pays 3:1 · Any 21 pays 2:1 · Player wins 21 pushes!',
  );
  const [showPlaque, setShowPlaque] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const roundNo = useRef(0);
  const deductedRef = useRef(0);
  const autoStandTimerRef = useRef<number | null>(null);
  const countRef = useRef({ counter: new HiLoCounter(), round: -1, fed: new Set<Card>() });

  useEffect(() => {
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

    if (hasNaturalBJ) {
      sfx.blackjack();
      celebrate('big', 'NATURAL BLACKJACK · 3:1!', `+${fmt(net)} CR`);
    } else if (hasTwentyOneWin && net > 0) {
      if (net >= totalWagered * 2) {
        sfx.bigWin();
        celebrate('big', 'SUPER 21 · 2:1!', `+${fmt(net)} CR`);
      } else {
        sfx.mediumWin();
        celebrate('medium', '21! PAYS 2 TO 1!', `+${fmt(net)} CR`);
      }
    } else if (net >= totalWagered * 2 && net > 0) {
      sfx.bigWin();
      celebrate('big', 'BIG TABLE WIN!', `+${fmt(net)} CR`);
    } else if (net > 0) {
      sfx.win();
      celebrate('small', 'WINNER!', `+${fmt(net)} CR`);
    } else if (net === 0) {
      sfx.push();
    } else if (results.every((r) => r === 'bust')) {
      sfx.bust();
    } else {
      sfx.lose();
    }

    const detail = st.lastEvent?.type === 'settle' ? st.lastEvent.detail.join(' · ') : '';
    setMessage(
      `${detail} — ${net >= 0 ? '+' : ''}${fmt(net)} credits${rec.blockEnded ? ' (rebate block closed)' : ''}`,
    );
    rerender();
  }

  function doDeal() {
    if (bet < 1 || bet > bankroll || st.phase === 'player') return;
    sfx.chip();
    adjust(-bet);
    deductedRef.current = bet;
    roundNo.current += 1;
    dealRound(st, bet);
    sfx.deal();
    setInsurancePrompt(false);
    if (dealerShowsAce(st)) {
      setMessage('Dealer shows an Ace — insurance?');
      setInsurancePrompt(true);
    } else {
      afterDeal(false);
    }
    rerender();
  }

  function afterDeal(tookInsurance: boolean) {
    const st = stRef.current!;
    const insCost = Math.floor(bet / 2);
    if (tookInsurance && insCost > 0 && insCost <= bankroll) {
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
          ? 'Both have Blackjack — YOU WIN THE 21 PUSH AT 3:1!'
          : 'Dealer has blackjack.',
      );
      finalizeRound();
      return;
    }
    if (r.playerBlackjack) {
      setMessage('NATURAL BLACKJACK! Paying 3:1…');
      rerender();
      if (autoStandTimerRef.current !== null) window.clearTimeout(autoStandTimerRef.current);
      autoStandTimerRef.current = window.setTimeout(() => {
        autoStandTimerRef.current = null;
        if (stRef.current?.phase === 'player') {
          act(stRef.current, 'stand');
          finalizeRound();
        }
      }, settings.turbo ? 220 : 620);
      return;
    }
    setMessage('Your move.');
    rerender();
  }

  function doAct(action: BlackjackAction) {
    const st = stRef.current!;
    if (st.phase !== 'player') return;
    const hand = st.playerHands[st.activeHand];
    if (action === 'double' || action === 'split') {
      if (hand.bet > bankroll) {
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
      setMessage('Your move.');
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
    setBet((cur) => (bankroll >= 1 ? Math.max(1, Math.min(cur, Math.floor(bankroll))) : cur));
    setMessage('Place your bet — hit 21 for 2:1 or Natural Blackjack for 3:1!');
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
    sfx.chip();
    setBet(v);
  }

  const actions = st.phase === 'player' ? legalActions(st) : [];
  const advice = settings.advisor && st.phase === 'player' ? basicStrategy(st) : null;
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
  const shoePct = Math.round((st.shoe.length / 104) * 100);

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
      : {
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

  return (
    <div className="table-page">
      <div className="table-topbar">
        <button className="btn btn-ghost" onClick={onExit}>
          ← FLOOR
        </button>
        <div className="machine-name">BENEVOLENT BLACKJACK · 3:1 / 2:1</div>
        <div className="topbar-right">
          {settings.countMirror && st.phase !== 'betting' && (
            <span className="count-mirror" title="Hi-Lo running / true count">
              RC {countRef.current.counter.running} · TC{' '}
              {formatTrue(countRef.current.counter.trueCount(st.shoe.length / 2))}
            </span>
          )}
          <button className="btn btn-ghost" onClick={() => setShowPlaque(true)}>
            PAYTABLE
          </button>
        </div>
      </div>

      <div className="felt">
        <div className="felt-arc">
          <div className="felt-rule">
            NATURAL BLACKJACK PAYS 3 TO 1 · ANY 21 PAYS 2 TO 1 · PLAYER WINS 21 PUSHES
          </div>
          <div className="felt-rule-sub">DEALER MUST STAND ON ALL 17s · DOUBLE AFTER SPLIT</div>
        </div>

        <div className="dealer-area">
          <div className="seat-label">DEALER</div>
          <div className="cards-row">
            {dealerVisibleCards.map((c, i) => (
              <CardView key={`d-${roundNo.current}-${i}`} card={c} dealt />
            ))}
            {st.phase !== 'betting' && st.dealerHole !== null && st.phase !== 'settling' && (
              <CardView faceDown dealt />
            )}
          </div>
          {dealerTotal && (
            <div className="hand-total">
              {dealerTotal.total}
              {dealerTotal.soft ? ' soft' : ''}
            </div>
          )}
        </div>

        <div className="players-area">
          {st.playerHands.length === 0 ? (
            <div className="bj-idle-seat">
              <div className="seat-label">{(screenName || 'PLAYER').toUpperCase()}</div>
              <div className="bet-circle">
                <span className="bet-circle-amt">{fmt(bet)}</span>
                <span className="bet-circle-unit">CR</span>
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
                    <span className="hand-total">
                      {hv.total}
                      {hv.soft ? ' soft' : ''}
                    </span>
                    <span className="hand-bet">{fmt(h.bet)} cr</span>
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

        <div className="message-bar">{message}</div>

        {flash && <div className="rebate-flash">{flash}</div>}

        {insurancePrompt && (
          <div className="insurance-prompt">
            <span>Insurance? (pays 2:1 — costs {fmt(Math.floor(bet / 2))} CR)</span>
            <button
              className="btn btn-primary"
              disabled={bankroll < Math.floor(bet / 2) || Math.floor(bet / 2) <= 0}
              onClick={() => afterDeal(true)}
            >
              YES
              <span className="keycap btn-key">Y</span>
            </button>
            <button className="btn btn-ghost" onClick={() => afterDeal(false)}>
              NO
              <span className="keycap btn-key">N</span>
            </button>
          </div>
        )}
      </div>

      <div className="controls">
        {st.phase === 'betting' ? (
          <div className="betting-controls">
            <div className="chips">
              {CHIPS.map((v, i) => (
                <button
                  key={v}
                  className={`chip chip-v${v}${bet === v ? ' chip-on' : ''}`}
                  disabled={v > bankroll}
                  onClick={() => pickChip(v)}
                >
                  {v}
                  <span className="keycap chip-key">{i + 1}</span>
                </button>
              ))}
              <button
                className="btn btn-primary btn-big"
                disabled={bet < 1 || bet > bankroll}
                onClick={doDeal}
              >
                DEAL {fmt(bet)} CR
                <span className="keycap btn-key">SPACE</span>
              </button>
            </div>
            <div className="shoe-bar-row">
              <div className="shoe-note">
                2-deck shoe · {st.shoe.length || 104} cards · reshuffles at {st.config.reshuffleAt}
              </div>
              <div className="shoe-gauge" title="Shoe penetration">
                <div className="shoe-gauge-fill" style={{ width: `${st.shoe.length ? shoePct : 100}%` }} />
              </div>
            </div>
          </div>
        ) : (
          <div className="action-controls">
            {actions.map((a) => {
              const needsFunds =
                (a === 'double' || a === 'split') &&
                st.playerHands[st.activeHand] &&
                st.playerHands[st.activeHand].bet > bankroll;
              return (
                <button
                  key={a}
                  className={`btn btn-big${a === 'hit' ? ' btn-primary' : ''}${
                    advice === a ? ' btn-advised' : ''
                  }`}
                  disabled={Boolean(needsFunds)}
                  onClick={() => doAct(a)}
                >
                  {ACTION_LABEL[a]}
                  <span className="keycap btn-key">{ACTION_KEY[a]}</span>
                  {advice === a && <span className="advice-star">★</span>}
                </button>
              );
            })}
            {st.phase === 'settling' && (
              <button
                className="btn btn-primary btn-big"
                onClick={() => {
                  sfx.click();
                  nextHand();
                }}
              >
                NEXT HAND
                <span className="keycap btn-key">SPACE</span>
              </button>
            )}
          </div>
        )}
      </div>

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
