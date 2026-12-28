/**
 * Tournament — the two-player, shared-deck competition.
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
  TOURNAMENT_START_CREDITS,
} from '../net/protocol';
import { HandResult } from '../core/blackjack/types';
import { HandRank } from '../core/videopoker/types';
import CardView from './Card';
import useHotkeys from './useHotkeys';
import { fmt } from './persist';
import { sfx } from './sfx';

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
  initialRoom,
  onExit,
}: {
  /** Room code from the URL (?t=CODE) — auto-joins as guest. */
  initialRoom?: string;
  onExit: () => void;
}) {
  const [status, setStatus] = useState<ConnStatus>('idle');
  const [view, setView] = useState<MatchView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [oppNote, setOppNote] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu>(initialRoom ? 'join' : 'choose');
  const [name, setName] = useState('');
  const [joinCode, setJoinCode] = useState((initialRoom ?? '').toUpperCase());
  const [rounds, setRounds] = useState(3);
  const [games, setGames] = useState<GameSel>('both');
  const [localHolds, setLocalHolds] = useState<boolean[] | null>(null);
  const [copied, setCopied] = useState(false);

  const clientRef = useRef<TournamentClient | null>(null);
  const nameRef = useRef(name);
  nameRef.current = name;

  function connect(role: 'host' | 'guest', extra: { room?: string; create?: CreateMatch }) {
    const c = clientRef.current;
    if (!c) return;
    setError(null);
    c.connect({
      role,
      name: nameRef.current.trim() || (role === 'host' ? 'Host' : 'Guest'),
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
          setView(msg.view);
          if (msg.t === 'welcome') setError(null);
        } else if (msg.t === 'error') {
          if (msg.code === 'no-room' || msg.code === 'seat-taken') {
            // Unjoinable — drop back to the menu with the reason.
            client.disconnect();
            setView(null);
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

  // Sound cues on hand transitions.
  const lastKeyRef = useRef('');
  useEffect(() => {
    if (!view || view.phase === 'lobby' || view.phase === 'over') return;
    const key = handKey + ':' + view.phase;
    if (key === lastKeyRef.current) return;
    const prev = lastKeyRef.current;
    lastKeyRef.current = key;
    if (view.phase === 'playing' && !prev.endsWith(':playing')) sfx.deal();
    if (view.phase === 'settling' && prev.endsWith(':playing')) {
      const net = yourNet(view);
      if (net > 0) sfx.win();
      else if (net < 0) sfx.flip();
    }
  }, [view, handKey]);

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
    clientRef.current?.send({ t: 'holds', holds: next });
    sfx.click();
  }

  function confirmHolds() {
    if (!view?.job || !view.job.canHold || view.job.youConfirmed) return;
    const held = localHolds ?? view.job.hands[view.you].held;
    clientRef.current?.send({ t: 'holds', holds: held });
    clientRef.current?.send({ t: 'ready' });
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

  function copy(text: string) {
    navigator.clipboard?.writeText(text).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      },
      () => undefined,
    );
  }

  // --- hotkeys -------------------------------------------------------------------

  const bj = view?.bj ?? null;
  const job = view?.job ?? null;
  const playing = view?.phase === 'playing';
  const myTurnBJ = playing && bj !== null && bj.turn === (view?.you ?? 0);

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
          ...(job && job.canHold && !job.youConfirmed
            ? {
                1: () => toggleHold(0),
                2: () => toggleHold(1),
                3: () => toggleHold(2),
                4: () => toggleHold(3),
                5: () => toggleHold(4),
              }
            : {}),
          space: () => {
            if (view.phase === 'settling') sendReady();
            else if (job && job.canHold && !job.youConfirmed) confirmHolds();
          },
          enter: () => {
            if (view.phase === 'settling') sendReady();
            else if (job && job.canHold && !job.youConfirmed) confirmHolds();
          },
        }
      : { escape: onExit },
    true,
  );

  // --- render --------------------------------------------------------------------

  const you = view?.you ?? 0;

  return (
    <div className="table-page mp-page">
      <div className="table-topbar">
        <button className="btn btn-ghost" onClick={onExit}>
          ← FLOOR
        </button>
        <div className="machine-name">TOURNAMENT</div>
        {view && (
          <div className="mp-topbar-info">
            <span className="mp-room-chip" title="Room code">
              ROOM {view.roomId}
            </span>
            {view.phase !== 'lobby' && (
              <span className="mp-round-chip">
                ROUND {view.round}/{view.config.rounds} · HAND {view.handInRound}/{HANDS_PER_ROUND} ·{' '}
                {view.game === 'jobj' ? 'JACKS OR BETTER' : 'BLACKJACK'}
              </span>
            )}
            <span className={`mp-status mp-status-${status}`}>
              {status === 'open' ? '● online' : status === 'connecting' ? '◌ connecting…' : '○ offline'}
            </span>
          </div>
        )}
      </div>

      {(error || oppNote) && (
        <div className="mp-banner" onClick={() => { setError(null); setOppNote(null); }}>
          {error ?? oppNote}
        </div>
      )}

      {!view && <MenuScreen menu={menu} setMenu={setMenu} name={name} setName={setName}
        joinCode={joinCode} setJoinCode={setJoinCode} rounds={rounds} setRounds={setRounds}
        games={games} setGames={setGames} status={status}
        onHost={() => connect('host', { create: { rounds, games } })}
        onJoin={() => {
          const code = joinCode.trim().toUpperCase();
          if (code.length !== 5) {
            setError('Room codes are 5 characters — check with the host.');
            return;
          }
          connect('guest', { room: code });
        }}
      />}

      {view && (
        <>
          <PlayerStrip view={view} />

          {view.phase === 'lobby' && <LobbyPanel view={view} onStart={startMatch} onCopy={copy} copied={copied} />}

          {view.phase === 'playing' && bj && <BjBoard view={view} onAct={sendAction} />}
          {view.phase === 'playing' && job && (
            <JobBoard view={view} held={localHolds ?? job.hands[you].held} onToggle={toggleHold}
              onConfirm={confirmHolds} />
          )}

          {view.phase === 'settling' && (
            <SettlePanel view={view} onReady={sendReady} />
          )}

          {view.phase === 'over' && <OverPanel view={view} onRestart={startMatch} />}
        </>
      )}

      <div className="mp-footnote">
        fixed bet {TOURNAMENT_BET} cr/hand · each player starts with {TOURNAMENT_START_CREDITS} cr ·
        one shared deck per hand — pure fair race
      </div>
    </div>
  );
}

/** Net credits earned on the just-settled hand (for sound cues). */
function yourNet(view: MatchView): number {
  if (view.bj) {
    return view.bj.hands[view.you].reduce((s, h) => s + (h.net ?? 0), 0);
  }
  if (view.job) return view.job.hands[view.you].net ?? 0;
  return 0;
}

// --- menu -------------------------------------------------------------------------

function MenuScreen(props: {
  menu: Menu;
  setMenu: (m: Menu) => void;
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
  const { menu, setMenu, name, setName, joinCode, setJoinCode, rounds, setRounds, games, setGames, status, onHost, onJoin } = props;
  return (
    <div className="mp-menu">
      <div className="mp-menu-title">TWO-PLAYER TOURNAMENT</div>
      <div className="mp-menu-sub">
        shared deck · fixed {TOURNAMENT_BET} cr bets · {TOURNAMENT_START_CREDITS} cr each · most credits wins
      </div>

      {menu === 'choose' && (
        <div className="mp-menu-buttons">
          <button className="btn btn-primary btn-big" onClick={() => { sfx.click(); setMenu('host'); }}>
            HOST A ROOM
          </button>
          <button className="btn btn-big" onClick={() => { sfx.click(); setMenu('join'); }}>
            JOIN WITH A CODE
          </button>
        </div>
      )}

      {menu === 'host' && (
        <div className="mp-form">
          <label>
            your name
            <input value={name} maxLength={24} placeholder="Host"
              onChange={(e) => setName(e.target.value)} />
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
          <div className="mp-form-buttons">
            <button className="btn btn-ghost" onClick={() => { sfx.click(); setMenu('choose'); }}>← back</button>
            <button className="btn btn-primary btn-big" onClick={onHost} disabled={status === 'connecting'}>
              CREATE ROOM
            </button>
          </div>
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
          <div className="mp-form-buttons">
            <button className="btn btn-ghost" onClick={() => { sfx.click(); setMenu('choose'); }}>← back</button>
            <button className="btn btn-primary btn-big" onClick={onJoin} disabled={status === 'connecting'}>
              JOIN ROOM
            </button>
          </div>
        </div>
      )}

      {status === 'closed' && menu !== 'choose' && (
        <div className="mp-menu-hint">connection lost — tweak and try again</div>
      )}
    </div>
  );
}

// --- shared bits --------------------------------------------------------------------

function PlayerStrip({ view }: { view: MatchView }) {
  return (
    <div className="mp-players">
      {view.players.map((p, i) => (
        <div key={i} className={`mp-player-chip${p.isYou ? ' mp-player-you' : ''}${p.connected ? '' : ' mp-player-off'}`}>
          <span className="mp-player-name">{p.name}{p.isYou ? ' (you)' : ''}</span>
          <span className="mp-player-credits">{fmt(p.credits)} CR</span>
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
  onStart,
  onCopy,
  copied,
}: {
  view: MatchView;
  onStart: () => void;
  onCopy: (text: string) => void;
  copied: boolean;
}) {
  const host = view.you === 0;
  const bothIn = view.players.every((p) => p.connected);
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
      {host ? (
        <button className="btn btn-primary btn-big" disabled={!bothIn} onClick={onStart}>
          {bothIn ? 'START TOURNAMENT' : 'WAITING FOR PLAYER…'}
        </button>
      ) : (
        <div className="mp-lobby-wait">waiting for the host to start…</div>
      )}
    </div>
  );
}

// --- blackjack ---------------------------------------------------------------------------

function BjBoard({
  view,
  onAct,
}: {
  view: MatchView;
  onAct: (a: 'hit' | 'stand' | 'double' | 'split') => void;
}) {
  const bj = view.bj!;
  const you = view.you;
  const settled = bj.settled;
  return (
    <div className="felt mp-felt">
      <div className="seat-label">DEALER{settled ? ` — ${bj.dealerTotal}` : ''}</div>
      <div className="cards-row">
        <CardView card={bj.dealerUp} dealt />
        <CardView card={bj.dealerHole ?? undefined} faceDown={bj.dealerHole === null} dealt />
        {bj.dealerDrawn.map((c, i) => (
          <CardView key={i} card={c} dealt />
        ))}
      </div>
      {!settled && <div className="hand-total">{bj.dealerTotal}+</div>}

      <div className="players-area">
        {[0, 1].map((p) => (
          <div key={p} className={`player-hand${bj.turn === p && !settled ? ' hand-active' : ''}`}>
            <div className="seat-label">
              {view.players[p].name}
              {bj.turn === p && !settled ? ' — TO ACT' : ''}
            </div>
            {bj.hands[p].map((h, hi) => (
              <div key={hi} className="mp-bj-hand">
                <div className="cards-row">
                  {h.hidden
                    ? Array.from({ length: h.cardCount }, (_, i) => (
                        <CardView key={i} faceDown dealt />
                      ))
                    : h.cards.map((c, i) => <CardView key={i} card={c} dealt />)}
                </div>
                <div className="hand-meta">
                  <span className="hand-bet">{h.bet} cr</span>
                  {!h.hidden && h.total !== null && (
                    <span className="hand-total">
                      {h.total}
                      {h.soft ? ' (soft)' : ''}
                    </span>
                  )}
                  {settled && h.result && (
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

      <div className="message-bar">
        {settled
          ? 'hand settled — press READY for the next one'
          : bj.turn === you
            ? 'your turn'
            : `${view.players[1 - you].name} is thinking…`}
      </div>

      <div className="action-controls">
        {bj.legalActions.includes('hit') && (
          <button className="btn btn-primary" onClick={() => onAct('hit')}>
            HIT <span className="keycap btn-key">H</span>
          </button>
        )}
        {bj.legalActions.includes('stand') && (
          <button className="btn" onClick={() => onAct('stand')}>
            STAND <span className="keycap btn-key">S</span>
          </button>
        )}
        {bj.legalActions.includes('double') && (
          <button className="btn" onClick={() => onAct('double')}>
            DOUBLE <span className="keycap btn-key">D</span>
          </button>
        )}
        {bj.legalActions.includes('split') && (
          <button className="btn" onClick={() => onAct('split')}>
            SPLIT <span className="keycap btn-key">P</span>
          </button>
        )}
      </div>
    </div>
  );
}

// --- jacks or better ------------------------------------------------------------------------

function JobBoard({
  view,
  held,
  onToggle,
  onConfirm,
}: {
  view: MatchView;
  held: boolean[];
  onToggle: (i: number) => void;
  onConfirm: () => void;
}) {
  const job = view.job!;
  const you = view.you;
  const settled = job.settled;
  const opp = (1 - you) as 0 | 1;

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
                <div key={i} className="vp-slot">
                  <CardView faceDown dealt />
                </div>
              ))
            : h.cards.map((c, i) => (
                <button
                  key={i}
                  className={`vp-slot${isYou && held[i] ? ' vp-held' : ''}`}
                  disabled={isYou ? !job.canHold || job.youConfirmed : true}
                  onClick={() => isYou && onToggle(i)}
                  title={isYou ? `hold card ${i + 1}` : undefined}
                >
                  <CardView card={c} dealt />
                  {isYou && (
                    <span className="vp-hold-label">{held[i] ? 'HELD' : `hold ${i + 1}`}</span>
                  )}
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
      <div className="felt-rule">JACKS OR BETTER · 12/9 PAY TABLE · SHARED DECK</div>
      {row(you, false)}

      <div className="message-bar">
        {settled
          ? 'hand settled — press READY for the next one'
          : job.youConfirmed
            ? job.oppConfirmed
              ? 'settling…'
              : `waiting for ${view.players[opp].name} to confirm…`
            : 'click cards (or keys 1–5) to hold, then confirm'}
      </div>

      <div className="action-controls">
        {!settled && !job.youConfirmed && (
          <button className="btn btn-primary" onClick={onConfirm}>
            CONFIRM HOLDS <span className="keycap btn-key">␣</span>
          </button>
        )}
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
          {view.oppReady ? 'dealing…' : `waiting for ${view.players[1 - view.you].name}…`}
        </div>
      ) : (
        <button className="btn btn-primary btn-big" onClick={onReady}>
          READY <span className="keycap btn-key">␣</span>
        </button>
      )}
    </div>
  );
}

function OverPanel({ view, onRestart }: { view: MatchView; onRestart: () => void }) {
  const you = view.you;
  const draw = view.winner === null;
  const youWon = view.winner === you;
  return (
    <div className="mp-over">
      <div className={`mp-over-title ${draw ? '' : youWon ? 'mp-settle-win' : 'mp-settle-loss'}`}>
        {draw ? 'DRAW' : youWon ? 'YOU WIN THE TOURNAMENT' : `${view.players[view.winner!].name} WINS`}
      </div>
      {view.winReason && <div className="mp-over-reason">{view.winReason}</div>}
      <div className="mp-over-scores">
        {view.players.map((p, i) => (
          <div key={i} className="mp-over-score">
            <span>{p.name}</span>
            <b>{fmt(p.credits)} CR</b>
          </div>
        ))}
      </div>
      {view.you === 0 ? (
        <button className="btn btn-primary btn-big" onClick={onRestart}>
          PLAY AGAIN
        </button>
      ) : (
        <div className="mp-lobby-wait">waiting for the host to restart…</div>
      )}
    </div>
  );
}