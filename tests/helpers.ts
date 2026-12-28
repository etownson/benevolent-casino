/** Shared test helpers. */
import { Card } from '../src/core/cards';

/** Encode rank (2..14) + suit (0♣ 1♦ 2♥ 3♠) into a card id 0..51. */
export const c = (r: number, s: number): Card => ((r - 2) << 2) | s;