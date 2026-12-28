/**
 * Benevolent Blackjack — 2-deck shoe, BJ pays 2:1, S17, DAS, late surrender,
 * insurance, deep penetration. The felt, the shoe, the peek — all the real
 * machine rituals, none of the rigging.
 */
import { useRef, useState } from 'react';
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
  adjust,
  recordPlay,
  rebate,
  settings,
  onExit,
}: MachineProps) {
  const stRef = useRef<BlackjackState | null>(null);
  if (!stRef.current) {
    stRef.current = makeState(DEFAULT_BJ_CONFIG);
    // live play uses an unseeded RNG (sims/tests bind seeded ones)
    bindRng(stRef.current, () => Math.random());
  }
  const [, setTick] = useState(0);
  const [bet, setBet] = useState(5);
  const [insurancePrompt, setInsurancePrompt] = useState(false);
  const [message, setMessage] = useState('Place your bet. Dealer stands on all 17s.');
  const [showPlaque, setShowPlaque] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const roundNo = useRef(0);
  /** Total credits deducted from the bankroll during the current round (stake,
   *  insurance premium, double extra). `roundNet` is the true P&L *before* the
   *  UI's own deductions, so settle must hand back what was taken — otherwise
   *  wins net zero, losses cost double, and pushes cost the stake. */
  const deductedRef = useRef(0);
  const countRef = useRef({ counter: new HiLoCounter(), round: -1, fed: new Set<Card>() });

  const st = stRef.current;

  function rerender() {
    // Keep the Hi-Lo mirror fed with every revealed card (once per round).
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
    // Hand back everything deducted during the round (stake, insurance, double
    // extra) on top of the engine's net — the engine's net is the true P&L and
    // already accounts for the stakes themselves.
    adjust(net + deductedRef.current);
    const rec = recordPlay(net);
    if (rec.blockEnded && rec.refund > 0) {
      adjust(rec.refund);
      sfx.rebate();
      setFlash(`REBATE +${fmt(rec.refund)} credits`);
      setTimeout(() => setFlash(null), 3500);
    }
    const results = st.playerHands.map((h) => h.result);
    if (results.includes('blackjack')) sfx.blackjack();
    else if (results.includes('bust')) sfx.bust();
    else if (net > 0) sfx.win();
    else if (net === 0) sfx.push();
    else sfx.lose();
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
    if (tookInsurance) {
      adjust(-Math.floor(bet / 2));
      deductedRef.current += Math.floor(bet / 2);
      takeInsurance(st, Math.floor(bet / 2));
      sfx.chip();
    }
    const r = finishDeal(st);
    setInsurancePrompt(false);
    if (r.dealerBlackjack) {
      setMessage('Dealer has blackjack.');
      finalizeRound();
      return;
    }
    if (r.playerBlackjack) {
      setMessage('Blackjack!');
      setTimeout(() => {
        act(stRef.current!, 'stand');
        finalizeRound();
      }, settings.turbo ? 250 : 700);
      return;
    }
    setMessage('Your move.');
    rerender();
  }

  function doAct(action: BlackjackAction) {
    const st = stRef.current!;
    if (st.phase !== 'player') return;
    const hand = st.playerHands[st.activeHand];
    if (action === 'double') {
      if (bet * 2 > bankroll) {
        setMessage('Not enough credits to double.');
        return;
      }
      adjust(-hand.bet);
      deductedRef.current += hand.bet;
      sfx.chip();
    }
    sfx[action === 'surrender' ? 'flip' : 'deal']();
    act(st, action);
    // `act` mutates phase; re-read through the ref so TS doesn't keep the old narrowing.
    if (stRef.current!.phase === 'settling') finalizeRound();
    else {
      setMessage('Your move.');
      rerender();
    }
  }

  function nextHand() {
    const st = stRef.current!;
    // clear the felt for the next round (engine reset is private)
    st.phase = 'betting';
    st.playerHands = [];
    st.activeHand = 0;
    st.dealerUp = null;
    st.dealerHole = null;
    st.dealerDrawn = [];
    st.peeked = false;
    st.dealerBlackjack = false;
    st.lastEvent = null;
    setBet(Math.min(bet, bankroll));
    setMessage('Place your bet.');
    rerender();
  }

  /** Keyboard-driven action: only when the engine says it is legal. */
  function tryAct(action: BlackjackAction) {
    const st = stRef.current!;
    if (st.phase !== 'player') return;
    if (!legalActions(st).includes(action)) return;
    doAct(action);
  }

  function pickChip(v: number) {
    if (insurancePrompt || v > bankroll) return;
    sfx.click();
    setBet(v);
  }

  const inRound = st.phase === 'player' || st.phase === 'settling';
  const actions = st.phase === 'player' ? legalActions(st) : [];
  const advice =
    settings.advisor && st.phase === 'player' ? basicStrategy(st) : null;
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

  // Keyboard: Space/Enter is the "obvious next thing"; while the paytable is
  // open only Escape works. H/S/D/P/R fire only when the engine says legal.
  function primaryAction() {
    if (insurancePrompt) return; // answer the prompt first (Y/N)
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
        <div className="machine-name">BENEVOLENT BLACKJACK</div>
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
        <div className="felt-rule">BLACKJACK PAYS 2 TO 1 · DEALER MUST STAND ON 17</div>

        <div className="dealer-area">
          <div className="seat-label">DEALER</div>
          <div className="cards-row">
            {dealerVisibleCards.map((c, i) => (
              <CardView key={`d${i}`} card={c} dealt />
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
          {st.playerHands.map((h, i) => {
            const hv = handValue(h);
            const active = st.phase === 'player' && i === st.activeHand;
            return (
              <div key={i} className={`player-hand${active ? ' hand-active' : ''}`}>
                <div className="cards-row">
                  {h.cards.map((c, j) => (
                    <CardView key={j} card={c} dealt />
                  ))}
                </div>
                <div className="hand-meta">
                  <span className="hand-total">
                    {hv.total}
                    {hv.soft ? ' soft' : ''}
                  </span>
                  <span className="hand-bet">{fmt(h.bet)} cr</span>
                  {h.result && <span className={`hand-result res-${h.result}`}>{h.result}</span>}
                </div>
              </div>
            );
          })}
        </div>

        <div className="message-bar">{message}</div>

        {flash && <div className="rebate-flash">{flash}</div>}

        {insurancePrompt && (
          <div className="insurance-prompt">
            <span>Insurance? (pays 2:1 — costs {fmt(Math.floor(bet / 2))})</span>
            <button
              className="btn"
              disabled={bankroll < bet + Math.floor(bet / 2)}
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
                  className={`chip${bet === v ? ' chip-on' : ''}`}
                  disabled={v > bankroll}
                  onClick={() => {
                    sfx.click();
                    setBet(v);
                  }}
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
                DEAL {fmt(bet)}
                <span className="keycap btn-key">SPACE</span>
              </button>
            </div>
            <div className="shoe-note">
              2 decks · shoe {st.shoe.length} cards · reshuffles at {st.config.reshuffleAt}
            </div>
          </div>
        ) : (
          <div className="action-controls">
            {actions.map((a) => (
              <button
                key={a}
                className={`btn btn-big${advice === a ? ' btn-advised' : ''}`}
                onClick={() => doAct(a)}
              >
                {ACTION_LABEL[a]}
                <span className="keycap btn-key">{ACTION_KEY[a]}</span>
                {advice === a && <span className="advice-star">★</span>}
              </button>
            ))}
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
            { label: 'Blackjack', value: 'pays 2 : 1', highlight: true },
            { label: 'Dealer', value: 'peeks · stands on all 17s' },
            { label: 'Insurance', value: 'pays 2 : 1' },
            { label: 'Double', value: 'any two cards · after split' },
            { label: 'Split', value: 'up to 4 hands' },
            { label: 'Split aces', value: 'one card each · resplit aces OK' },
            { label: 'Surrender', value: 'late · original hand only' },
            { label: 'Decks', value: '2 · reshuffle at 6 cards (~94% penetration)' },
          ]}
          notes={[
            'The house publishes its own odds: with basic strategy the edge on this machine runs about +1.5% to +2.5% IN YOUR FAVOR.',
            'That is not a glitch. Benevolent Casino Corp believes in winning players. Play perfectly, collect the rebate, and take our money.',
          ]}
          onClose={() => setShowPlaque(false)}
        />
      )}
    </div>
  );
}