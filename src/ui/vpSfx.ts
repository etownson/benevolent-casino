/**
 * Video Poker 9-tier escalating win audio — Web Audio API + CC0 real slot coin sample.
 *
 * Every paying step on the Jacks or Better paytable gets its own distinct,
 * progressively grander musical reward paired with real recorded metal coins
 * dispensing out of an old-style casino slot machine hopper
 * (src/assets/slot-coins.mp3 — Freesound #361346 "slot machine payout.wav" by
 * jack126guy, CC0 / Public Domain), cleanly high-pass filtered, spliced with
 * natural settling coin tails, and layered up to a double-hopper avalanche on
 * the top jackpots:
 *
 *   1. pairJacksOrBetter (1×)   — tidy 2-note chime + ~0.46s real coin burst
 *   2. twoPair           (3×)   — bouncy 2+2 motif + ~0.82s real coin pour
 *   3. threeKind         (4×)   — 3-beat pickup + warm brass + ~1.15s coin pour
 *   4. straight          (5×)   — 7-note rising scale run + ~1.50s coin pour
 *   5. flush             (9×)   — gleaming arpeggio wave + ~1.95s coin pour
 *   6. fullHouse         (12×)  — 3+2 Vegas horn fanfare + ~2.45s coin pour
 *   7. fourKind          (25×)  — 4 power-brass hits + soaring fanfare + ~3.00s pour
 *   8. straightFlush     (50×)  — rocket sweep + 2-phrase showband + ~3.60s pour
 *   9. royalFlush        (800×) — royal trumpet call + C→D key lift + ~4.45s avalanche
 *
 * Accepts any BaseAudioContext (live AudioContext or OfflineAudioContext) and
 * an optional decoded AudioBuffer (falling back to lightweight synthesized coin
 * ticks only if the sample has not finished decoding yet).
 */
import { HandRank } from '../core/videopoker/types';

export type PayingHandRank = Exclude<HandRank, 'highCard'>;

export interface VideoPokerWinMeta {
  rank: PayingHandRank;
  step: number;
  label: string;
  /** Approximate audible duration in seconds (including ringing tails). */
  durationSec: number;
  /** Duration of the real coin-dispenser payout stream in seconds. */
  coinDurSec: number;
  /** Number of logical dispensed coins (used by synth fallback & tests). */
  coinDrops: number;
  /** Playback gain scalar for the real coin-dispenser sample. */
  sampleGain: number;
  /** Base loudness scalar for synth fallback coins. */
  coinGain: number;
  /** Recommended background-music ducking duration in ms (0 = no duck). */
  duckMs: number;
}

/** Ordered from lowest paying hand (step 1) to Royal Flush (step 9). */
export const VP_PAYTABLE_ORDER: readonly PayingHandRank[] = [
  'pairJacksOrBetter',
  'twoPair',
  'threeKind',
  'straight',
  'flush',
  'fullHouse',
  'fourKind',
  'straightFlush',
  'royalFlush',
] as const;

export const VP_WIN_META: Record<PayingHandRank, VideoPokerWinMeta> = {
  pairJacksOrBetter: {
    rank: 'pairJacksOrBetter',
    step: 1,
    label: 'Jacks or Better',
    durationSec: 0.58,
    coinDurSec: 0.46,
    coinDrops: 3,
    sampleGain: 0.94,
    coinGain: 0.175,
    duckMs: 0,
  },
  twoPair: {
    rank: 'twoPair',
    step: 2,
    label: 'Two Pair',
    durationSec: 0.96,
    coinDurSec: 0.82,
    coinDrops: 6,
    sampleGain: 1.02,
    coinGain: 0.188,
    duckMs: 0,
  },
  threeKind: {
    rank: 'threeKind',
    step: 3,
    label: 'Three of a Kind',
    durationSec: 1.32,
    coinDurSec: 1.15,
    coinDrops: 10,
    sampleGain: 1.08,
    coinGain: 0.2,
    duckMs: 0,
  },
  straight: {
    rank: 'straight',
    step: 4,
    label: 'Straight',
    durationSec: 1.7,
    coinDurSec: 1.5,
    coinDrops: 14,
    sampleGain: 1.14,
    coinGain: 0.212,
    duckMs: 1050,
  },
  flush: {
    rank: 'flush',
    step: 5,
    label: 'Flush',
    durationSec: 2.18,
    coinDurSec: 1.95,
    coinDrops: 19,
    sampleGain: 1.2,
    coinGain: 0.224,
    duckMs: 1800,
  },
  fullHouse: {
    rank: 'fullHouse',
    step: 6,
    label: 'Full House',
    durationSec: 2.7,
    coinDurSec: 2.45,
    coinDrops: 25,
    sampleGain: 1.26,
    coinGain: 0.236,
    duckMs: 2350,
  },
  fourKind: {
    rank: 'fourKind',
    step: 7,
    label: 'Four of a Kind',
    durationSec: 3.26,
    coinDurSec: 3.0,
    coinDrops: 33,
    sampleGain: 1.34,
    coinGain: 0.248,
    duckMs: 3000,
  },
  straightFlush: {
    rank: 'straightFlush',
    step: 8,
    label: 'Straight Flush',
    durationSec: 3.88,
    coinDurSec: 3.6,
    coinDrops: 42,
    sampleGain: 1.42,
    coinGain: 0.26,
    duckMs: 3650,
  },
  royalFlush: {
    rank: 'royalFlush',
    step: 9,
    label: 'Royal Flush',
    durationSec: 4.72,
    coinDurSec: 4.45,
    coinDrops: 54,
    sampleGain: 1.52,
    coinGain: 0.275,
    duckMs: 4550,
  },
};

export function isPayingHandRank(rank: HandRank | null | undefined): rank is PayingHandRank {
  return Boolean(rank && rank !== 'highCard');
}

export function getVideoPokerWinMeta(rank: PayingHandRank): VideoPokerWinMeta {
  return VP_WIN_META[rank];
}

// --- Deterministic micro-variation & pitch helpers --------------------------

function midi(note: number): number {
  return 440 * Math.pow(2, (note - 69) / 12);
}

/** Deterministic pseudo-random number in [0, 1) for realistic fallback coin jitter. */
function hash01(seed: number): number {
  let x = (seed * 1664525 + 1013904223) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x45d9f3b) >>> 0;
  x ^= x >>> 16;
  return x / 0x100000000;
}

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();

function getNoiseBuffer(c: BaseAudioContext): AudioBuffer {
  const cached = noiseCache.get(c);
  if (cached) return cached;
  const len = Math.max(1, Math.floor(c.sampleRate * 0.5));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  let s = 0x12345678;
  for (let i = 0; i < len; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    data[i] = s / 0x80000000 - 1;
  }
  noiseCache.set(c, buf);
  return buf;
}

// --- Real Recorded Slot-Machine Coin-Dispenser Playback ---------------------

interface SampledCoinPourOpts {
  start: number;
  durSec: number;
  gain: number;
  /** Playback rate tweak (e.g. 1.03 for brisk small burst, 1.0 for rich full pour). */
  rate?: number;
  /** Add a subtle second overlapping hopper stream at climax (Straight Flush / Royal). */
  doubleHopperAt?: number;
}

/**
 * Clean, conditioned audio path for real recorded slot-machine coin payouts:
 *   - Highpass @ 280 Hz trims low casino room hum while keeping full metal weight.
 *   - Subtle high-shelf @ 3.6 kHz (+1.5 dB) keeps silver coin clinks crisp over brass.
 */
function makeCoinSampleBus(c: BaseAudioContext, out: AudioNode): AudioNode {
  const hp = c.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 280;
  hp.Q.value = 0.7;

  const shelf = c.createBiquadFilter();
  shelf.type = 'highshelf';
  shelf.frequency.value = 3600;
  shelf.gain.value = 1.6;

  hp.connect(shelf).connect(out);
  return hp;
}

/** Play a windowed slice of a decoded AudioBuffer with click-free fade in/out. */
function playBufferSlice(
  c: BaseAudioContext,
  out: AudioNode,
  buf: AudioBuffer,
  when: number,
  offset: number,
  dur: number,
  gain: number,
  rate = 1.0,
  fadeIn = 0.014,
  fadeOut = 0.055,
): void {
  const safeOffset = Math.max(0, Math.min(buf.duration - 0.05, offset));
  const maxPlayable = Math.max(0.04, (buf.duration - safeOffset) / rate);
  const playDur = Math.min(Math.max(0.04, dur), maxPlayable);

  const src = c.createBufferSource();
  src.buffer = buf;
  src.playbackRate.setValueAtTime(rate, when);

  const env = c.createGain();
  const fi = Math.min(fadeIn, playDur * 0.35);
  const fo = Math.min(fadeOut, playDur * 0.45);
  const peak = Math.max(0.001, gain);

  env.gain.setValueAtTime(0.0001, when);
  env.gain.linearRampToValueAtTime(peak, when + fi);
  env.gain.setValueAtTime(peak, when + Math.max(fi + 0.005, playDur - fo));
  env.gain.exponentialRampToValueAtTime(0.0001, when + playDur);

  src.connect(env).connect(out);
  src.start(when, safeOffset, playDur * rate + 0.02);
  src.stop(when + playDur + 0.03);
}

/**
 * Plays the real CC0 slot-machine coin-dispensing recording (`slot-coins.mp3`)
 * tailored cleanly to the requested duration:
 *   - Very short wins (< 0.6s): plays the crisp natural ending tail of the
 *     recording (~3–4 real metal coins dropping and coming to a stop).
 *   - Medium wins (0.6s .. ~3.7s): plays from the start of the real coin pour
 *     and crossfades smoothly into the real natural ending tail (~0.52s) so the
 *     hopper always stops organically with real settling coins.
 *   - Epic wins (> 3.7s, e.g. Royal Flush): seamlessly extends the mid-stream
 *     pour into the full natural ending tail, plus an optional slightly
 *     pitch-shifted second hopper stream during the jackpot climax!
 */
export function scheduleSampledCoinPour(
  c: BaseAudioContext,
  out: AudioNode,
  buf: AudioBuffer,
  opts: SampledCoinPourOpts,
): void {
  const { start, durSec, gain, rate = 1.0, doubleHopperAt } = opts;
  const bus = makeCoinSampleBus(c, out);
  const totalBufDur = buf.duration / rate;
  const tailLen = Math.min(0.52, totalBufDur * 0.3);
  const tailOffset = Math.max(0, buf.duration - tailLen * rate);

  if (durSec <= tailLen + 0.06) {
    // Short crisp burst (e.g. Jacks or Better): use the natural final ~3-4 settling coins
    const sliceOffset = Math.max(0, buf.duration - durSec * rate);
    playBufferSlice(c, bus, buf, start, sliceOffset, durSec, gain, rate, 0.01, 0.08);
    return;
  }

  if (durSec <= totalBufDur - 0.08) {
    // Medium/big win: crisp start of real pour crossfaded cleanly into the natural settling tail
    const xfade = 0.06;
    const bodyDur = Math.max(0.15, durSec - tailLen + xfade);
    playBufferSlice(c, bus, buf, start, 0, bodyDur, gain, rate, 0.012, xfade);
    playBufferSlice(
      c,
      bus,
      buf,
      start + bodyDur - xfade,
      tailOffset,
      tailLen,
      gain * 0.96,
      rate,
      xfade,
      0.09,
    );
  } else if (durSec <= totalBufDur + 0.15) {
    // Full straight-through pour (Straight Flush)
    playBufferSlice(c, bus, buf, start, 0, totalBufDur, gain, rate, 0.012, 0.09);
  } else {
    // Extended jackpot avalanche (Royal Flush): seamless 2-part pour into full natural tail
    const xfade = 0.12;
    const part1Dur = Math.min(2.35, totalBufDur * 0.65);
    const remaining = Math.max(0.6, durSec - part1Dur + xfade);
    const part2Offset = Math.max(0.25, buf.duration - remaining * rate);

    playBufferSlice(c, bus, buf, start, 0, part1Dur, gain, rate, 0.014, xfade);
    playBufferSlice(
      c,
      bus,
      buf,
      start + part1Dur - xfade,
      part2Offset,
      remaining,
      gain * 1.06,
      rate,
      xfade,
      0.11,
    );
  }

  // Optional subtle second roaring coin hopper layered during huge jackpot climaxes
  if (doubleHopperAt !== undefined && doubleHopperAt < durSec - 0.35) {
    const dblStart = start + doubleHopperAt;
    const dblDur = Math.max(0.35, durSec - doubleHopperAt - 0.32);
    playBufferSlice(c, bus, buf, dblStart, 0.62, dblDur, gain * 0.42, rate * 1.045, 0.09, 0.22);
  }
}

// --- Lightweight Synth Fallback (used only before sample finishes decoding) -

export interface CoinDropOpts {
  pitchScale?: number;
  gain?: number;
  bareTray?: boolean;
  clatter?: boolean;
  settleBounce?: boolean;
  seed?: number;
}

function scheduleCoinTick(
  c: BaseAudioContext,
  out: AudioNode,
  t: number,
  pitch: number,
  gain: number,
  decayScale: number,
  bareTray: boolean,
  includeEdgeSpark: boolean,
): void {
  const nyquistSafe = c.sampleRate * 0.44;
  const g = Math.max(0.001, gain);

  const clatSrc = c.createBufferSource();
  clatSrc.buffer = getNoiseBuffer(c);
  const clatFlt = c.createBiquadFilter();
  clatFlt.type = 'bandpass';
  clatFlt.frequency.setValueAtTime(Math.min(nyquistSafe, 4400 * pitch), t);
  clatFlt.Q.setValueAtTime(0.85, t);
  const clatGain = c.createGain();
  clatGain.gain.setValueAtTime(0.0001, t);
  clatGain.gain.linearRampToValueAtTime(g * 1.05, t + 0.0004);
  clatGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.012 * decayScale);
  clatSrc.connect(clatFlt).connect(clatGain).connect(out);
  clatSrc.start(t);
  clatSrc.stop(t + 0.018 * decayScale + 0.008);

  if (includeEdgeSpark) {
    const sparkSrc = c.createBufferSource();
    sparkSrc.buffer = getNoiseBuffer(c);
    const sparkFlt = c.createBiquadFilter();
    sparkFlt.type = 'highpass';
    sparkFlt.frequency.setValueAtTime(Math.min(nyquistSafe, 7200), t);
    const sparkGain = c.createGain();
    sparkGain.gain.setValueAtTime(0.0001, t);
    sparkGain.gain.linearRampToValueAtTime(g * 0.65, t + 0.0003);
    sparkGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.0065);
    sparkSrc.connect(sparkFlt).connect(sparkGain).connect(out);
    sparkSrc.start(t);
    sparkSrc.stop(t + 0.014);
  }

  const modes: Array<[number, number, number]> = [
    [2980 * pitch, 0.44, 0.056 * decayScale],
    [3420 * pitch, 0.34, 0.048 * decayScale],
    [4860 * pitch, 0.42, 0.04 * decayScale],
    [6740 * pitch, 0.28, 0.028 * decayScale],
    [8920 * pitch, 0.16, 0.018 * decayScale],
  ];
  if (bareTray) {
    modes.push([2180 * pitch, 0.15, 0.048 * decayScale]);
  }
  for (const [freq, amp, dur] of modes) {
    if (freq >= nyquistSafe) continue;
    const osc = c.createOscillator();
    const env = c.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(Math.max(0.0002, g * amp), t + 0.00045);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(env).connect(out);
    osc.start(t);
    osc.stop(t + dur + 0.018);
  }
}

export function scheduleCoinDrop(
  c: BaseAudioContext,
  out: AudioNode,
  t: number,
  opts: CoinDropOpts = {},
): void {
  const pitch = opts.pitchScale ?? 1.0;
  const gain = Math.max(0.001, opts.gain ?? 0.18);
  const bareTray = opts.bareTray ?? false;
  const clatter = opts.clatter ?? true;
  const settleBounce = opts.settleBounce ?? false;
  const seed = opts.seed ?? 1;

  scheduleCoinTick(c, out, t, pitch, gain, bareTray ? 1.28 : 0.98, bareTray, true);
  if (clatter) {
    const dt1 = 0.018 + hash01(seed * 31 + 7) * 0.01;
    const p1 = pitch * (1.04 + hash01(seed * 31 + 11) * 0.1);
    scheduleCoinTick(c, out, t + dt1, p1, gain * 0.48, 0.72, false, false);
  }
  if (settleBounce) {
    const dt2 = 0.044 + hash01(seed * 31 + 19) * 0.014;
    const p2 = pitch * (0.96 + hash01(seed * 31 + 23) * 0.18);
    scheduleCoinTick(c, out, t + dt2, p2, gain * 0.3, 0.58, false, false);
  }
}

function scheduleCoinDispenserFallback(
  c: BaseAudioContext,
  out: AudioNode,
  count: number,
  start: number,
  stepSec: number,
  gain: number,
  seed: number,
  trailingCoins = 1,
): void {
  if (count <= 0) return;
  const mainCount = Math.max(1, count - trailingCoins);
  let cursor = start;
  for (let i = 0; i < count; i++) {
    const r1 = hash01(seed * 97 + i * 17 + 1);
    const r2 = hash01(seed * 97 + i * 17 + 2);
    const r3 = hash01(seed * 97 + i * 17 + 3);
    const isBare = i < Math.min(2, count);
    const isTrailer = i >= mainCount;
    let at: number;
    if (i === 0) {
      at = start;
    } else if (!isTrailer) {
      const jitter = (r1 - 0.5) * Math.min(0.014, stepSec * 0.22);
      cursor += stepSec;
      at = Math.max(start, cursor + jitter);
    } else {
      const ti = i - mainCount;
      cursor += stepSec * (1.38 + ti * 0.34 + r1 * 0.2);
      at = cursor;
    }
    scheduleCoinDrop(c, out, at, {
      pitchScale: isBare ? 0.94 + r2 * 0.08 : 0.91 + r2 * 0.21,
      gain: gain * (isTrailer ? 0.92 : 0.86 + r3 * 0.24),
      bareTray: isBare,
      clatter: true,
      settleBounce: isTrailer || isBare || count <= 3,
      seed: seed * 100 + i,
    });
  }
}

// --- Musical / Arcade Reward Voices -----------------------------------------

function chime(
  c: BaseAudioContext,
  out: AudioNode,
  note: number,
  t: number,
  dur: number,
  gain: number,
): void {
  const f = midi(note);
  const o1 = c.createOscillator();
  const g1 = c.createGain();
  o1.type = 'triangle';
  o1.frequency.setValueAtTime(f, t);
  g1.gain.setValueAtTime(0.0001, t);
  g1.gain.linearRampToValueAtTime(Math.max(0.0002, gain), t + 0.004);
  g1.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o1.connect(g1).connect(out);
  o1.start(t);
  o1.stop(t + dur + 0.04);

  if (f * 2 < c.sampleRate * 0.44) {
    const o2 = c.createOscillator();
    const g2 = c.createGain();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(f * 2, t);
    g2.gain.setValueAtTime(0.0001, t);
    g2.gain.linearRampToValueAtTime(Math.max(0.0002, gain * 0.34), t + 0.003);
    g2.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.7);
    o2.connect(g2).connect(out);
    o2.start(t);
    o2.stop(t + dur * 0.7 + 0.03);
  }

  if (f * 3 < c.sampleRate * 0.44) {
    const o3 = c.createOscillator();
    const g3 = c.createGain();
    o3.type = 'sine';
    o3.frequency.setValueAtTime(f * 3, t);
    g3.gain.setValueAtTime(0.0001, t);
    g3.gain.linearRampToValueAtTime(Math.max(0.0002, gain * 0.12), t + 0.002);
    g3.gain.exponentialRampToValueAtTime(0.0001, t + Math.min(dur * 0.38, 0.11));
    o3.connect(g3).connect(out);
    o3.start(t);
    o3.stop(t + Math.min(dur * 0.38, 0.11) + 0.025);
  }
}

function brass(
  c: BaseAudioContext,
  out: AudioNode,
  note: number,
  t: number,
  dur: number,
  gain: number,
  bright = 1.0,
): void {
  const f = midi(note);
  const o1 = c.createOscillator();
  const o2 = c.createOscillator();
  const flt = c.createBiquadFilter();
  const env = c.createGain();

  o1.type = 'sawtooth';
  o2.type = 'sawtooth';
  o1.frequency.setValueAtTime(f, t);
  o2.frequency.setValueAtTime(f * 1.004, t);

  flt.type = 'lowpass';
  const peakCut = Math.min(2450, Math.max(880, f * 2.95 * bright));
  const settleCut = Math.min(1400, Math.max(540, f * 1.32));
  flt.frequency.setValueAtTime(Math.max(420, f * 1.15), t);
  flt.frequency.exponentialRampToValueAtTime(peakCut, t + Math.min(0.028, dur * 0.25));
  flt.frequency.exponentialRampToValueAtTime(settleCut, t + dur);
  flt.Q.setValueAtTime(1.1, t);

  env.gain.setValueAtTime(0.0001, t);
  env.gain.linearRampToValueAtTime(Math.max(0.0002, gain), t + 0.009);
  env.gain.setValueAtTime(Math.max(0.0002, gain * 0.82), t + Math.max(0.02, dur * 0.54));
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  o1.connect(flt);
  o2.connect(flt);
  flt.connect(env).connect(out);

  o1.start(t);
  o2.start(t);
  o1.stop(t + dur + 0.05);
  o2.stop(t + dur + 0.05);
}

function bass(
  c: BaseAudioContext,
  out: AudioNode,
  note: number,
  t: number,
  dur: number,
  gain: number,
): void {
  const f = midi(note);
  const o1 = c.createOscillator();
  const o2 = c.createOscillator();
  const flt = c.createBiquadFilter();
  const env = c.createGain();

  o1.type = 'triangle';
  o1.frequency.setValueAtTime(f, t);
  o2.type = 'sine';
  o2.frequency.setValueAtTime(f * 0.5, t);

  flt.type = 'lowpass';
  flt.frequency.setValueAtTime(420, t);
  flt.frequency.exponentialRampToValueAtTime(185, t + dur);

  env.gain.setValueAtTime(0.0001, t);
  env.gain.linearRampToValueAtTime(Math.max(0.0002, gain), t + 0.011);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  o1.connect(flt);
  o2.connect(flt);
  flt.connect(env).connect(out);

  o1.start(t);
  o2.start(t);
  o1.stop(t + dur + 0.05);
  o2.stop(t + dur + 0.05);
}

function shimmerSweep(
  c: BaseAudioContext,
  out: AudioNode,
  t: number,
  dur: number,
  gain: number,
  fStart = 2400,
  fEnd = 7400,
): void {
  const src = c.createBufferSource();
  src.buffer = getNoiseBuffer(c);
  src.loop = true;
  const flt = c.createBiquadFilter();
  flt.type = 'bandpass';
  const nyq = c.sampleRate * 0.42;
  flt.frequency.setValueAtTime(Math.min(nyq, fStart), t);
  flt.frequency.exponentialRampToValueAtTime(Math.min(nyq, fEnd), t + dur);
  flt.Q.setValueAtTime(1.15, t);

  const env = c.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.linearRampToValueAtTime(Math.max(0.0002, gain), t + Math.min(0.08, dur * 0.3));
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  src.connect(flt).connect(env).connect(out);
  src.start(t);
  src.stop(t + dur + 0.04);
}

function brassChord(
  c: BaseAudioContext,
  out: AudioNode,
  notes: number[],
  t: number,
  dur: number,
  gainEach: number,
  bright = 1.0,
): void {
  for (const n of notes) brass(c, out, n, t, dur, gainEach, bright);
}

function chimeChord(
  c: BaseAudioContext,
  out: AudioNode,
  notes: number[],
  t: number,
  dur: number,
  gainEach: number,
  stagger = 0,
): void {
  notes.forEach((n, i) => chime(c, out, n, t + i * stagger, dur, gainEach));
}

// --- The 9 Distinct Escalating Paytable Recipes -----------------------------

/**
 * Schedule the complete Web Audio win cue for a given paying Video Poker hand.
 * Uses the decoded CC0 real slot-machine coin payout sample when provided, or
 * falls back cleanly to synthesized coin ticks if still loading.
 */
export function scheduleVideoPokerWin(
  c: BaseAudioContext,
  out: AudioNode,
  rank: PayingHandRank,
  t: number,
  coinBuffer?: AudioBuffer | null,
): VideoPokerWinMeta {
  const meta = VP_WIN_META[rank];

  const scheduleCoins = (
    coinStart: number,
    fallbackStepSec: number,
    seed: number,
    trailingCoins: number,
    rate = 1.0,
    doubleHopperAt?: number,
  ) => {
    if (coinBuffer && coinBuffer.duration > 0.2) {
      scheduleSampledCoinPour(c, out, coinBuffer, {
        start: coinStart,
        durSec: meta.coinDurSec,
        gain: meta.sampleGain,
        rate,
        doubleHopperAt,
      });
    } else {
      scheduleCoinDispenserFallback(
        c,
        out,
        meta.coinDrops,
        coinStart,
        fallbackStepSec,
        meta.coinGain,
        seed,
        trailingCoins,
      );
    }
  };

  switch (rank) {
    // ------------------------------------------------------------------------
    // STEP 1 · JACKS OR BETTER (1×) — tidy 2-note chime + crisp real coin burst
    // ------------------------------------------------------------------------
    case 'pairJacksOrBetter': {
      chime(c, out, 72, t, 0.16, 0.078); // C5
      chime(c, out, 79, t + 0.08, 0.22, 0.088); // G5
      scheduleCoins(t + 0.09, 0.088, 11, 1, 1.04);
      break;
    }

    // ------------------------------------------------------------------------
    // STEP 2 · TWO PAIR (3×) — perky 2+2 paired motif + ~0.82s real coin pour
    // ------------------------------------------------------------------------
    case 'twoPair': {
      chime(c, out, 72, t, 0.14, 0.088); // C5
      chime(c, out, 76, t + 0.068, 0.15, 0.094); // E5
      chime(c, out, 79, t + 0.17, 0.16, 0.098); // G5
      chime(c, out, 84, t + 0.245, 0.34, 0.105); // C6
      chime(c, out, 76, t + 0.245, 0.28, 0.044); // E5
      scheduleCoins(t + 0.12, 0.084, 22, 1, 1.02);
      break;
    }

    // ------------------------------------------------------------------------
    // STEP 3 · THREE OF A KIND (4×) — punchy 3-strike pickup + brass + ~1.15s pour
    // ------------------------------------------------------------------------
    case 'threeKind': {
      chime(c, out, 72, t, 0.13, 0.092);
      chime(c, out, 76, t + 0.062, 0.13, 0.098);
      chime(c, out, 79, t + 0.124, 0.14, 0.104);

      brassChord(c, out, [60, 67], t + 0.2, 0.44, 0.046, 0.9);
      chimeChord(c, out, [76, 79, 84], t + 0.2, 0.46, 0.082, 0.012);
      chime(c, out, 88, t + 0.35, 0.34, 0.072);

      scheduleCoins(t + 0.14, 0.08, 33, 2, 1.0);
      break;
    }

    // ------------------------------------------------------------------------
    // STEP 4 · STRAIGHT (5×) — rising 7-note scalar run + brass 6/9 + ~1.50s pour
    // ------------------------------------------------------------------------
    case 'straight': {
      const run = [72, 74, 76, 77, 79, 81, 84];
      run.forEach((n, i) => {
        const at = t + i * 0.056;
        const isTop = i === run.length - 1;
        chime(c, out, n, at, isTop ? 0.56 : 0.16, isTop ? 0.112 : 0.086 + i * 0.004);
      });

      const land = t + 0.336;
      bass(c, out, 48, land, 0.56, 0.112);
      brassChord(c, out, [60, 64, 67, 72], land, 0.58, 0.048, 1.0);
      chime(c, out, 88, land + 0.09, 0.42, 0.076);
      chime(c, out, 91, land + 0.17, 0.4, 0.068);
      shimmerSweep(c, out, land, 0.42, 0.025, 2600, 6200);

      scheduleCoins(t + 0.18, 0.078, 44, 2, 1.0);
      break;
    }

    // ------------------------------------------------------------------------
    // STEP 5 · FLUSH (9×) — gleaming arpeggio wave + chord bloom + ~1.95s pour
    // ------------------------------------------------------------------------
    case 'flush': {
      brassChord(c, out, [65, 69, 72], t, 0.2, 0.048, 0.94);
      bass(c, out, 53, t, 0.2, 0.122);

      brassChord(c, out, [67, 71, 74], t + 0.18, 0.2, 0.052, 1.02);
      bass(c, out, 55, t + 0.18, 0.2, 0.132);

      const bloom = t + 0.36;
      bass(c, out, 48, bloom, 0.9, 0.15);
      brassChord(c, out, [60, 64, 67, 71, 74], bloom, 0.88, 0.05, 1.08);

      const wave = [72, 76, 79, 83, 84, 88, 91, 96];
      wave.forEach((n, i) => {
        chime(c, out, n, t + 0.06 + i * 0.058, 0.42, 0.082 + i * 0.004);
      });
      chimeChord(c, out, [84, 88, 91, 96], bloom + 0.36, 0.55, 0.066, 0.048);
      shimmerSweep(c, out, bloom - 0.04, 0.65, 0.036, 2200, 7400);

      scheduleCoins(t + 0.2, 0.075, 55, 2, 1.0);
      break;
    }

    // ------------------------------------------------------------------------
    // STEP 6 · FULL HOUSE (12×) — 3+2 Vegas horn fanfare + bell cascade + ~2.45s pour
    // ------------------------------------------------------------------------
    case 'fullHouse': {
      const hits: Array<{ at: number; d: number; notes: number[]; bassNote: number; bright: number }> = [
        { at: 0.0, d: 0.11, notes: [67, 72, 76], bassNote: 48, bright: 1.02 },
        { at: 0.105, d: 0.11, notes: [67, 72, 76], bassNote: 48, bright: 1.06 },
        { at: 0.21, d: 0.13, notes: [67, 72, 76], bassNote: 48, bright: 1.1 },
        { at: 0.35, d: 0.13, notes: [69, 74, 77], bassNote: 50, bright: 1.12 },
        { at: 0.48, d: 0.15, notes: [71, 74, 79], bassNote: 55, bright: 1.18 },
      ];
      for (const h of hits) {
        brassChord(c, out, h.notes, t + h.at, h.d, 0.054, h.bright);
        bass(c, out, h.bassNote, t + h.at, h.d + 0.04, 0.14);
        chime(c, out, h.notes[h.notes.length - 1] + 12, t + h.at, h.d + 0.08, 0.066);
      }

      const peak = t + 0.65;
      bass(c, out, 48, peak, 1.12, 0.175);
      brassChord(c, out, [60, 64, 67, 72, 76], peak, 1.08, 0.054, 1.16);

      [79, 84, 88, 91, 96, 100].forEach((n, i) => {
        chime(c, out, n, peak + 0.04 + i * 0.068, 0.52, 0.08);
      });
      shimmerSweep(c, out, peak, 0.8, 0.042, 2200, 7800);

      scheduleCoins(t + 0.22, 0.072, 66, 2, 1.0);
      break;
    }

    // ------------------------------------------------------------------------
    // STEP 7 · FOUR OF A KIND (25×) — 4 power-brass strikes + soaring fanfare + ~3.00s pour
    // ------------------------------------------------------------------------
    case 'fourKind': {
      const quads: Array<{ at: number; root: number; chord: number[]; top: number }> = [
        { at: 0.0, root: 48, chord: [60, 64, 67, 72], top: 84 },
        { at: 0.145, root: 50, chord: [62, 66, 69, 74], top: 86 },
        { at: 0.29, root: 52, chord: [64, 68, 71, 76], top: 88 },
        { at: 0.435, root: 55, chord: [67, 71, 74, 79], top: 91 },
      ];
      quads.forEach((q, idx) => {
        brassChord(c, out, q.chord, t + q.at, 0.155, 0.058, 1.08 + idx * 0.06);
        bass(c, out, q.root, t + q.at, 0.17, 0.17);
        chime(c, out, q.top, t + q.at, 0.2, 0.082);
      });

      chime(c, out, 81, t + 0.61, 0.14, 0.088);
      chime(c, out, 83, t + 0.69, 0.14, 0.094);

      const peak = t + 0.78;
      bass(c, out, 48, peak, 1.38, 0.195);
      brassChord(c, out, [60, 64, 67, 72, 74], peak, 1.32, 0.058, 1.22);

      const bells = [84, 88, 91, 96, 91, 96, 100, 103];
      bells.forEach((n, i) => {
        chime(c, out, n, peak + 0.02 + i * 0.072, 0.56, 0.082);
      });

      brassChord(c, out, [60, 67, 72, 76], peak + 0.62, 0.76, 0.05, 1.16);
      shimmerSweep(c, out, peak - 0.05, 0.95, 0.048, 2000, 8200);

      scheduleCoins(t + 0.24, 0.07, 77, 2, 1.0);
      break;
    }

    // ------------------------------------------------------------------------
    // STEP 8 · STRAIGHT FLUSH (50×) — rocket sweep + 2-phrase showband + ~3.60s pour
    // ------------------------------------------------------------------------
    case 'straightFlush': {
      const rocket = [72, 74, 76, 77, 79, 81, 83, 84];
      rocket.forEach((n, i) => {
        chime(c, out, n, t + i * 0.035, 0.18, 0.088 + i * 0.004);
      });
      bass(c, out, 48, t, 0.28, 0.15);
      shimmerSweep(c, out, t, 0.42, 0.044, 1800, 7600);

      const phrase1: Array<{ at: number; d: number; root: number; chord: number[] }> = [
        { at: 0.29, d: 0.19, root: 48, chord: [60, 64, 67, 72] },
        { at: 0.49, d: 0.19, root: 50, chord: [62, 66, 69, 74] },
        { at: 0.69, d: 0.19, root: 52, chord: [64, 68, 71, 76] },
        { at: 0.9, d: 0.26, root: 55, chord: [67, 71, 74, 77, 79] },
      ];
      phrase1.forEach((p, idx) => {
        brassChord(c, out, p.chord, t + p.at, p.d, 0.062, 1.14 + idx * 0.05);
        bass(c, out, p.root, t + p.at, p.d + 0.06, 0.195);
        chime(c, out, p.chord[p.chord.length - 1] + 12, t + p.at, p.d + 0.12, 0.085);
      });

      const hit1 = t + 1.19;
      bass(c, out, 48, hit1, 0.34, 0.21);
      brassChord(c, out, [60, 64, 67, 72, 76], hit1, 0.32, 0.064, 1.24);
      chimeChord(c, out, [84, 88, 91], hit1, 0.36, 0.085, 0.018);

      [79, 81, 83].forEach((n, i) => {
        brass(c, out, n, t + 1.46 + i * 0.072, 0.11, 0.068, 1.22);
        chime(c, out, n + 12, t + 1.46 + i * 0.072, 0.15, 0.084);
      });

      const climax = t + 1.7;
      bass(c, out, 48, climax, 1.38, 0.22);
      brassChord(c, out, [60, 64, 67, 72, 74, 76], climax, 1.32, 0.06, 1.28);

      const strobe = [84, 88, 91, 96, 88, 91, 96, 100, 96, 100, 103, 108];
      strobe.forEach((n, i) => {
        chime(c, out, n, climax + i * 0.062, 0.52, 0.08);
      });
      shimmerSweep(c, out, climax - 0.04, 1.1, 0.052, 2200, 8600);

      scheduleCoins(t + 0.24, 0.068, 88, 2, 1.0, 1.46);
      break;
    }

    // ------------------------------------------------------------------------
    // STEP 9 · ROYAL FLUSH (250× / 800×) — Royal trumpet + C→D lift + ~4.45s avalanche
    // ------------------------------------------------------------------------
    case 'royalFlush': {
      const call: Array<{ at: number; d: number; notes: number[]; root: number }> = [
        { at: 0.0, d: 0.12, notes: [67, 79], root: 43 },
        { at: 0.125, d: 0.12, notes: [72, 84], root: 48 },
        { at: 0.25, d: 0.12, notes: [76, 88], root: 52 },
        { at: 0.38, d: 0.35, notes: [60, 64, 67, 72, 76], root: 48 },
      ];
      call.forEach((s, i) => {
        brassChord(c, out, s.notes, t + s.at, s.d, i === 3 ? 0.064 : 0.076, 1.22);
        bass(c, out, s.root, t + s.at, s.d + 0.06, i === 3 ? 0.215 : 0.165);
        chime(c, out, s.notes[s.notes.length - 1] + 12, t + s.at, s.d + 0.12, 0.09);
      });
      shimmerSweep(c, out, t + 0.36, 0.48, 0.046, 2200, 7600);

      const march: Array<{ at: number; d: number; root: number; chord: number[]; bell: number }> = [
        { at: 0.78, d: 0.22, root: 53, chord: [65, 69, 72, 77], bell: 89 },
        { at: 1.02, d: 0.22, root: 55, chord: [67, 71, 74, 79], bell: 91 },
        { at: 1.26, d: 0.22, root: 57, chord: [69, 73, 76, 81], bell: 93 },
        { at: 1.5, d: 0.28, root: 57, chord: [69, 73, 76, 79, 81], bell: 97 },
      ];
      march.forEach((m, idx) => {
        brassChord(c, out, m.chord, t + m.at, m.d, 0.064, 1.18 + idx * 0.05);
        bass(c, out, m.root, t + m.at, m.d + 0.06, 0.21);
        chime(c, out, m.bell, t + m.at, m.d + 0.18, 0.09);
      });

      const royalClimax = t + 1.82;
      bass(c, out, 50, royalClimax, 1.7, 0.245);
      brassChord(c, out, [62, 66, 69, 74, 78], royalClimax, 1.62, 0.066, 1.34);
      shimmerSweep(c, out, royalClimax - 0.05, 1.28, 0.066, 1900, 9000);

      const harp = [74, 78, 81, 86, 90, 93, 98, 102, 105, 110];
      harp.forEach((n, i) => {
        chime(c, out, n, royalClimax + i * 0.05, 0.68, 0.084);
      });

      const crownPre = royalClimax + 0.56;
      brassChord(c, out, [69, 73, 76, 81], crownPre, 0.16, 0.066, 1.28);
      chimeChord(c, out, [93, 97, 100], crownPre, 0.2, 0.08, 0.015);

      const crown = royalClimax + 0.74;
      bass(c, out, 50, crown, 1.2, 0.245);
      brassChord(c, out, [62, 66, 69, 74, 78, 81], crown, 1.18, 0.06, 1.36);
      chimeChord(c, out, [86, 90, 93, 98, 102, 105], crown, 0.98, 0.078, 0.036);
      shimmerSweep(c, out, crown, 0.92, 0.056, 2600, 8800);

      scheduleCoins(t + 0.24, 0.066, 99, 3, 1.0, 1.56);
      break;
    }
  }

  return meta;
}
