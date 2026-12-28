/**
 * Card representation: 0..51.
 *   rank = (c >> 2) + 2   → 2..14 (11=J, 12=Q, 13=K, 14=A)
 *   suit = c & 3          → 0♣ 1♦ 2♥ 3♠ (display only; suits never affect play)
 * Matches the encoding used by the validation simulations.
 */
export type Card = number;

export const SUITS = ['c', 'd', 'h', 's'] as const;

export function rank(c: Card): number {
  return (c >> 2) + 2;
}

export function suit(c: Card): number {
  return c & 3;
}

export function freshDeck(): Card[] {
  return Array.from({ length: 52 }, (_, c) => c);
}

export function rankLabel(r: number): string {
  if (r <= 10) return String(r);
  return { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' }[r] ?? '?';
}

export function cardLabel(c: Card): string {
  return rankLabel(rank(c)) + SUITS[suit(c)];
}

/** Hi-Lo count value: 2-6 → +1, 7-9 → 0, 10/J/Q/K/A → −1. */
export function hiLoValue(c: Card): number {
  const r = rank(c);
  if (r >= 2 && r <= 6) return 1;
  if (r >= 7 && r <= 9) return 0;
  return -1;
}
