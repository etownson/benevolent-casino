/**
 * Verification harness — ports the design-phase Python simulations to TS.
 *
 * Pins the locked numbers:
 *  - exhaustive classifier check over all C(52,5) = 2,598,960 hands
 *  - JoB 9/6 simple-strategy return ≈ 99.46% + Wizard-of-Odds frequency table
 *  - JoB 12/9 (launch table) ≈ +6.5pp over 9/6 under identical deals
 *  - Blackjack 3:2 control run reproduces the published house edge
 *    (2 decks, S17, DAS, LS, peek, basic ≈ −0.3…−0.5%/hand) — proof the
 *    settlement/accounting is not rigged or generous
 *  - Blackjack basic strategy ≈ +1.9%/hand under the launch 2:1 rule
 *    (= 3:2 control + 0.5 × P(player natural, dealer not) ≈ +2.3pp exact)
 *  - skill gradient on 12/9 (perfect / 10% slips / novice / random, raw + rebate)
 *  - rebate keeps blackjack error play negative
 *
 * Usage:
 *   npm run verify              # full run (~1-2 min)
 *   npm run verify -- quick     # smoke run (~15 s)
 *   npm run verify -- exhaustive
 *   npm run verify -- gradient
 */
import { mulberry32, RNG } from '../src/core/rng';
import { freshDeck, Card } from '../src/core/cards';
import { shuffle } from '../src/core/rng';
import { classify } from '../src/core/videopoker/classify';
import { HandRank } from '../src/core/videopoker/types';
import { JOB_12_9, JOB_9_6, PayTable, payoutFor } from '../src/core/videopoker/types';
import { makeState as makeVpState, playHandAuto } from '../src/core/videopoker/engine';
import { recommendHolds } from '../src/core/videopoker/strategy';
import { makeState as makeBjState, startRound, playRoundAuto, legalActions } from '../src/core/blackjack/engine';
import { basicStrategy } from '../src/core/blackjack/strategy';
import { BlackjackAction, DEFAULT_BJ_CONFIG } from '../src/core/blackjack/types';
import { makeRebateState, recordPlay, BLOCK_SIZE } from '../src/core/rebate';

const args = process.argv.slice(2);
const mode = args[0] ?? 'full';
const QUICK = mode === 'quick';

const JOB_N = QUICK ? 100_000 : 1_000_000;
const BJ_N = QUICK ? 100_000 : 300_000;
const GRAD_N = QUICK ? 100_000 : 300_000;
const BET = 5;
const DEAL_SEED = 20261227; // same seed as the design-phase paired runs

let failures = 0;
function check(name: string, ok: boolean, detail: string) {
  const tag = ok ? 'PASS' : 'FAIL';
  if (!ok) failures++;
  console.log(`  [${tag}] ${name}: ${detail}`);
}

// ---------------------------------------------------------------------------
// 1. Exhaustive classifier check
// ---------------------------------------------------------------------------

const EXPECTED_COUNTS: Record<HandRank, number> = {
  royalFlush: 4,
  straightFlush: 36,
  fourKind: 624,
  fullHouse: 3744,
  flush: 5108,
  straight: 10200,
  threeKind: 54912,
  twoPair: 123552,
  pairJacksOrBetter: 337920,
  highCard: 2598960 - (4 + 36 + 624 + 3744 + 5108 + 10200 + 54912 + 123552 + 337920),
};

function exhaustiveClassifier() {
  console.log('\n== Exhaustive classifier (all 2,598,960 hands) ==');
  const counts = Object.fromEntries(Object.keys(EXPECTED_COUNTS).map((k) => [k, 0])) as Record<HandRank, number>;
  const t0 = Date.now();
  let n = 0;
  for (let a = 0; a < 52; a++)
    for (let b = a + 1; b < 52; b++)
      for (let c = b + 1; c < 52; c++)
        for (let d = c + 1; d < 52; d++)
          for (let e = d + 1; e < 52; e++) {
            counts[classify([a, b, c, d, e]).hand]++;
            n++;
          }
  console.log(`  enumerated ${n.toLocaleString()} hands in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  for (const rank of Object.keys(EXPECTED_COUNTS) as HandRank[]) {
    check(rank, counts[rank] === EXPECTED_COUNTS[rank], `${counts[rank].toLocaleString()} (expected ${EXPECTED_COUNTS[rank].toLocaleString()})`);
  }
  check('total', n === 2598960, n.toLocaleString());
}

// ---------------------------------------------------------------------------
// 2. JoB Monte Carlo
// ---------------------------------------------------------------------------

type HoldFn = (cards: Card[], rng: RNG) => number[];

const perfectHolds: HoldFn = (cards) => recommendHolds(cards);

/** ±1-card slip: on `slipRate` of hands, drop or add one card vs the chart. */
function slipHolds(slipRate: number): HoldFn {
  return (cards, rng) => {
    let holds = recommendHolds(cards);
    if (rng() < slipRate) {
      if (rng() < 0.5 && holds.length > 0) {
        // drop one held card
        const k = Math.floor(rng() * holds.length);
        holds = holds.filter((_, i) => i !== k);
      } else {
        // add one random unheld card
        const unheld = [0, 1, 2, 3, 4].filter((i) => !holds.includes(i));
        if (unheld.length > 0) holds = [...holds, unheld[Math.floor(rng() * unheld.length)]];
      }
    }
    return holds;
  };
}

/** Random hold: uniformly random subset (including empty / full). */
const randomHolds: HoldFn = (_cards, rng) => {
  const holds: number[] = [];
  for (let i = 0; i < 5; i++) if (rng() < 0.5) holds.push(i);
  return holds;
};

/** Novice re-implementation: made hands, then any pair, then 4-to-flush,
 *  then a single J+, else discard. (Design-phase "pairs/J+" model.) */
const noviceHolds: HoldFn = (cards) => {
  const cls = classify(cards);
  if (cls.hand !== 'highCard') return cls.parts.length ? [0, 1, 2, 3, 4] : [0, 1, 2, 3, 4];
  // no paying hand — look for any pair
  const byRank = new Map<number, number[]>();
  cards.forEach((c, i) => {
    const r = (c >> 2) + 2;
    if (!byRank.has(r)) byRank.set(r, []);
    byRank.get(r)!.push(i);
  });
  for (const [, idx] of byRank) if (idx.length === 2) return idx;
  // 4 to a flush
  for (let s = 0; s < 4; s++) {
    const g = cards.flatMap((c, i) => ((c & 3) === s ? [i] : []));
    if (g.length === 4) return g;
  }
  // single highest J+
  let best = -1;
  cards.forEach((c, i) => {
    const r = (c >> 2) + 2;
    if (r >= 11 && (best < 0 || r > (cards[best] >> 2) + 2)) best = i;
  });
  return best >= 0 ? [best] : [];
};

interface VpRunResult {
  hands: number;
  totalNet: number;
  totalRefunded: number;
  counts: Record<string, number>;
}

function runVp(table: PayTable, n: number, seed: number, holds: HoldFn, withRebate: boolean): VpRunResult {
  const rng = mulberry32(seed);
  const state = makeVpState(table);
  const rebate = makeRebateState();
  const counts: Record<string, number> = {};
  let totalNet = 0;
  let totalRefunded = 0;
  for (let i = 0; i < n; i++) {
    const res = playHandAuto(state, BET, rng, (cards) => holds(cards, rng));
    totalNet += res.net;
    counts[res.hand] = (counts[res.hand] ?? 0) + 1;
    if (withRebate) {
      const rec = recordPlay(rebate, res.net);
      totalRefunded += rec.refund;
    }
  }
  return { hands: n, totalNet, totalRefunded, counts };
}

// Wizard of Odds 9/6 simple-strategy table (probability, return-per-coin).
const WIZARD_96: Array<[HandRank, number]> = [
  ['royalFlush', 0.000025],
  ['straightFlush', 0.000111],
  ['fourKind', 0.002363],
  ['fullHouse', 0.011517],
  ['flush', 0.011087],
  ['straight', 0.010637],
  ['threeKind', 0.074543],
  ['twoPair', 0.129552],
  ['pairJacksOrBetter', 0.214437],
];
const WIZARD_96_RETURN = 0.99459;

/**
 * Standard error of the return-per-unit-wagered estimate, from the empirical
 * payout distribution of a run. Dominated by the 800×/coin royal at max coins:
 * at N=100k the royal alone contributes ≈ ±1.3pp of SE (expected count ~2.5),
 * so absolute-return bands must scale with 1/√N or they false-alarm.
 */
function returnSE(counts: Record<string, number>, n: number, bet: number, table: PayTable): number {
  let sum = 0;
  let sumSq = 0;
  for (const [rank, c] of Object.entries(counts)) {
    const pay = payoutFor(table, rank as HandRank, bet);
    sum += c * pay;
    sumSq += c * pay * pay;
  }
  const mean = sum / n;
  const varPerHand = Math.max(0, sumSq / n - mean * mean);
  return Math.sqrt(varPerHand / n) / bet;
}

function runJobAnchors() {
  console.log(`\n== JoB 9/6 simple strategy (N=${JOB_N.toLocaleString()}, paired seed ${DEAL_SEED}) ==`);
  const r96 = runVp(JOB_9_6, JOB_N, DEAL_SEED, perfectHolds, false);
  const ret96 = r96.totalNet / (r96.hands * BET) + 1; // return per unit wagered
  const se96 = returnSE(r96.counts, r96.hands, BET, JOB_9_6);
  const tol96 = Math.max(0.015, 4 * se96);
  check('9/6 return ≈ 99.46%', Math.abs(ret96 - WIZARD_96_RETURN) < tol96, `${(ret96 * 100).toFixed(3)}% vs wizard 99.459% (±${(tol96 * 100).toFixed(2)}pp)`);
  for (const [rank, p] of WIZARD_96) {
    const observed = (r96.counts[rank] ?? 0) / r96.hands;
    const se = Math.sqrt((p * (1 - p)) / r96.hands);
    const tol = Math.max(0.0005, 4 * se);
    check(`freq ${rank}`, Math.abs(observed - p) < tol, `${(observed * 100).toFixed(4)}% vs ${(p * 100).toFixed(4)}% (±${(tol * 100).toFixed(4)}pp)`);
  }

  console.log(`\n== JoB 12/9 launch table (N=${JOB_N.toLocaleString()}, same deals) ==`);
  const r129 = runVp(JOB_12_9, JOB_N, DEAL_SEED, perfectHolds, false);
  const ret129 = r129.totalNet / (r129.hands * BET) + 1;
  // Wizard-consistent 12/9 return: 9/6 simple + 3×(pFH + pFL) = 99.459% + 6.78pp
  // = 106.24%. (Design-phase sims reported +5.8% raw under "near-perfect" play;
  // both are inside the tolerance below.)
  const EXPECT_129 = WIZARD_96_RETURN + 3 * (0.011517 + 0.011087);
  const se129 = returnSE(r129.counts, r129.hands, BET, JOB_12_9);
  const tol129 = Math.max(0.02, 4 * se129);
  check('12/9 return ≈ +6.2% EV', Math.abs(ret129 - EXPECT_129) < tol129, `${(ret129 * 100).toFixed(3)}% vs ${(EXPECT_129 * 100).toFixed(3)}% (±${(tol129 * 100).toFixed(2)}pp)`);
  // Paired delta: same deals, and the royal pays identically on both tables at
  // max coins, so the delta is immune to royal-flush noise. Only FH/FL frequency
  // sampling contributes (SE ≈ 0.09pp at 100k).
  const delta = ret129 - ret96;
  check('12/9 − 9/6 paired delta ≈ +6.8pp', delta > 0.05 && delta < 0.085, `+${(delta * 100).toFixed(3)}pp`);
  return { ret96, ret129 };
}

// ---------------------------------------------------------------------------
// 3. Blackjack Monte Carlo
// ---------------------------------------------------------------------------

function runBj(
  n: number,
  seed: number,
  opts: { errorRate?: number; withRebate?: boolean; bet?: number; pays?: number } = {}
) {
  const { errorRate = 0, withRebate = false, bet = BET, pays } = opts;
  const rng = mulberry32(seed);
  const config = pays ? { ...DEFAULT_BJ_CONFIG, blackjackPays: pays } : DEFAULT_BJ_CONFIG;
  const state = makeBjState(config, rng);
  const rebate = makeRebateState();
  let totalNet = 0;
  let totalRefunded = 0;
  let rounds = 0;
  for (let i = 0; i < n; i++) {
    startRound(state, bet, 0); // basic strategy never insures
    let net: number;
    if (errorRate > 0 && rng() < errorRate) {
      // mistake: random legal action that differs from the basic recommendation
      const rec = basicStrategy(state);
      const alts = legalActions(state).filter((a) => a !== rec);
      net = playRoundAuto(state, () => (alts.length ? alts[Math.floor(rng() * alts.length)] : rec)).net;
    } else {
      net = playRoundAuto(state, basicStrategy).net;
    }
    totalNet += net;
    rounds++;
    if (withRebate) totalRefunded += recordPlay(rebate, net).refund;
  }
  return { rounds, totalNet, totalRefunded, evPct: (totalNet / (rounds * bet)) * 100, rebateEvPct: ((totalNet + totalRefunded) / (rounds * bet)) * 100 };
}

function runBjAnchors() {
  // Control and basic share a seed → identical deals → the 2:1 − 3:2 delta is
  // EXACTLY 0.5 × P(player natural, dealer not) with zero sampling noise
  // (exact combinatorial value: 0.5 × (256/5356 − both-natural push) ≈ +2.29pp).
  const control = runBj(BJ_N, DEAL_SEED + 1, { pays: 1.5 });
  const basic = runBj(BJ_N, DEAL_SEED + 1);

  console.log(`\n== Blackjack 3:2 control (N=${BJ_N.toLocaleString()}, S17 DAS LS peek, bet ${BET}) ==`);
  // Absolute level must sit in the published 2-deck S17 DAS LS peek house-edge
  // range (≈ −0.3…−0.5%/hand) ± 4 sampling SE (≈ ±1.3pp at 100k, ±0.7pp at
  // 300k). A positive reading here would mean the settlement is rigged/generous.
  const cLo = QUICK ? -1.7 : -1.1;
  const cHi = QUICK ? 1.0 : 0.4;
  check('3:2 control in published house-edge range', control.evPct > cLo && control.evPct < cHi, `${control.evPct.toFixed(3)}%/hand (band ${cLo}…${cHi})`);

  console.log(`\n== Blackjack basic strategy (N=${BJ_N.toLocaleString()}, 2:1 peek S17 DAS LS, bet ${BET}) ==`);
  const delta = basic.evPct - control.evPct;
  check('2:1 − 3:2 delta = +2.29pp exact', delta > 2.15 && delta < 2.45, `+${delta.toFixed(3)}pp (exact ≈ +2.29pp)`);
  // 2:1 launch rule = 3:2 control + ≈2.3pp → verified value ≈ +1.9%/hand.
  // (The planning-phase "+1.23%/hand" figure was a per-wagered-unit convention
  // from the design sims; the in-repo verification is the source of truth.
  // Exact deterministic pins live in the vitest suite.)
  const lo = QUICK ? 0.5 : 1.0;
  const hi = QUICK ? 3.4 : 2.9;
  check('basic EV ≈ +1.9%/hand', basic.evPct > lo && basic.evPct < hi, `${basic.evPct.toFixed(3)}%/hand (band ${lo}…${hi})`);

  console.log(`\n== Blackjack 10%-error play ==`);
  const err = runBj(BJ_N, DEAL_SEED + 2, { errorRate: 0.1, withRebate: true });
  check('error EV ≈ −5%/hand', err.evPct < -3 && err.evPct > -7.5, `${err.evPct.toFixed(3)}%/hand`);
  check('rebate keeps error play negative', err.rebateEvPct < 0, `with rebate: ${err.rebateEvPct.toFixed(3)}%/hand`);
}

// ---------------------------------------------------------------------------
// 4. Skill gradient on 12/9 (the softened-gate map)
// ---------------------------------------------------------------------------

function runGradient() {
  console.log(`\n== Skill gradient on 12/9 JoB (N=${GRAD_N.toLocaleString()} per model, bet ${BET}) ==`);
  const models: Array<[string, HoldFn]> = [
    ['perfect', perfectHolds],
    ['10% slips', slipHolds(0.1)],
    ['novice', noviceHolds],
    ['random', randomHolds],
  ];
  console.log('  model        raw EV/hand   +rebate EV/hand');
  for (const [name, holds] of models) {
    const raw = runVp(JOB_12_9, GRAD_N, DEAL_SEED + 10, holds, false);
    const reb = runVp(JOB_12_9, GRAD_N, DEAL_SEED + 10, holds, true);
    const rawEv = ((raw.totalNet / (raw.hands * BET)) * 100).toFixed(2);
    const rebEv = (((reb.totalNet + reb.totalRefunded) / (reb.hands * BET)) * 100).toFixed(2);
    console.log(`  ${name.padEnd(12)} ${rawEv.padStart(9)}%     ${rebEv.padStart(9)}%`);
  }

  // Structural anchors (wide bands — gradient shape + rebate lift magnitude).
  // Bands are ≥3σ at GRAD_N: the perfect-play raw EV is royal-flush-noisy
  // (SE ≈ 0.75pp at 300k) and sits between the design-phase +5.8% and the
  // Wizard-consistent +6.2%; the rebate lift is paired (same seed → same
  // deals → the lift is deterministic given the seed).
  const perfect = runVp(JOB_12_9, GRAD_N, DEAL_SEED + 10, perfectHolds, true);
  const random = runVp(JOB_12_9, GRAD_N, DEAL_SEED + 11, randomHolds, false);
  const perfectRawEv = (perfect.totalNet / (perfect.hands * BET)) * 100;
  const perfectRebEv = ((perfect.totalNet + perfect.totalRefunded) / (perfect.hands * BET)) * 100;
  const randomEv = (random.totalNet / (random.hands * BET)) * 100;
  check('perfect raw ≈ +5.8…+6.2%', perfectRawEv > 3.5 && perfectRawEv < 8.5, `${perfectRawEv.toFixed(2)}%`);
  check('perfect +rebate ≈ +10%', perfectRebEv > 7 && perfectRebEv < 13.5, `${perfectRebEv.toFixed(2)}%`);
  check('random punished hard', randomEv < -40, `${randomEv.toFixed(2)}%`);
  check('rebate lift on perfect ≥ +3pp', perfectRebEv - perfectRawEv > 3, `+${(perfectRebEv - perfectRawEv).toFixed(2)}pp`);
}

// ---------------------------------------------------------------------------

console.log('BENEVOLENT CASINO — VERIFICATION HARNESS');
console.log(`mode=${mode}  JoB N=${JOB_N.toLocaleString()}  BJ N=${BJ_N.toLocaleString()}`);

if (mode === 'exhaustive' || mode === 'full') exhaustiveClassifier();
if (mode === 'full') {
  runJobAnchors();
  runBjAnchors();
  runGradient();
}
if (mode === 'quick') {
  runJobAnchors();
  runBjAnchors();
}
if (mode === 'gradient') runGradient();

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'}`);
process.exit(failures === 0 ? 0 : 1);
