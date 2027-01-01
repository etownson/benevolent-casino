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
import { adviseHolds, describeHoldIndices } from '../core/videopoker/strategy';
import { MachineProps } from './types';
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

export default function VideoPoker({
  bankroll,
  screenName,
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
    'SUPER-BOOSTED PAYS · 2P 3× · TRIPS 4× · ST 5× · FL 9× · FH 12×',
  );
  const [showPlaque, setShowPlaque] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const handNoRef = useRef(0);

  const st = stRef.current;
  const rerender = () => setTick((t) => t + 1);

  useEffect(() => {
    preloadVideoPokerAudio();
  }, []);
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

    setMessage(
      payoutCredits > 0
        ? `${HAND_TITLE[result.hand]} — PAID ${fmt(payoutCredits)} CR (${netCredits >= 0 ? '+' : ''}${fmt(netCredits)} NET)${rec.blockEnded ? ' · REBATE CLOSED' : ''}`
        : `GAME OVER — NO PAYING HAND (−${fmt(result.coins * d)} CR)${rec.blockEnded ? ' · REBATE CLOSED' : ''}`,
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

  const suggested =
    settings.advisor !== 'off' && st.phase === 'draw'
      ? adviseHolds(st.initial, settings.advisor, TABLE, st.coins)
      : [];
  const advisorPrefix =
    settings.advisor === 'benevolent' ? 'Benevolent advisor' : 'Basic advisor';
  const crtMessage =
    settings.advisor !== 'off' && st.phase === 'draw'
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

  const deck = (
    <div className="vp-deck">
      {/* Row 1: 5 Physical Illuminated Vegas HOLD Buttons aligned beneath cards */}
      <div className="vp-hold-deck" role="group" aria-label="Card hold buttons">
        {[0, 1, 2, 3, 4].map((i) => {
          const isHeld = st.phase === 'draw' && st.held[i];
          const isSuggested = suggested.includes(i) && st.phase === 'draw';
          return (
            <button
              key={i}
              type="button"
              className={`cab-btn cab-btn-hold${isHeld ? ' cab-btn-hold-on' : ''}${
                st.phase === 'draw' ? ' cab-btn-hold-ready' : ''
              }${isSuggested ? ' cab-btn-advised' : ''}`}
              disabled={st.phase !== 'draw'}
              onClick={() => doToggle(i)}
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
            className="cab-btn cab-btn-hero cab-btn-deal vp-action-btn"
            onClick={doDraw}
          >
            <span className="cab-btn-hero-main">DRAW</span>
            <span className="keycap cab-btn-key">SPACE</span>
          </button>
        ) : (
          <button
            type="button"
            className="cab-btn cab-btn-hero cab-btn-deal vp-action-btn"
            disabled={currentBet > bankroll || effectiveCoins < 1}
            onClick={doDeal}
          >
            <span className="cab-btn-hero-main">DEAL</span>
            <span className="cab-btn-hero-sub">{fmt(currentBet)} CR</span>
            <span className="keycap cab-btn-key">SPACE</span>
          </button>
        )}
      </div>
    </div>
  );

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
        screenName={screenName}
        machineSerial="BCC-GK-800"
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
                  }${isDrawn ? ' vp-new' : ''}`}
                  onClick={() => doToggle(i)}
                  disabled={st.phase !== 'draw'}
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
