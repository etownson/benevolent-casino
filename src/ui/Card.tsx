/**
 * Luxury playing card — mirrored corners, court crowns, ornate ace emblem,
 * theme-responsive ornate BCC back, and winning-card golden highlight glow.
 */
import { Card as CardT } from '../core/cards';

const SUITS = ['♣', '♦', '♥', '♠'];
const RANKS = ['', '', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

export function rankOf(c: CardT): number {
  return (c >> 2) + 2;
}
export function suitOf(c: CardT): number {
  return c & 3;
}

export default function CardView({
  card,
  faceDown = false,
  dealt = false,
  flipped = false,
  small = false,
  highlight = false,
}: {
  card?: CardT;
  faceDown?: boolean;
  dealt?: boolean;
  flipped?: boolean;
  small?: boolean;
  highlight?: boolean;
}) {
  const anim = flipped ? ' flipped' : dealt ? ' dealt' : '';
  if (faceDown || card === undefined) {
    return (
      <div className={`pcard pcard-back${small ? ' pcard-small' : ''}${anim}`}>
        <div className="pcard-back-frame">
          <span className="pcard-back-emblem">♛</span>
        </div>
      </div>
    );
  }
  const r = rankOf(card);
  const s = suitOf(card);
  const red = s === 1 || s === 2;
  const isFace = r >= 11 && r <= 13;
  const isAce = r === 14;
  return (
    <div
      className={`pcard${red ? ' pcard-red' : ''}${small ? ' pcard-small' : ''}${
        highlight ? ' pcard-win' : ''
      }${anim}`}
    >
      <span className="pcard-corner pcard-corner-tl">
        <span className="pcard-rank">{RANKS[r]}</span>
        <span className="pcard-suit-sm">{SUITS[s]}</span>
      </span>

      <span className={`pcard-center${isAce ? ' pcard-center-ace' : isFace ? ' pcard-center-face' : ''}`}>
        {isFace && <span className="pcard-crown">♛</span>}
        <span className="pcard-pip">{SUITS[s]}</span>
      </span>

      <span className="pcard-corner pcard-corner-br" aria-hidden="true">
        <span className="pcard-rank">{RANKS[r]}</span>
        <span className="pcard-suit-sm">{SUITS[s]}</span>
      </span>
    </div>
  );
}
