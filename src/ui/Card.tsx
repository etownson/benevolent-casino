/**
 * Playing card. Suits use ♠♥♦♣ glyphs, ranks A/2..10/J/Q/K.
 * Face-down cards show the house back pattern.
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
  small = false,
}: {
  card?: CardT;
  faceDown?: boolean;
  dealt?: boolean;
  small?: boolean;
}) {
  if (faceDown || card === undefined) {
    return <div className={`pcard pcard-back${small ? ' pcard-small' : ''}${dealt ? ' dealt' : ''}`} />;
  }
  const r = rankOf(card);
  const s = suitOf(card);
  const red = s === 1 || s === 2;
  return (
    <div
      className={`pcard${red ? ' pcard-red' : ''}${small ? ' pcard-small' : ''}${dealt ? ' dealt' : ''}`}
    >
      <span className="pcard-corner">
        {RANKS[r]}
        <br />
        {SUITS[s]}
      </span>
      <span className="pcard-pip">{SUITS[s]}</span>
    </div>
  );
}