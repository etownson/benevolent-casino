/**
 * Tournament — the two-player, duplicate-deck competition.
 *
 * One screen, three faces:
 *  - menu:      host a room (rounds + games) or join one with a code,
 *  - lobby:     room code + seats; the host starts when both are in,
 *  - match:     Blackjack / Jacks or Better boards fed entirely by the
 *               server's filtered MatchView (hidden cards stay hidden).
 *
 * All game state lives on the server (Durable Object); this component only
 * renders views and sends intents. Reconnects are handled by TournamentClient.
 */
import { useEffect, useRef, useState } from 'react';
import { ConnStatus, TournamentClient } from '../net/client';
import {
  CreateMatch,
  GameSel,
  HANDS_PER_ROUND,
  MatchView,
  TOURNAMENT_BET,
  TOURNAMENT_LOSE_PRIZE_RATIO,
  TOURNAMENT_START_CREDITS,
  TOURNAMENT_WIN_PRIZE_PER_ROUND,
} from '../net/protocol';
import { HandResult } from '../core/blackjack/types';
import { classify } from '../core/videopoker/classify';
import { HandRank } from '../core/videopoker/types';
import {
  bjSettleKey,
  DealerRevealView,
  dealerRevealView,
  finalRevealStage,
  preSettleBjCredits,
  stepDelayMs,
} from './bjReveal';
import CardView from './Card';
import CasinoMachine from './CasinoMachine';
import { WinTier } from './WinCelebration';
import useHotkeys from './useHotkeys';
import { duckMusic } from './music';
import { fmt } from './persist';
import { preloadVideoPokerAudio, sfx } from './sfx';

type Menu = 'choose' | 'host' | 'join';

const BJ_RESULT_CLASS: Record<HandResult, string> = {
  win: 'res-win',
  lose: 'res-lose',
  push: 'res-push',
  bust: 'res-bust',
  blackjack: 'res-blackjack',
  surrender: 'res-surrender',
};

const HAND_LABEL: Record<HandRank, string> = {
  highCard: 'High Card',
  pairJacksOrBetter: 'Jacks or Better',
  twoPair: 'Two Pair',
  threeKind: 'Three of a Kind',
  straight: 'Straight',
  flush: 'Flush',
  fullHouse: 'Full House',
  fourKind: 'Four of a Kind',
  straightFlush: 'Straight Flush',
  royalFlush: 'ROYAL FLUSH',
};

const GAME_LABEL: Record<GameSel, string> = {
  bj: 'BLACKJACK ONLY',
  jobj: 'JACKS OR BETTER ONLY',
  both: 'BLACKJACK + JACKS OR BETTER',
};

export default function Tournament({
  screenName,
  onUpdateName,
  onTournamentPayout,
  celebrate,
  initialRoom,
  turbo = false,
  onExit,
}: {
  /** Saved BCC player screen name (used in both solo & tournament play). */
  screenName: string;
  onUpdateName: (name: string) => void;
  /** Called once when a match finishes to add the player's prize to their main bankroll. */
  onTournamentPayout: (
    matchKey: string,
    amount: number,
    outcome: 'win' | 'lose' | 'draw',
  ) => void;
  celebrate: (tier: WinTier, title: string, amountText?: string) => void;
  /** Room code from the URL (?t=CODE) — auto-joins as guest. */
  initialRoom?: string;
  turbo?: boolean;
  onExit: () => void;
}) {
  const [status, setStatus] = useState<ConnStatus>('idle');
  const [view, setView] = useState<MatchView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [oppNote, setOppNote] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu>(initialRoom ? 'join' : 'choose');
  const [name, setName] = useState(screenName);
  const [joinCode, setJoinCode] = useState((initialRoom ?? '').toUpperCase());
  const [rounds, setRounds] = useState(3);
  const [games, setGames] = useState<GameSel>('both');
  const [localHolds, setLocalHolds] = useState<boolean[] | null>(null);
  const [copied, setCopied] = useState(false);
  const [reveal, setReveal] = useState<{ key: string; stage: number }>({ key: '', stage: 0 });
  const [overHeld, setOverHeld] = useState(false);

  const clientRef = useRef<TournamentClient | null>(null);
  const viewRef = useRef<MatchView | null>(null);
  const matchEpochRef = useRef(0);
  const nameRef = useRef(name);
  nameRef.current = name;
  const paidKeysRef = useRef(new Set<string>());
  const payoutCbRef = useRef(onTournamentPayout);
  payoutCbRef.current = onTournamentPayout;
  const celebrateRef = useRef(celebrate);
  celebrateRef.current = celebrate;

  // Keep local form name synced with saved screenName if updated in Settings
  useEffect(() => {
    if (screenName && !view) setName(screenName);
  }, [screenName, view]);

  useEffect(() => {
    preloadVideoPokerAudio();
  }, []);

  function connect(role: 'host' | 'guest', extra: { room?: string; create?: CreateMatch }) {
    const c = clientRef.current;
    if (!c) return;
    setError(null);
    const chosen = nameRef.current.trim().slice(0, 20);
    if (chosen && chosen !== screenName) {
      onUpdateName(chosen);
    }
    c.connect({
      role,
      name: chosen || screenName || (role === 'host' ? 'Host' : 'Guest'),
      ...extra,
    });
  }
  const connectRef = useRef(connect);
  connectRef.current = connect;

  // One client for the lifetime of the screen.
  useEffect(() => {
    const client = new TournamentClient({
      onMsg: (msg) => {
        if (msg.t === 'welcome' || msg.t === 'state') {
          const prev = viewRef.current;
          const next = msg.view;
          const restarting =
            prev !== null &&
            (prev.phase === 'over' || prev.phase === 'lobby') &&
            next.phase !== 'lobby' &&
            next.phase !== 'over';
          if (restarting || (prev !== null && prev.roomId !== next.roomId)) {
            matchEpochRef.current += 1;
          }
          const epoch = matchEpochRef.current;
          const nextKey = bjSettleKey(next, epoch);

          if (msg.t === 'welcome' && prev === null) {
            // Fresh join / page refresh into an already-settled or finished match:
            // show the settled table directly instead of replaying old draws.
            if (nextKey) {
              setReveal({ key: nextKey, stage: finalRevealStage(next.bj) });
            } else {
              setReveal({ key: '', stage: 0 });
            }
            setOverHeld(false);
          } else if (next.phase === 'lobby' || next.phase === 'playing') {
            setReveal({ key: '', stage: 0 });
            setOverHeld(false);
          } else if (next.phase === 'over') {
            // If a bust-out ended the match directly on a newly settled BJ hand,
            // stay on the table while the dealer plays out their draws.
            const prevKey = bjSettleKey(prev, epoch);
            setOverHeld(Boolean(nextKey && nextKey !== prevKey));
          } else {
            setOverHeld(false);
          }

          viewRef.current = next;
          setView(next);
          if (msg.t === 'welcome') setError(null);
        } else if (msg.t === 'error') {
          if (msg.code === 'no-room' || msg.code === 'seat-taken') {
            // Unjoinable — drop back to the menu with the reason.
            client.disconnect();
            viewRef.current = null;
            setView(null);
            setReveal({ key: '', stage: 0 });
            setOverHeld(false);
            setMenu('join');
            setError(msg.message);
          } else {
            setError(msg.message);
          }
        } else if (msg.t === 'opp') {
          setOppNote(
            msg.status === 'joined'
              ? `${msg.name ?? 'Your opponent'} joined the room`
              : 'Opponent left — they have 2 minutes to rejoin or forfeit',
          );
        }
      },
      onStatus: setStatus,
    });
    clientRef.current = client;
    return () => {
      client.disconnect();
      clientRef.current = null;
      viewRef.current = null;
    };
  }, []);

  // Deep link (?t=CODE): auto-join as guest. Re-runs on remount (StrictMode
  // safe — the previous client was disconnected by the cleanup above).
  useEffect(() => {
    if (!initialRoom) return;
    setMenu('join');
    connectRef.current('guest', { room: initialRoom.toUpperCase() });
  }, [initialRoom]);

  // Transient banners fade on their own.
  useEffect(() => {
    if (!error && !oppNote) return;
    const t = window.setTimeout(() => {
      setError(null);
      setOppNote(null);
    }, 5000);
    return () => clearTimeout(t);
  }, [error, oppNote]);

  // Fresh hand → drop the local hold selection.
  const handKey = view ? `${view.round}:${view.handInRound}:${view.game ?? ''}` : '';
  useEffect(() => {
    setLocalHolds(null);
  }, [handKey]);

  // --- Blackjack dealer draw reveal pacing ------------------------------------

  const bj = view?.bj ?? null;
  const job = view?.job ?? null;
  const settleKey = bjSettleKey(view, matchEpochRef.current);
  const drawnCount = bj?.settled ? bj.dealerDrawn.length : 0;
  const finalStage = finalRevealStage(bj);
  const activeStage = settleKey ? (reveal.key === settleKey ? reveal.stage : 0) : 0;
  const bjReveal: DealerRevealView | null = bj ? dealerRevealView(bj, activeStage) : null;

  useEffect(() => {
    if (!settleKey || activeStage >= finalStage) return;
    const delay = stepDelayMs(drawnCount, activeStage, turbo);
    const timer = window.setTimeout(() => {
      const nextStage = activeStage + 1;
      if (nextStage === 1) {
        sfx.flip();
      } else if (nextStage <= 1 + drawnCount) {
        sfx.deal();
      } else {
        playBjOutcomeSfx(viewRef.current, celebrateRef.current);
      }
      setReveal({ key: settleKey, stage: nextStage });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [settleKey, activeStage, finalStage, drawnCount, turbo]);

  // Sound cues on hand transitions (BJ settlement cues run in sync with the
  // dealer reveal above so the outcome is never spoiled mid-draw).
  const lastKeyRef = useRef('');
  useEffect(() => {
    if (!view || view.phase === 'lobby' || view.phase === 'over') return;
    const key = handKey + ':' + view.phase;
    if (key === lastKeyRef.current) return;
    const prev = lastKeyRef.current;
    lastKeyRef.current = key;
    if (view.phase === 'playing' && !prev.endsWith(':playing')) {
      sfx.deal();
      if (view.job?.hands[view.you].held.some(Boolean)) sfx.hold();
    }
    if (view.phase === 'settling' && view.job && prev.endsWith(':playing')) {
      const myHand = view.job.hands[view.you];
      const rank = myHand.result;
      if (rank && rank !== 'highCard') {
        const winMeta = sfx.videoPokerWin(rank);
        if (winMeta && winMeta.duckMs > 0) {
          duckMusic(winMeta.duckMs);
        }
        if (rank === 'royalFlush') {
          celebrateRef.current('mega', 'ROYAL FLUSH!!', `+${fmt(myHand.payout ?? 0)} CR`);
        } else if (
          rank === 'straightFlush' ||
          rank === 'fourKind' ||
          rank === 'fullHouse'
        ) {
          celebrateRef.current('big', HAND_LABEL[rank].toUpperCase(), `+${fmt(myHand.payout ?? 0)} CR`);
        } else if (
          rank === 'flush' ||
          rank === 'straight' ||
          rank === 'threeKind'
        ) {
          celebrateRef.current('medium', HAND_LABEL[rank].toUpperCase(), `+${fmt(myHand.payout ?? 0)} CR`);
        }
      } else {
        sfx.lose();
      }
    }
  }, [view, handKey]);

  // Credit tournament bankroll reward once the OverPanel is reached!
  const overVisible = view !== null && view.phase === 'over' && !(view.bj && overHeld);
  useEffect(() => {
    if (!overVisible || !view || !view.rewards) return;
    const matchKey = `${view.roomId}:${view.matchId}`;
    if (paidKeysRef.current.has(matchKey)) return;
    paidKeysRef.current.add(matchKey);
    const amount = view.rewards[view.you];
    const outcome: 'win' | 'lose' | 'draw' =
      view.winner === null ? 'draw' : view.winner === view.you ? 'win' : 'lose';
    if (amount > 0) {
      payoutCbRef.current(matchKey, amount, outcome);
    }
  }, [overVisible, view]);

  // --- intents -----------------------------------------------------------------

  function sendAction(action: 'hit' | 'stand' | 'double' | 'split') {
    clientRef.current?.send({ t: 'action', action });
    sfx.click();
  }

  function toggleHold(i: number) {
    if (!view?.job || !view.job.canHold || view.job.youConfirmed) return;
    const held = localHolds ?? view.job.hands[view.you].held;
    const next = [...held];
    next[i] = !next[i];
    setLocalHolds(next);
    sfx.click();
  }

  function confirmHolds() {
    if (!view?.job || !view.job.canHold || view.job.youConfirmed) return;
    const held = localHolds ?? view.job.hands[view.you].held;
    clientRef.current?.send({ t: 'ready', holds: held });
    sfx.click();
  }

  function sendReady() {
    clientRef.current?.send({ t: 'ready' });
    sfx.click();
  }

  function startMatch() {
    clientRef.current?.send({ t: 'start' });
    sfx.chip();
  }

  function dismissOverHold() {
    sfx.click();
    setOverHeld(false);
  }

  function copy(text: string) {
    navigator.clipboard?.writeText(text).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      },
      () => undefined,
    );
  }

  // --- derived view flags & hotkeys --------------------------------------------

  const playing = view?.phase === 'playing';
  const myTurnBJ = playing && bj !== null && !bj.done[view?.you ?? 0] && bj.legalActions.length > 0;
  const canReady =
    view?.phase === 'settling' && (!bj || (bjReveal !== null && bjReveal.resultsVisible));
  const showBjBoard =
    view !== null &&
    bj !== null &&
    bjReveal !== null &&
    (view.phase === 'playing' || view.phase === 'settling' || (view.phase === 'over' && overHeld));
  const showJobBoard =
    view !== null && job !== null && (view.phase === 'playing' || view.phase === 'settling');
  const showOverPanel = view !== null && view.phase === 'over' && !showBjBoard;
  const canDismissOver =
    showBjBoard && view?.phase === 'over' && bjReveal !== null && bjReveal.resultsVisible;

  const creditOverrides =
    view && bjReveal && bjReveal.revealing ? preSettleBjCredits(view) : null;

  useHotkeys(
    view
      ? {
          escape: onExit,
          ...(myTurnBJ && bj
            ? {
                h: () => bj.legalActions.includes('hit') && sendAction('hit'),
                s: () => bj.legalActions.includes('stand') && sendAction('stand'),
                d: () => bj.legalActions.includes('double') && sendAction('double'),
                p: () => bj.legalActions.includes('split') && sendAction('split'),
              }
            : {}),
          ...(playing && job && job.canHold && !job.youConfirmed
            ? {
                1: () => toggleHold(0),
                2: () => toggleHold(1),
                3: () => toggleHold(2),
                4: () => toggleHold(3),
                5: () => toggleHold(4),
              }
            : {}),
          space: () => {
            if (canReady) sendReady();
            else if (canDismissOver) dismissOverHold();
            else if (playing && job && job.canHold && !job.youConfirmed) confirmHolds();
          },
          enter: () => {
            if (canReady) sendReady();
            else if (canDismissOver) dismissOverHold();
            else if (playing && job && job.canHold && !job.youConfirmed) confirmHolds();
          },
        }
      : { escape: onExit },
    true,
  );

  // --- render --------------------------------------------------------------------

  const you = view?.you ?? 0;
  const settledNet = view && view.phase === 'settling' ? yourNet(view) : 0;
  const isWinNow =
    (view?.phase === 'settling' && (!bj || bjReveal?.resultsVisible) && settledNet > 0) ||
    (showOverPanel && view?.winner === you);

  const candleState: 'idle' | 'win' | 'alert' | 'offline' =
    isWinNow
      ? 'win'
      : status === 'connecting'
        ? 'alert'
        : status === 'closed' && view !== null
          ? 'offline'
          : 'idle';

  const subtitle = view
    ? view.phase === 'lobby'
      ? `ROOM ${view.roomId} · ${view.config.rounds} RD · ${GAME_LABEL[view.config.games]}`
      : `ROUND ${view.round}/${view.config.rounds} · HAND ${view.handInRound}/${HANDS_PER_ROUND} · ${
          view.game === 'jobj' ? 'JACKS OR BETTER' : 'BLACKJACK'
        }`
    : `DUPLICATE DECK · ${TOURNAMENT_BET} CR FIXED BET · BOTH PLAYERS WIN BANKROLL PRIZES`;

  const hostRoom = () => connect('host', { create: { rounds, games } });
  const joinRoom = () => {
    const code = joinCode.trim().toUpperCase();
    if (code.length !== 5) {
      setError('Room codes are 5 characters — check with the host.');
      return;
    }
    connect('guest', { room: code });
  };

  let deck: React.ReactNode = null;
  if (!view) {
    if (menu === 'choose') {
      deck = (
        <div className="bj-deck-actions">
          <button
            type="button"
            className="cab-btn cab-btn-hero cab-btn-deal"
            onClick={() => {
              sfx.click();
              setMenu('host');
            }}
          >
            <span className="cab-btn-hero-main">HOST ROOM</span>
          </button>
          <button
            type="button"
            className="cab-btn cab-btn-action cab-btn-gold"
            onClick={() => {
              sfx.click();
              setMenu('join');
            }}
          >
            <span className="cab-btn-label">JOIN WITH CODE</span>
          </button>
        </div>
      );
    } else if (menu === 'host') {
      deck = (
        <div className="bj-deck-actions">
          <button
            type="button"
            className="cab-btn cab-btn-action cab-btn-blue"
            onClick={() => {
              sfx.click();
              setMenu('choose');
            }}
          >
            <span className="cab-btn-label">← BACK</span>
          </button>
          <button
            type="button"
            className="cab-btn cab-btn-hero cab-btn-deal"
            onClick={hostRoom}
            disabled={status === 'connecting'}
          >
            <span className="cab-btn-hero-main">CREATE ROOM</span>
          </button>
        </div>
      );
    } else {
      deck = (
        <div className="bj-deck-actions">
          <button
            type="button"
            className="cab-btn cab-btn-action cab-btn-blue"
            onClick={() => {
              sfx.click();
              setMenu('choose');
            }}
          >
            <span className="cab-btn-label">← BACK</span>
          </button>
          <button
            type="button"
            className="cab-btn cab-btn-hero cab-btn-deal"
            onClick={joinRoom}
            disabled={status === 'connecting'}
          >
            <span className="cab-btn-hero-main">JOIN ROOM</span>
          </button>
        </div>
      );
    }
  } else if (view.phase === 'lobby') {
    const bothIn = view.players.every((p) => p.connected);
    deck = (
      <div className="bj-deck-actions">
        {view.you === 0 ? (
          <button
            type="button"
            className="cab-btn cab-btn-hero cab-btn-deal"
            disabled={!bothIn}
            onClick={startMatch}
          >
            <span className="cab-btn-hero-main">
              {bothIn ? 'START TOURNAMENT' : 'WAITING FOR PLAYER…'}
            </span>
          </button>
        ) : (
          <div className="mp-lobby-wait">WAITING FOR HOST TO START…</div>
        )}
      </div>
    );
  } else if (showBjBoard && bj && bjReveal) {
    deck = (
      <div className="bj-deck">
        {view.phase === 'playing' && (
          <div className="bj-deck-actions">
            {bj.legalActions.length > 0 ? (
              <>
                {bj.legalActions.includes('hit') && (
                  <button
                    type="button"
                    className="cab-btn cab-btn-action cab-btn-deal"
                    onClick={() => sendAction('hit')}
                  >
                    <span className="cab-btn-label">HIT</span>
                    <span className="keycap cab-btn-key">H</span>
                  </button>
                )}
                {bj.legalActions.includes('stand') && (
                  <button
                    type="button"
                    className="cab-btn cab-btn-action cab-btn-blue"
                    onClick={() => sendAction('stand')}
                  >
                    <span className="cab-btn-label">STAND</span>
                    <span className="keycap cab-btn-key">S</span>
                  </button>
                )}
                {bj.legalActions.includes('double') && (
                  <button
                    type="button"
                    className="cab-btn cab-btn-action cab-btn-gold"
                    onClick={() => sendAction('double')}
                  >
                    <span className="cab-btn-label">DOUBLE</span>
                    <span className="keycap cab-btn-key">D</span>
                  </button>
                )}
                {bj.legalActions.includes('split') && (
                  <button
                    type="button"
                    className="cab-btn cab-btn-action cab-btn-violet"
                    onClick={() => sendAction('split')}
                  >
                    <span className="cab-btn-label">SPLIT</span>
                    <span className="keycap cab-btn-key">P</span>
                  </button>
                )}
              </>
            ) : (
              <div className="mp-lobby-wait">
                WAITING FOR {view.players[1 - you].name.toUpperCase()}…
              </div>
            )}
          </div>
        )}
        {bj.settled && bjReveal.revealing && (
          <div className="mp-dealer-wait">
            {bjReveal.holeVisible ? 'DEALER DRAWING…' : "DEALER'S TURN…"}
          </div>
        )}
        {view.phase === 'settling' && bjReveal.resultsVisible && (
          <SettlePanel view={view} onReady={sendReady} />
        )}
        {view.phase === 'over' && bjReveal.resultsVisible && (
          <SettleOverPanel view={view} onContinue={dismissOverHold} />
        )}
      </div>
    );
  } else if (showJobBoard && job) {
    const activeHeld = localHolds ?? job.hands[you].held;
    const canHoldNow = view.phase === 'playing' && job.canHold && !job.youConfirmed;
    deck = (
      <div className="vp-deck">
        <div className="vp-hold-deck" role="group" aria-label="Tournament card hold buttons">
          {[0, 1, 2, 3, 4].map((i) => {
            const isHeld = activeHeld[i];
            return (
              <button
                key={i}
                type="button"
                className={`cab-btn cab-btn-hold${isHeld ? ' cab-btn-hold-on' : ''}${
                  canHoldNow ? ' cab-btn-hold-ready' : ''
                }`}
                disabled={!canHoldNow}
                onClick={() => toggleHold(i)}
              >
                <span className="cab-btn-label">{isHeld ? 'HELD' : 'HOLD'}</span>
                <span className="keycap cab-btn-key">{i + 1}</span>
              </button>
            );
          })}
        </div>
        <div className="bj-deck-actions">
          {view.phase === 'playing' &&
            (!job.youConfirmed ? (
              <button
                type="button"
                className="cab-btn cab-btn-hero cab-btn-deal"
                onClick={confirmHolds}
              >
                <span className="cab-btn-hero-main">CONFIRM HOLDS</span>
                <span className="keycap cab-btn-key">SPACE</span>
              </button>
            ) : (
              <div className="mp-lobby-wait">
                {job.oppConfirmed
                  ? 'SETTLING…'
                  : `WAITING FOR ${view.players[1 - you].name.toUpperCase()}…`}
              </div>
            ))}
          {view.phase === 'settling' && <SettlePanel view={view} onReady={sendReady} />}
        </div>
      </div>
    );
  } else if (showOverPanel) {
    deck = (
      <div className="bj-deck-actions">
        {view.you === 0 ? (
          <button type="button" className="cab-btn cab-btn-hero cab-btn-deal" onClick={startMatch}>
            <span className="cab-btn-hero-main">PLAY AGAIN</span>
          </button>
        ) : (
          <div className="mp-lobby-wait">WAITING FOR HOST TO RESTART…</div>
        )}
      </div>
    );
  }

  return (
    <div className="table-page mp-page">
      <CasinoMachine
        variant="mp"
        title="2P LINKED TOURNAMENT"
        subtitle={subtitle}
        onExit={onExit}
        winActive={Boolean(isWinNow)}
        candleState={candleState}
        screenName={screenName}
        machineSerial="BCC-LINK-2P"
        extraHeaderRight={
          view ? (
            <div className="mp-topbar-info">
              <span className="mp-room-chip" title="Room code">
                {view.roomId}
              </span>
              <span className={`mp-status mp-status-${status}`}>
                {status === 'open' ? '● LIVE' : status === 'connecting' ? '◌ LINK' : '○ OFF'}
              </span>
            </div>
          ) : undefined
        }
        headerStrip={
          view ? <PlayerStrip view={view} creditOverrides={creditOverrides} /> : undefined
        }
        meters={
          view && view.phase !== 'lobby'
            ? {
                win: Math.max(0, settledNet),
                winLabel: 'HAND',
                bet: TOURNAMENT_BET,
                betLabel: 'BET',
                credits: creditOverrides ? creditOverrides[you] : view.players[you].credits,
                creditsLabel: 'STACK',
                rightSlot: (
                  <div className="mp-led-round">
                    RD {view.round}/{view.config.rounds} · H{view.handInRound}/{HANDS_PER_ROUND}
                  </div>
                ),
              }
            : undefined
        }
        deck={deck}
        footnote={
          <span>
            fixed bet {TOURNAMENT_BET} cr/hand · each player starts with {TOURNAMENT_START_CREDITS}{' '}
            cr · duplicated deck per hand — pure fair skill test
          </span>
        }
      >
        {(error || oppNote) && (
          <div
            className="mp-banner"
            onClick={() => {
              setError(null);
              setOppNote(null);
            }}
          >
            {error ?? oppNote}
          </div>
        )}

        {!view && (
          <MenuScreen
            menu={menu}
            name={name}
            setName={setName}
            joinCode={joinCode}
            setJoinCode={setJoinCode}
            rounds={rounds}
            setRounds={setRounds}
            games={games}
            setGames={setGames}
            status={status}
            onHost={hostRoom}
            onJoin={joinRoom}
          />
        )}

        {view && view.phase === 'lobby' && (
          <LobbyPanel view={view} onCopy={copy} copied={copied} />
        )}

        {showBjBoard && bj && bjReveal && <BjBoard view={view} reveal={bjReveal} handKey={handKey} />}

        {showJobBoard && job && (
          <JobBoard
            view={view}
            held={localHolds ?? job.hands[you].held}
            handKey={handKey}
            onToggle={toggleHold}
          />
        )}

        {showOverPanel && <OverPanel view={view} />}
      </CasinoMachine>
    </div>
  );
}

/** Net credits earned on the just-settled hand (for sound cues & banner). */
function yourNet(view: MatchView): number {
  if (view.bj) {
    return view.bj.hands[view.you].reduce((s, h) => s + (h.net ?? 0), 0);
  }
  if (view.job) return view.job.hands[view.you].net ?? 0;
  return 0;
}

function playBjOutcomeSfx(
  view: MatchView | null,
  celebrate?: (tier: WinTier, title: string, amountText?: string) => void,
): void {
  if (!view?.bj) return;
  const hands = view.bj.hands[view.you];
  const results = hands.map((h) => h.result);
  const has21Win = hands.some((h) => h.result === 'win' && h.total === 21);
  const net = yourNet(view);
  if (results.includes('blackjack')) {
    sfx.blackjack();
    celebrate?.('big', 'NATURAL BLACKJACK · 3:1!', `+${fmt(net)} CR`);
  } else if (has21Win && net > 0) {
    sfx.blackjack21();
    celebrate?.('medium', '21! PAYS 2:1!', `+${fmt(net)} CR`);
  } else if (net > 0) {
    sfx.blackjackWin();
  } else if (net === 0) {
    sfx.push();
  } else if (results.every((r) => r === 'bust')) {
    sfx.bust();
  } else {
    sfx.lose();
  }
}

// --- menu -------------------------------------------------------------------------

function MenuScreen(props: {
  menu: Menu;
  name: string;
  setName: (s: string) => void;
  joinCode: string;
  setJoinCode: (s: string) => void;
  rounds: number;
  setRounds: (n: number) => void;
  games: GameSel;
  setGames: (g: GameSel) => void;
  status: ConnStatus;
  onHost: () => void;
  onJoin: () => void;
}) {
  const { menu, name, setName, joinCode, setJoinCode, rounds, setRounds, games, setGames, status, onHost, onJoin } = props;
  return (
    <div className="mp-menu">
      <div className="mp-menu-title">TWO-PLAYER TOURNAMENT</div>
      <div className="mp-menu-sub">
        duplicate deck · fixed {TOURNAMENT_BET} cr bets · {TOURNAMENT_START_CREDITS} cr each · both
        players earn bankroll prizes!
      </div>
      <div className="mp-prize-preview">
        🏆 WINNER: <b>+{fmt(rounds * TOURNAMENT_WIN_PRIZE_PER_ROUND)} CR</b> · 🎁 RUNNER-UP (50%):{' '}
        <b>+{fmt(Math.round(rounds * TOURNAMENT_WIN_PRIZE_PER_ROUND * TOURNAMENT_LOSE_PRIZE_RATIO))} CR</b>{' '}
        added straight to your bankroll!
      </div>

      {menu === 'choose' && (
        <div className="mp-menu-hint">
          Select <b>HOST ROOM</b> or <b>JOIN WITH CODE</b> on the console below to begin.
        </div>
      )}

      {menu === 'host' && (
        <div className="mp-form">
          <label>
            your name
            <input value={name} maxLength={24} placeholder="Host"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') onHost(); }} />
          </label>
          <label>
            rounds (40 hands each)
            <div className="mp-choice-row">
              {[1, 3, 5, 10].map((n) => (
                <button key={n} className={`btn btn-small${rounds === n ? ' btn-primary' : ''}`}
                  onClick={() => { sfx.click(); setRounds(n); }}>
                  {n}
                </button>
              ))}
            </div>
          </label>
          <label>
            games
            <div className="mp-choice-row">
              {(
                [
                  ['bj', 'BLACKJACK'],
                  ['jobj', 'JACKS OR BETTER'],
                  ['both', 'BOTH (20+20)'],
                ] as [GameSel, string][]
              ).map(([g, label]) => (
                <button key={g} className={`btn btn-small${games === g ? ' btn-primary' : ''}`}
                  onClick={() => { sfx.click(); setGames(g); }}>
                  {label}
                </button>
              ))}
            </div>
          </label>
          <div className="mp-menu-hint">{GAME_LABEL[games]} · {rounds} round{rounds > 1 ? 's' : ''}</div>
        </div>
      )}

      {menu === 'join' && (
        <div className="mp-form">
          <label>
            your name
            <input value={name} maxLength={24} placeholder="Guest"
              onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            room code
            <input value={joinCode} maxLength={5} placeholder="ABCDE"
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              onKeyDown={(e) => { if (e.key === 'Enter') onJoin(); }} />
          </label>
        </div>
      )}

      {status === 'closed' && menu !== 'choose' && (
        <div className="mp-menu-hint">connection lost — tweak and try again</div>
      )}
    </div>
  );
}

// --- shared bits --------------------------------------------------------------------

function PlayerStrip({
  view,
  creditOverrides,
}: {
  view: MatchView;
  creditOverrides?: [number, number] | null;
}) {
  return (
    <div className="mp-players">
      {view.players.map((p, i) => (
        <div key={i} className={`mp-player-chip${p.isYou ? ' mp-player-you' : ''}${p.connected ? '' : ' mp-player-off'}`}>
          <span className="mp-player-name">{p.name}{p.isYou ? ' (you)' : ''}</span>
          <span className="mp-player-credits">{fmt(creditOverrides ? creditOverrides[i] : p.credits)} CR</span>
          <span className="mp-player-dot" title={p.connected ? 'connected' : 'disconnected'}>
            {p.connected ? '●' : '○'}
          </span>
        </div>
      ))}
    </div>
  );
}

// --- lobby -----------------------------------------------------------------------------

function LobbyPanel({
  view,
  onCopy,
  copied,
}: {
  view: MatchView;
  onCopy: (text: string) => void;
  copied: boolean;
}) {
  const shareUrl = `${location.origin}${location.pathname}?t=${view.roomId}`;
  return (
    <div className="mp-lobby">
      <div className="mp-lobby-code">
        <div className="mp-lobby-code-label">ROOM CODE</div>
        <div className="mp-lobby-code-value">{view.roomId}</div>
        <div className="mp-lobby-code-actions">
          <button className="btn btn-small" onClick={() => onCopy(view.roomId)}>
            {copied ? 'copied!' : 'copy code'}
          </button>
          <button className="btn btn-small" onClick={() => onCopy(shareUrl)}>
            copy invite link
          </button>
        </div>
      </div>
      <div className="mp-lobby-settings">
        {view.config.rounds} round{view.config.rounds > 1 ? 's' : ''} · {GAME_LABEL[view.config.games]} ·{' '}
        {HANDS_PER_ROUND} hands per round · {TOURNAMENT_BET} cr per hand
      </div>
      <div className="mp-prize-preview">
        🏆 BANKROLL PRIZES: Winner +{fmt(view.config.rounds * TOURNAMENT_WIN_PRIZE_PER_ROUND)} CR ·
        Runner-up +{fmt(Math.round(view.config.rounds * TOURNAMENT_WIN_PRIZE_PER_ROUND * TOURNAMENT_LOSE_PRIZE_RATIO))} CR
      </div>
    </div>
  );
}

// --- blackjack ---------------------------------------------------------------------------

function BjBoard({
  view,
  reveal,
  handKey,
}: {
  view: MatchView;
  reveal: DealerRevealView;
  handKey: string;
}) {
  const bj = view.bj!;
  const you = view.you;
  const settled = bj.settled;
  const moreDraws = reveal.visibleDrawn.length < bj.dealerDrawn.length;
  const dealerActLabel = !reveal.revealing
    ? ''
    : !reveal.holeVisible
      ? ' — TO ACT'
      : moreDraws
        ? ' — DRAWING'
        : '';

  const dealerTotalText = reveal.holeVisible
    ? `${reveal.dealerTotal}${reveal.dealerSoft && reveal.revealing && moreDraws ? ' (soft)' : ''}${
        reveal.dealerBust ? ' — BUST' : reveal.dealerBJ ? ' — BLACKJACK' : ''
      }`
    : `${reveal.dealerTotal}+`;

  const message =
    settled && reveal.resultsVisible && view.phase === 'over'
      ? reveal.dealerBJ
        ? 'Dealer blackjack — match over'
        : reveal.dealerBust
          ? `Dealer busts with ${reveal.dealerTotal} — match over`
          : `Dealer stands on ${reveal.dealerTotal} — match over`
      : reveal.message ??
        (!bj.done[you] ? 'your move' : `waiting for ${view.players[1 - you].name}…`);

  return (
    <div className="felt mp-felt">
      <div className="felt-arc">
        <div className="felt-rule">
          NATURAL BLACKJACK PAYS 3:1 · ANY 21 PAYS 2:1 · PLAYER WINS 21 PUSHES
        </div>
      </div>
      <div className={`dealer-area mp-dealer${reveal.revealing ? ' hand-active' : ''}`}>
        <div className="seat-label">DEALER{dealerActLabel}</div>
        <div className="cards-row">
          <CardView key={`up-${handKey}`} card={bj.dealerUp} dealt />
          {reveal.holeVisible && bj.dealerHole !== null ? (
            <CardView key={`hole-up-${handKey}`} card={bj.dealerHole} flipped />
          ) : (
            <CardView key={`hole-down-${handKey}`} faceDown dealt />
          )}
          {reveal.visibleDrawn.map((c, i) => (
            <CardView key={`drawn-${handKey}-${i}`} card={c} dealt />
          ))}
        </div>
        <div className="hand-total">{dealerTotalText}</div>
      </div>

      <div className="players-area">
        {[0, 1].map((p) => (
          <div key={p} className={`player-hand${!settled && p === you && !bj.done[you] ? ' hand-active' : ''}`}>
            <div className="seat-label">
              {view.players[p].name}
              {!settled && (bj.done[p] ? ' — DONE' : p === you ? ' — TO ACT' : ' — THINKING')}
            </div>
            {bj.hands[p].map((h, hi) => (
              <div
                key={hi}
                className={`mp-bj-hand${
                  !settled && p === you && !bj.done[you] && bj.hands[p].length > 1 && hi === bj.activeHand
                    ? ' mp-bj-hand-active'
                    : ''
                }`}
              >
                <div className="cards-row">
                  {h.hidden
                    ? Array.from({ length: h.cardCount }, (_, i) => (
                        <CardView key={`h-${handKey}-${p}-${hi}-${i}`} faceDown dealt />
                      ))
                    : h.cards.map((c, i) => (
                        <CardView
                          key={`c-${handKey}-${p}-${hi}-${i}-${c}`}
                          card={c}
                          dealt={p === you}
                          flipped={p !== you}
                        />
                      ))}
                </div>
                <div className="hand-meta">
                  <span className="hand-bet">{h.bet} cr</span>
                  {!h.hidden && h.total !== null && (
                    <span className="hand-total">
                      {h.total}
                      {h.soft ? ' (soft)' : ''}
                    </span>
                  )}
                  {reveal.resultsVisible && h.result && (
                    <span className={`hand-result ${BJ_RESULT_CLASS[h.result]}`}>
                      {h.result}
                      {h.net !== null && h.net !== 0 ? ` ${h.net > 0 ? '+' : ''}${h.net}` : ''}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>

      <div className="crt-status-bar">{message}</div>
    </div>
  );
}

// --- jacks or better ------------------------------------------------------------------------

function JobBoard({
  view,
  held,
  handKey,
  onToggle,
}: {
  view: MatchView;
  held: boolean[];
  handKey: string;
  onToggle: (i: number) => void;
}) {
  const job = view.job!;
  const you = view.you;
  const settled = job.settled;
  const opp = (1 - you) as 0 | 1;
  const dealtCls =
    !settled && !job.hands[you].hidden && job.hands[you].cards.length === 5
      ? classify(job.hands[you].cards)
      : null;
  const dealtPayingLabel =
    dealtCls && dealtCls.hand !== 'highCard' ? HAND_LABEL[dealtCls.hand].toUpperCase() : null;

  const row = (p: 0 | 1, top: boolean) => {
    const h = job.hands[p];
    const isYou = p === you;
    return (
      <div className={`mp-job-row${top ? ' mp-job-top' : ''}`}>
        <div className="seat-label">
          {view.players[p].name}
          {settled && h.result ? ` — ${HAND_LABEL[h.result]}` : ''}
          {!settled && job.oppConfirmed && !isYou ? ' — CONFIRMED' : ''}
          {!settled && isYou && job.youConfirmed ? ' — CONFIRMED' : ''}
        </div>
        <div className="cards-row vp-cards">
          {h.hidden
            ? Array.from({ length: h.cardCount }, (_, i) => (
                <div key={`h-${handKey}-${p}-${i}`} className="vp-slot">
                  <CardView faceDown dealt />
                </div>
              ))
            : h.cards.map((c, i) => (
                <button
                  key={`c-${handKey}-${p}-${i}-${c}`}
                  type="button"
                  className={`vp-slot${isYou && held[i] ? ' vp-held' : ''}`}
                  disabled={isYou ? !job.canHold || job.youConfirmed : true}
                  onClick={() => isYou && onToggle(i)}
                  title={isYou ? `hold card ${i + 1}` : undefined}
                >
                  {isYou && (
                    <span className={`vp-hold-pill${held[i] ? ' vp-hold-pill-on' : ''}`}>
                      {held[i] ? 'HELD' : 'HOLD'}
                    </span>
                  )}
                  <CardView card={c} dealt={isYou} flipped={!isYou} />
                </button>
              ))}
        </div>
        <div className="hand-meta">
          <span className="hand-bet">{TOURNAMENT_BET} cr</span>
          {settled && h.result && (
            <span className={`hand-result ${h.net !== null && h.net > 0 ? 'res-win' : h.net === 0 ? 'res-push' : 'res-lose'}`}>
              {h.result === 'highCard' && (h.net ?? 0) === 0 ? 'no pair' : HAND_LABEL[h.result]}
              {h.payout !== null ? ` · pays ${h.payout}` : ''}
              {h.net !== null ? ` · ${h.net > 0 ? '+' : ''}${h.net}` : ''}
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="felt mp-felt">
      {row(opp, true)}
      <div className="felt-rule">
        JACKS OR BETTER · 12/9/5/4/3 BOOSTED PAY TABLE · DUPLICATE DECK
      </div>
      {row(you, false)}

      <div className="crt-status-bar">
        {settled
          ? 'HAND SETTLED — PRESS READY FOR NEXT HAND'
          : job.youConfirmed
            ? job.oppConfirmed
              ? 'SETTLING…'
              : `WAITING FOR ${view.players[opp].name.toUpperCase()} TO CONFIRM…`
            : dealtPayingLabel
              ? `DEALT ${dealtPayingLabel} — AUTO-HELD · ADJUST HOLDS OR CONFIRM`
              : 'CLICK CARDS OR PRESS HOLD 1–5, THEN CONFIRM HOLDS'}
      </div>
    </div>
  );
}

// --- settlement / game over -------------------------------------------------------------------

function SettlePanel({ view, onReady }: { view: MatchView; onReady: () => void }) {
  const net = yourNet(view);
  return (
    <div className="mp-settle">
      <div className={`mp-settle-net ${net > 0 ? 'mp-settle-win' : net < 0 ? 'mp-settle-loss' : ''}`}>
        {net > 0 ? `YOU WIN ${net} CR` : net < 0 ? `YOU LOSE ${-net} CR` : 'PUSH'}
      </div>
      {view.youReady ? (
        <div className="mp-lobby-wait">
          {view.oppReady ? 'DEALING…' : `WAITING FOR ${view.players[1 - view.you].name.toUpperCase()}…`}
        </div>
      ) : (
        <button type="button" className="cab-btn cab-btn-hero cab-btn-deal" onClick={onReady}>
          <span className="cab-btn-hero-main">READY</span>
          <span className="keycap cab-btn-key">SPACE</span>
        </button>
      )}
    </div>
  );
}

function SettleOverPanel({ view, onContinue }: { view: MatchView; onContinue: () => void }) {
  const net = yourNet(view);
  return (
    <div className="mp-settle">
      <div className={`mp-settle-net ${net > 0 ? 'mp-settle-win' : net < 0 ? 'mp-settle-loss' : ''}`}>
        {net > 0 ? `YOU WIN ${net} CR` : net < 0 ? `YOU LOSE ${-net} CR` : 'PUSH'}
      </div>
      <button type="button" className="cab-btn cab-btn-hero cab-btn-deal" onClick={onContinue}>
        <span className="cab-btn-hero-main">FINAL RESULTS</span>
        <span className="keycap cab-btn-key">SPACE</span>
      </button>
    </div>
  );
}

function OverPanel({ view }: { view: MatchView }) {
  const you = view.you;
  const draw = view.winner === null;
  const youWon = view.winner === you;
  const myReward = view.rewards ? view.rewards[you] : 0;
  return (
    <div className="mp-over">
      <div className={`mp-over-title ${draw ? '' : youWon ? 'mp-settle-win' : 'mp-settle-loss'}`}>
        {draw ? 'DRAW' : youWon ? '🏆 YOU WIN THE TOURNAMENT!' : `${view.players[view.winner!].name} WINS`}
      </div>
      {view.winReason && <div className="mp-over-reason">{view.winReason}</div>}
      {myReward > 0 && (
        <div className={`mp-over-payout${youWon ? ' mp-over-payout-win' : ''}`}>
          <div className="mp-over-payout-label">
            {draw
              ? '🤝 BENEVOLENCE SPLIT PRIZE CREDITED'
              : youWon
                ? '🏆 CHAMPION BANKROLL PRIZE CREDITED'
                : '🎁 50% RUNNER-UP BENEVOLENCE PAYOUT CREDITED'}
          </div>
          <div className="mp-over-payout-amt">+{fmt(myReward)} CR ADDED TO YOUR BANKROLL!</div>
        </div>
      )}
      <div className="mp-over-scores">
        {view.players.map((p, i) => (
          <div key={i} className="mp-over-score">
            <span>{p.name}</span>
            <b>
              {fmt(p.credits)} CR
              {view.rewards && view.rewards[i] > 0 ? ` (+${fmt(view.rewards[i])} prize)` : ''}
            </b>
          </div>
        ))}
      </div>
    </div>
  );
}
