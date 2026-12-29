/**
 * Benevolent Jacks or Better — boosted low/mid paytable for smooth, positive
 * intermittent rewards (~127.7% theoretical return with simple strategy):
 *   JoB 1× · Two Pair 3× · Trips 4× · Straight 5× · Flush 9× · Full House 12×
 *   Quads 25× · Straight Flush 50× · Royal Flush 250× (800× at 5 coins)
 *
 * Includes classic glowing Vegas paytable grid + 1 / 2 / 5 CR coin denomination.
 */
import { useRef, useState } from 'react';
import { mulberry32 } from '../core/rng';
import { HandRank, JOB_BENEVOLENT, payoutFor } from '../core/videopoker/types';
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

const TABLE = JOB_BENEVOLENT;
const DENOMS = [1, 2, 5] as const;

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

export default function VideoPoker({
  bankroll,
  adjust,
  recordPlay,
  celebrate,
  settings,
  onExit,
}: MachineProps) {
  const stRef = useRef<VideoPokerState | null>(null);
  if (!stRef.current) stRef.current = makeState(TABLE);
  const [, setTick] = useState(0);
  const [coins, setCoins] = useState(5);
  const [denom, setDenom] = useState<number>(1);
  const [activeDenom, setActiveDenom] = useState<number>(1);
  const [message, setMessage] = useState(
    'Two Pair pays 3× · Trips 4× · Straight 5× · Flush 9× · Full House 12×!',
  );
  const [showPlaque, setShowPlaque] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const handNoRef = useRef(0);

  const st = stRef.current;
  const rerender = () => setTick((t) => t + 1);
  const effectiveCoins = Math.min(coins, Math.max(1, Math.floor(bankroll / denom)));
  const currentBet = coins * denom;

  function doDeal() {
    const wager = coins * denom;
    if (coins < 1 || coins > TABLE.maxCoins || wager > bankroll) return;
    handNoRef.current += 1;
    setActiveDenom(denom);
    sfx.chip();
    adjust(-wager);
    deal(st, coins, mulberry32((Math.random() * 0xffffffff) >>> 0));
    sfx.deal();
    setMessage(
      settings.advisor && st.phase === 'draw'
        ? `Advisor suggests: ${describeHold(st.initial)}`
        : 'Select cards to HOLD, then press DRAW!',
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
    const d = activeDenom;
    const payoutCredits = result.payout * d;
    const netCredits = result.net * d;

    adjust(payoutCredits);
    const rec = recordPlay(netCredits);
    if (rec.blockEnded && rec.refund > 0) {
      adjust(rec.refund);
      sfx.rebate();
      setFlash(`BENEVOLENT REBATE +${fmt(rec.refund)} CR!`);
      setTimeout(() => setFlash(null), 3500);
    }

    if (result.hand === 'royalFlush') {
      sfx.megaWin();
      celebrate('mega', 'ROYAL FLUSH!!', `+${fmt(payoutCredits)} CR`);
    } else if (
      result.hand === 'straightFlush' ||
      result.hand === 'fourKind' ||
      result.hand === 'fullHouse'
    ) {
      sfx.bigWin();
      celebrate('big', HAND_TITLE[result.hand], `+${fmt(payoutCredits)} CR`);
    } else if (
      result.hand === 'flush' ||
      result.hand === 'straight' ||
      result.hand === 'threeKind'
    ) {
      sfx.mediumWin();
      celebrate('medium', HAND_TITLE[result.hand], `+${fmt(payoutCredits)} CR`);
    } else if (result.payout > 0) {
      sfx.win();
      celebrate('small', HAND_TITLE[result.hand], `+${fmt(payoutCredits)} CR`);
    } else {
      sfx.lose();
    }

    setMessage(
      payoutCredits > 0
        ? `${HAND_TITLE[result.hand]} — pays ${fmt(payoutCredits)} CR (${netCredits >= 0 ? '+' : ''}${fmt(netCredits)} net)${rec.blockEnded ? ' · rebate block closed' : ''}`
        : `No paying hand — −${fmt(result.coins * d)} CR${rec.blockEnded ? ' · rebate block closed' : ''}`,
    );
    // Keep next deal immediately playable if bankroll dipped below current coins × denom
    const nextBankroll = Math.max(
      0,
      bankroll + payoutCredits + (rec.blockEnded ? rec.refund : 0),
    );
    if (nextBankroll >= 1 && coins * denom > nextBankroll) {
      const nextDenom = denom > nextBankroll ? 1 : denom;
      setDenom(nextDenom);
      setCoins(Math.max(1, Math.min(TABLE.maxCoins, Math.floor(nextBankroll / nextDenom))));
    }
    rerender();
  }

  const suggested = settings.advisor && st.phase === 'draw' ? recommendHolds(st.initial) : [];
  const displayCoins = st.phase === 'draw' ? st.coins : coins;
  const displayDenom = st.phase === 'draw' ? activeDenom : denom;
  const winningRank =
    st.phase === 'settled' && st.result && st.result.hand !== 'highCard' ? st.result.hand : null;
  const winningParts =
    st.phase === 'settled' && st.finalClass && st.finalClass.hand !== 'highCard'
      ? st.finalClass.parts
      : [];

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
    if (st.phase === 'draw') return;
    sfx.chip();
    setDenom(d);
    if (coins * d > bankroll && bankroll >= d) {
      setCoins(Math.max(1, Math.min(TABLE.maxCoins, Math.floor(bankroll / d))));
    }
  }

  useHotkeys(
    showPlaque
      ? { escape: () => setShowPlaque(false) }
      : {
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

  return (
    <div className="table-page">
      <div className="table-topbar">
        <button className="btn btn-ghost" onClick={onExit}>
          ← FLOOR
        </button>
        <div className="machine-name">BENEVOLENT JACKS OR BETTER</div>
        <div className="topbar-right">
          <button className="btn btn-ghost" onClick={() => setShowPlaque(true)}>
            PAYTABLE
          </button>
        </div>
      </div>

      <div className="vp-cabinet">
        <div className="vp-screen">
          {/* Authentic Illuminated Vegas Paytable Matrix */}
          <div className="vp-matrix-wrap">
            <table className="vp-matrix">
              <thead>
                <tr>
                  <th className="vp-m-hand">
                    HAND <span className="vp-coin-word">({displayDenom} CR/COIN)</span>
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

          <div className="vp-cards">
            {st.initial.length === 5 ? (
              st.hand.map((c, i) => {
                const isDrawn = st.drawn.includes(c) && st.phase === 'settled';
                const isWinCard = winningParts.includes(i);
                return (
                  <button
                    key={`${handNoRef.current}-${i}`}
                    className={`vp-slot${st.held[i] ? ' vp-held' : ''}${
                      suggested.includes(i) && st.phase === 'draw' ? ' vp-suggested' : ''
                    }${isDrawn ? ' vp-new' : ''}`}
                    onClick={() => doToggle(i)}
                    disabled={st.phase !== 'draw'}
                  >
                    <span className={`vp-hold-pill${st.held[i] ? ' vp-hold-pill-on' : ''}`}>
                      {st.held[i] ? '★ HELD ★' : st.phase === 'draw' ? 'HOLD' : ''}
                    </span>
                    <CardView
                      card={c}
                      dealt={st.phase !== 'betting'}
                      highlight={isWinCard}
                    />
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
                <div className="vp-idle-title">BENEVOLENT JACKS OR BETTER</div>
                <div className="vp-idle-sub">
                  2P 3× · TRIPS 4× · STRAIGHT 5× · FLUSH 9× · FULL HOUSE 12× · 127.7% RETURN
                </div>
                <div className="vp-idle-sub">PRESS SPACE OR CLICK DEAL TO BEGIN</div>
              </div>
            )}
          </div>

          <div className="message-bar">{message}</div>
          {flash && <div className="rebate-flash">{flash}</div>}
        </div>

        <div className="vp-controls">
          <div className="vp-bet-group">
            <div className="denom-tray" aria-label="Coin denomination">
              <span className="tray-label">DENOM</span>
              {DENOMS.map((d) => (
                <button
                  key={d}
                  className={`btn btn-small denom-btn${denom === d ? ' btn-primary' : ''}`}
                  disabled={st.phase === 'draw' || d > bankroll}
                  onClick={() => selectDenom(d)}
                >
                  {d} CR
                </button>
              ))}
            </div>

            <div className="coin-tray">
              <span className="tray-label">COINS</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  className={`chip coin-chip${coins === n ? ' chip-on' : ''}`}
                  disabled={st.phase === 'draw' || n * denom > bankroll}
                  onClick={() => {
                    sfx.click();
                    setCoins(n);
                  }}
                >
                  {n}
                  <span className="keycap chip-key">{n}</span>
                </button>
              ))}
              <button
                className="btn btn-small"
                disabled={st.phase === 'draw' || TABLE.maxCoins * denom > bankroll}
                onClick={() => {
                  sfx.chip();
                  setCoins(TABLE.maxCoins);
                }}
              >
                MAX <span className="keycap btn-key">M</span>
              </button>
            </div>
          </div>

          {st.phase === 'draw' ? (
            <button className="btn btn-primary btn-big vp-action-btn" onClick={doDraw}>
              DRAW
              <span className="keycap btn-key">SPACE</span>
            </button>
          ) : (
            <button
              className="btn btn-primary btn-big vp-action-btn"
              disabled={currentBet > bankroll || effectiveCoins < 1}
              onClick={doDeal}
            >
              DEAL · {fmt(currentBet)} CR
              <span className="keycap btn-key">SPACE</span>
            </button>
          )}
        </div>
      </div>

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
