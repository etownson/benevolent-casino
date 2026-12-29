/**
 * Pin generator — runs the exact scenarios the vitest suite pins and prints
 * the deterministic values to paste into tests/*.test.ts.
 *
 * Every scenario is fully deterministic (seeded mulberry32, fixed N, integer
 * credit arithmetic), so the printed numbers reproduce exactly on any machine.
 */
import { mulberry32 } from '../src/core/rng';
import { JOB_BENEVOLENT, JOB_9_6, PayTable } from '../src/core/videopoker/types';
import { makeState as makeVpState, playHandAuto } from '../src/core/videopoker/engine';
import { recommendHolds } from '../src/core/videopoker/strategy';
import { makeState as makeBjState, startRound, playRoundAuto, legalActions } from '../src/core/blackjack/engine';
import { basicStrategy } from '../src/core/blackjack/strategy';
import { BlackjackConfig, DEFAULT_BJ_CONFIG, STANDARD_BJ_CONFIG } from '../src/core/blackjack/types';
import { makeRebateState, recordPlay } from '../src/core/rebate';

const BET = 5;

// --- JoB pins ---------------------------------------------------------------

function vpPin(table: PayTable, n: number, seed: number) {
  const rng = mulberry32(seed);
  const state = makeVpState(table);
  let totalNet = 0;
  for (let i = 0; i < n; i++) {
    totalNet += playHandAuto(state, BET, rng, recommendHolds).net;
  }
  const ret = totalNet / (n * BET) + 1;
  console.log(`JoB ${table.name} N=${n} seed=${seed}: totalNet=${totalNet}  return=${(ret * 100).toFixed(4)}%  evPct=${((totalNet / (n * BET)) * 100).toFixed(4)}%`);
}

console.log('== JoB pins (perfect play = Wizard simple strategy) ==');
vpPin(JOB_9_6, 200_000, 20261227);
vpPin(JOB_BENEVOLENT, 200_000, 20261227);

// --- Blackjack pins ----------------------------------------------------------

function bjPin(n: number, seed: number, config: BlackjackConfig, errorRate = 0, withRebate = false) {
  const rng = mulberry32(seed);
  const state = makeBjState(config, rng);
  const rebate = makeRebateState();
  let totalNet = 0;
  let totalRefunded = 0;
  for (let i = 0; i < n; i++) {
    startRound(state, BET, 0);
    let net: number;
    if (errorRate > 0 && rng() < errorRate) {
      const rec = basicStrategy(state);
      const alts = legalActions(state).filter((a) => a !== rec);
      net = playRoundAuto(state, () => (alts.length ? alts[Math.floor(rng() * alts.length)] : rec)).net;
    } else {
      net = playRoundAuto(state, basicStrategy).net;
    }
    totalNet += net;
    if (withRebate) totalRefunded += recordPlay(rebate, net).refund;
  }
  const ev = (totalNet / (n * BET)) * 100;
  const reb = ((totalNet + totalRefunded) / (n * BET)) * 100;
  console.log(`BJ pays=${config.blackjackPays}/${config.twentyOnePays}/push21=${config.playerWinsPushOn21} N=${n} seed=${seed} err=${errorRate} rebate=${withRebate}: totalNet=${totalNet}  evPct=${ev.toFixed(4)}%  rebateEvPct=${reb.toFixed(4)}%  refunded=${totalRefunded}`);
}

console.log('\n== Blackjack pins (basic strategy) ==');
bjPin(100_000, 20261228, DEFAULT_BJ_CONFIG);
bjPin(100_000, 20261228, STANDARD_BJ_CONFIG);
bjPin(100_000, 20261229, DEFAULT_BJ_CONFIG, 0.1, true);
