/**
 * Per-player view filtering — the security boundary of the tournament.
 *
 * The server is authoritative and the client is untrusted, so everything the
 * client receives is built *here*, from the authoritative state, with every
 * concealed card stripped out:
 *  - Blackjack: the dealer's hole card and the opponent's cards/totals stay
 *    hidden until the hand settles; your own cards are always visible.
 *  - JoB: the opponent's cards and hold choices stay hidden until settle;
 *    your own cards and holds are always visible.
 * Nothing else may read TBJState/TJOBState directly — the MatchView types in
 * src/net/protocol.ts are the only client-visible shape.
 */
import { Card } from '../../src/core/cards';
import { handValue } from '../../src/core/blackjack/engine';
import { BlackjackAction } from '../../src/core/blackjack/types';
import {
  HANDS_PER_ROUND,
  MatchView,
  PlayerView,
  ViewBJ,
  ViewBJHand,
  ViewJOB,
  ViewJOHand,
} from '../../src/net/protocol';
import { legalActionsBJ } from './bj';
import { MatchState, TBJState, TJOBState } from './types';

const NO_HOLD = [false, false, false, false, false];

export function viewFor(s: MatchState, role: 0 | 1): MatchView {
  const players = [0, 1].map((i) => {
    const p = s.players[i];
    return { name: p.name, credits: p.credits, connected: p.connected, isYou: i === role };
  }) as [PlayerView, PlayerView];

  let bj: ViewBJ | null = null;
  let job: ViewJOB | null = null;
  if (s.hand?.game === 'bj') bj = bjView(s.hand.state as TBJState, role, s.players[role].credits);
  if (s.hand?.game === 'jobj') {
    job = jobView(
      s.hand.state as TJOBState,
      role,
      s.players[role].holdsConfirmed,
      s.players[1 - role].holdsConfirmed,
    );
  }

  return {
    roomId: s.roomId,
    phase: s.phase,
    you: role,
    config: { rounds: s.config.rounds, games: s.config.games },
    round: s.round,
    handInRound: s.handInRound,
    handsPerRound: HANDS_PER_ROUND,
    game: s.hand ? s.hand.game : null,
    players,
    bj,
    job,
    winner: s.winner,
    winReason: s.winReason,
    youReady: s.players[role].ready,
    oppReady: s.players[1 - role].ready,
  };
}

function bjView(st: TBJState, role: 0 | 1, credits: number): ViewBJ {
  const settled = st.phase === 'settled';

  // Dealer: up card always; hole + draws only once settled. The pre-settle
  // "total" is just the up card's value (public information).
  const dealerCards: Card[] = [st.dealerUp, st.dealerHole, ...st.dealerDrawn];
  const dealerTotal = settled
    ? handValue({ cards: dealerCards }).total
    : handValue({ cards: [st.dealerUp] }).total;

  const hands = [0, 1].map((p) => {
    const mine = p === role;
    return st.hands[p].map((h) => {
      const reveal = mine || settled;
      const hv = handValue(h);
      const view: ViewBJHand = {
        cards: reveal ? [...h.cards] : [],
        hidden: !reveal,
        cardCount: h.cards.length,
        bet: h.bet,
        total: reveal ? hv.total : null,
        soft: reveal ? hv.soft : false,
        result: settled ? h.result : null,
        net: settled ? h.net : null,
      };
      return view;
    });
  }) as [ViewBJHand[], ViewBJHand[]];

  // Legal actions for the viewer, gated on credits exactly like the server's
  // action validation (so the UI never offers an action the server would refuse).
  let legalActions: BlackjackAction[] = [];
  if (st.phase === 'player' && st.turn === role) {
    const hand = st.hands[role][st.activeHand];
    legalActions = legalActionsBJ(st).filter((a) => {
      if (a !== 'double' && a !== 'split') return true;
      return !!hand && credits >= hand.bet;
    });
  }

  return {
    dealerUp: st.dealerUp,
    dealerHole: settled ? st.dealerHole : null,
    dealerDrawn: settled ? [...st.dealerDrawn] : [],
    dealerTotal,
    dealerBJ: settled && st.dealerBJ,
    hands,
    turn: st.turn,
    legalActions,
    settled,
  };
}

function jobView(
  st: TJOBState,
  role: 0 | 1,
  youConfirmed: boolean,
  oppConfirmed: boolean,
): ViewJOB {
  const settled = st.phase === 'settled';
  const hands = [0, 1].map((p) => {
    const mine = p === role;
    const reveal = mine || settled;
    const view: ViewJOHand = {
      cards: reveal ? [...st.hand[p]] : [],
      hidden: !reveal,
      cardCount: st.hand[p].length,
      held: reveal ? [...st.held[p]] : [...NO_HOLD],
      result: settled && st.results ? st.results[p].hand : null,
      payout: settled && st.results ? st.results[p].payout : null,
      net: settled && st.results ? st.results[p].net : null,
    };
    return view;
  }) as [ViewJOHand, ViewJOHand];

  return {
    hands,
    phase: st.phase,
    canHold: st.phase === 'holds',
    youConfirmed,
    oppConfirmed,
    settled,
  };
}
