/**
 * Hi-Lo running count tracker.
 * 2–6 → +1 · 7–9 → 0 · 10/J/Q/K/A → −1
 * Used by the count mirror easter egg and by counter-play sims.
 */
import { Card, hiLoValue } from '../cards';

export class HiLoCounter {
  running = 0;
  seen = 0;

  /** Feed a revealed card; returns the new running count. */
  add(card: Card): number {
    this.running += hiLoValue(card);
    this.seen++;
    return this.running;
  }

  /** True count = running / decks remaining (approximate, pre-penetration-shuffle). */
  trueCount(decksRemaining: number): number {
    return decksRemaining > 0 ? this.running / decksRemaining : this.running;
  }
}
