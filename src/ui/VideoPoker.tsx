/**
 * Benevolent Jacks or Better (12/9) — one fresh deck per hand, hold & draw,
 * classic max-coin royal incentive. The paytable plaque is the star: 12/9
 * pays a theoretical 106.24% with perfect simple strategy.
 */
import { useRef, useState } from 'react';
import { Card } from '../core/cards';
import { mulberry32 } from '../core/rng';
import { JOB_12_9, payoutFor } from '../core/videopoker/types';
import {
  VideoPokerState,
  deal,
  drawAndSettle,
  makeState,
  toggleHold,
} from '../core/videopoker/engine';
import { describeHold, recommendHolds } from '../core/videopoker/strategy';
import { MachineProps } from './types';
import CardView from './Card';
import PaytablePlaque from './PaytablePlaque';
import useHotkeys from './useHotkeys';
import { sfx } from './sfx';
import { fmt } from './persist';

const TABLE = JOB_12_9;

export default function VideoPoker({
  bankroll,
  adjust,
  recordPlay,
  rebate,
  settings,
  onExit,
}: MachineProps) {
  const stRef = useRef<VideoPokerState | null>(null);
  if (!stRef.current) stRef.current = makeState(TABLE);
  const [, setTick] = useState(0);
  const [coins, setCoins] = useState(1);
  const [message, setMessage] = useState('Insert coins. Hold what you like, draw the rest.');
  const [showPlaque, setShowPlaque] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [, setHandNo] = useState(0);

  const st = stRef.current;
  const rerender = () => setTick((t) => t + 1);

  function doDeal() {
    if (coins < 1 || coins > TABLE.maxCoins || coins > bankroll) return;
    if (st.phase === 'settled') setHandNo((n) => n + 1);
    sfx.chip();
    adjust(-coins);
    deal(st, coins, mulberry32((Math.random() * 0xffffffff) >>> 0));
    sfx.deal();
    setMessage(
      settings.advisor && st.phase === 'draw'
        ? `Hold: ${describeHold(st.initial)}`
        : 'Which cards are you keeping?',
    );
    rerender();
  }

  function doToggle(i: number) {
    if (st.phase !== 'draw') return;
    sfx.click();
    toggleHold(st, i);
    rerender();
  }

  function doDraw() {
    const st = stRef.current!;
    if (st.phase !== 'draw') return;
    sfx.deal();
    const result = drawAndSettle(st, () => Math.random());
    adjust(result.payout);
    const rec = recordPlay(result.net);
    if (rec.blockEnded && rec.refund > 0) {
      adjust(rec.refund);
      sfx.rebate();
      setFlash(`REBATE +${fmt(rec.refund)} credits`);
      setTimeout(() => setFlash(null), 3500);
    }
    if (result.hand === 'royalFlush' || result.hand === 'straightFlush') sfx.bigWin();
    else if (result.payout > 0) sfx.win();
    else sfx.lose();
    setMessage(
      result.payout > 0
        ? `${result.hand.replace(/([A-Z])/g, ' $1').toLowerCase()} — pays ${fmt(result.payout)} credits${rec.blockEnded ? ' (rebate block closed)' : ''}`
        : `No win — ${fmt(-result.net)} credits${rec.blockEnded ? ' (rebate block closed)' : ''}`,
    );
    rerender();
  }

  const suggested =
    settings.advisor && st.phase === 'draw' ? recommendHolds(st.initial) : [];
  const royalPerCoin = st.coins >= TABLE.maxCoins ? TABLE.royalMax : TABLE.royalShort;

  // Keyboard: Space/Enter is deal → draw; 1–5 set coins while betting and
  // toggle holds while drawing; M jumps to max coins. While the paytable is
  // open only Escape works.
  function primaryAction() {
    if (st.phase === 'draw') doDraw();
    else doDeal();
  }

  function numberKey(n: number) {
    if (st.phase === 'draw') doToggle(n - 1);
    else if (n <= bankroll) {
      sfx.click();
      setCoins(n);
    }
  }

  useHotkeys(
    showPlaque
      ? { escape: () => setShowPlaque(false) }
      : {
          space: primaryAction,
          enter: primaryAction,
          m: () => {
            if (TABLE.maxCoins <= bankroll) {
              sfx.click();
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

  return (
    <div className="table-page">
      <div className="table-topbar">
        <button className="btn btn-ghost" onClick={onExit}>
          ← FLOOR
        </button>
        <div className="machine-name">BENEVOLENT JACKS OR BETTER · 12/9</div>
        <div className="topbar-right">
          <button className="btn btn-ghost" onClick={() => setShowPlaque(true)}>
            PAYTABLE
          </button>
        </div>
      </div>

      <div className="vp-cabinet">
        <div className="vp-screen">
          <div className="vp-payline-strip">
            {[
              ['ROYAL FLUSH', st.coins >= TABLE.maxCoins ? '4000' : String(royalPerCoin * st.coins)],
              ['ST. FLUSH', String(TABLE.pays.straightFlush * st.coins)],
              ['4 OF A KIND', String(TABLE.pays.fourKind * st.coins)],
              ['FULL HOUSE', String(TABLE.pays.fullHouse * st.coins)],
              ['FLUSH', String(TABLE.pays.flush * st.coins)],
              ['STRAIGHT', String(TABLE.pays.straight * st.coins)],
              ['3 OF A KIND', String(TABLE.pays.threeKind * st.coins)],
              ['TWO PAIR', String(TABLE.pays.twoPair * st.coins)],
              ['JACKS OR BETTER', String(TABLE.pays.pairJacksOrBetter * st.coins)],
            ].map(([label, val]) => (
              <span key={label} className="vp-pay-item">
                {label} <b>{val}</b>
              </span>
            ))}
          </div>

          <div className="vp-cards">
            {st.initial.length === 5 ? (
              st.hand.map((c, i) => {
                const isDrawn = st.drawn.includes(c) && st.phase === 'settled';
                return (
                  <button
                    key={i}
                    className={`vp-slot${st.held[i] ? ' vp-held' : ''}${
                      suggested.includes(i) && st.phase === 'draw' ? ' vp-suggested' : ''
                    }${isDrawn ? ' vp-new' : ''}`}
                    onClick={() => doToggle(i)}
                    disabled={st.phase !== 'draw'}
                  >
                    <CardView card={c} dealt={st.phase !== 'betting'} />
                    <span className="vp-hold-label">{st.held[i] ? 'HELD' : ''}</span>
                    {st.phase === 'draw' && (
                      <span className="vp-slot-key">
                        <span className="keycap">{i + 1}</span>
                      </span>
                    )}
                  </button>
                );
              })
            ) : (
              <div className="vp-idle">
                <div className="vp-idle-title">JACKS OR BETTER</div>
                <div className="vp-idle-sub">12/9 PAY TABLE · 106.24% RETURN WITH PERFECT PLAY</div>
                <div className="vp-idle-sub">BENEVOLENT CASINO CORP</div>
              </div>
            )}
          </div>

          <div className="message-bar">{message}</div>
          {flash && <div className="rebate-flash">{flash}</div>}
        </div>

        <div className="vp-controls">
          <div className="coin-tray">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                className={`chip coin-chip${coins === n ? ' chip-on' : ''}`}
                disabled={n > bankroll}
                onClick={() => {
                  sfx.click();
                  setCoins(n);
                }}
              >
                {n}
                <span className="keycap chip-key">{n}</span>
              </button>
            ))}
            <span className="coin-note">
              coins · <span className="keycap">M</span> max · royal pays {royalPerCoin}/coin
            </span>
          </div>
          {st.phase === 'draw' ? (
            <button className="btn btn-primary btn-big" onClick={doDraw}>
              DRAW
              <span className="keycap btn-key">SPACE</span>
            </button>
          ) : (
            <button
              className="btn btn-primary btn-big"
              disabled={coins > bankroll}
              onClick={doDeal}
            >
              DEAL · {fmt(coins)} CR
              <span className="keycap btn-key">SPACE</span>
            </button>
          )}
        </div>
      </div>

      {showPlaque && (
        <PaytablePlaque
          title="JACKS OR BETTER 12/9 — PAY TABLE (PER COIN)"
          rows={[
            { label: 'Royal flush', value: `${TABLE.royalShort} (5 coins: ${TABLE.royalMax})`, highlight: true },
            { label: 'Straight flush', value: String(TABLE.pays.straightFlush) },
            { label: 'Four of a kind', value: String(TABLE.pays.fourKind) },
            { label: 'Full house', value: String(TABLE.pays.fullHouse), highlight: true },
            { label: 'Flush', value: String(TABLE.pays.flush), highlight: true },
            { label: 'Straight', value: String(TABLE.pays.straight) },
            { label: 'Three of a kind', value: String(TABLE.pays.threeKind) },
            { label: 'Two pair', value: String(TABLE.pays.twoPair) },
            { label: 'Jacks or better', value: String(TABLE.pays.pairJacksOrBetter) },
          ]}
          notes={[
            'Highlighted rows are where this machine parts with more than the standard 9/6 game: full house 12 (not 9) and flush 9 (not 6).',
            'With Wizard-of-Odds simple strategy the theoretical return is ≈106.24% — the house pays you to play it perfectly. Every credit is fictional; the generosity is not.',
          ]}
          onClose={() => setShowPlaque(false)}
        />
      )}
    </div>
  );
}