/**
 * Diagnostic: measure fundamental blackjack frequencies + EV conventions from
 * the TS engine and cross-check against exact analytical values.
 *
 * Findings (200k hands, seed 777):
 *  - 3:2 control: EV −0.315%/hand — matches the published 2-deck S17 DAS LS
 *    peek house edge (≈ −0.3…−0.5%), so settlement/accounting is correct.
 *  - 2:1 launch rule: EV ≈ +1.95%/hand = control + 0.5 × P(player natural,
 *    dealer not) = +2.29pp exact (combinatorics: 256/5356 − both-natural push).
 *  - The planning-phase "+1.23%/hand" anchor does not reproduce under either
 *    per-initial-bet or per-wagered-unit convention; it was a design-sim
 *    artifact. The engine is the source of truth (see sim/verify.ts).
 */
import { mulberry32 } from '../src/core/rng';
import { makeState, startRound, playRoundAuto } from '../src/core/blackjack/engine';
import { basicStrategy } from '../src/core/blackjack/strategy';
import { BlackjackConfig, DEFAULT_BJ_CONFIG } from '../src/core/blackjack/types';

function runDetailed(n: number, seed: number, pays: number) {
  const rng = mulberry32(seed);
  const config: BlackjackConfig = { ...DEFAULT_BJ_CONFIG, blackjackPays: pays };
  const state = makeState(config, rng);
  let playerBJ = 0, dealerBJ = 0, bothBJ = 0, dealerBust = 0, playerBust = 0;
  let wins = 0, losses = 0, pushes = 0, surrenders = 0, splits = 0, doubles = 0;
  let totalNet = 0, totalWagered = 0, rounds = 0, handCount = 0;
  for (let i = 0; i < n; i++) {
    const r = startRound(state, 5, 0);
    if (r.playerBlackjack) playerBJ++;
    if (r.dealerBlackjack) dealerBJ++;
    if (r.playerBlackjack && r.dealerBlackjack) bothBJ++;
    const res = playRoundAuto(state, basicStrategy);
    totalNet += res.net;
    rounds++;
    handCount += res.hands;
    if (res.hands > 1) splits += res.hands - 1;
    // Count wagered units: initial bet per hand. (The extra unit from
    // doubles is not exposed by playRoundAuto; per-wagered-unit figure is
    // therefore a slight upper bound on wagered → slight lower bound on EV.)
    totalWagered += 5 * res.hands;
    // Classify outcomes from the settlement detail captured in lastEvent.
    const detail: string[] = (state as unknown as { lastEvent: { detail?: string[] } | null }).lastEvent?.detail ?? [];
    for (const d of detail) {
      if (d === 'dealer busts') dealerBust++;
      else if (d === 'bust') playerBust++;
      else if (d === 'win') wins++;
      else if (d === 'lose') losses++;
      else if (d === 'push' || d === 'push (both blackjack)') pushes++;
      else if (d === 'surrendered') surrenders++;
      else if (d === 'BLACKJACK!') wins++;
    }
  }
  const pct = (x: number) => ((x / rounds) * 100).toFixed(3) + '%';
  console.log(`N=${n.toLocaleString()}  BJ pays ${pays}:1`);
  console.log(`  rounds=${rounds.toLocaleString()}  hands=${handCount.toLocaleString()}  splits/round=${((splits / rounds) * 100).toFixed(2)}%`);
  console.log(`  playerBJ=${pct(playerBJ)}  (exact 2-deck: 4.780%)`);
  console.log(`  dealerBJ=${pct(dealerBJ)}  bothBJ=${pct(bothBJ)}  (exact both ≈ 0.20%)`);
  console.log(`  hand outcomes: win=${pct(wins)} lose=${pct(losses)} push=${pct(pushes)} bust=${pct(playerBust)} dealerBust=${pct(dealerBust)} surrender=${pct(surrenders)}`);
  console.log(`  EV per initial bet:   ${((totalNet / rounds / 5) * 100).toFixed(3)}%`);
  console.log(`  EV per wagered unit:  ${((totalNet / totalWagered) * 100).toFixed(3)}%  (wagered/round = ${(totalWagered / rounds / 5).toFixed(3)})`);
}

console.log('--- 3:2 control (published 2-deck S17 DAS LS peek baseline ≈ −0.3…−0.5%) ---');
runDetailed(200_000, 777, 1.5);
console.log('\n--- 2:1 launch rule (= control + 0.5 × P(natural, dealer not) ≈ +2.29pp) ---');
runDetailed(200_000, 777, 2);
