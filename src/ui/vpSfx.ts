/**
 * Video Poker 9-tier escalating win audio — pure Web Audio API synthesis.
 *
 * Every paying step on the Jacks or Better paytable gets its own distinct,
 * progressively grander musical reward paired with physically inspired
 * metallic coin-drop clangs (FM steel-tray impact + resonant steel plate ring
 * + inharmonic silver-coin disc partials + crisp strike transient + tray bounce):
 *
 *   1. pairJacksOrBetter (1×)   — tidy 2-note chime + 2 crisp coin clangs
 *   2. twoPair           (3×)   — bouncy 2+2 motif + 5 coin clangs
 *   3. threeKind         (4×)   — 3-beat pickup + chord + warm brass + 9 clangs
 *   4. straight          (5×)   — 7-note rising scale run + brass 6/9 + 13 clangs
 *   5. flush             (9×)   — gleaming arpeggio wave + chord bloom + 18 clangs
 *   6. fullHouse         (12×)  — 3+2 Vegas horn fanfare + bell cascade + 25 clangs
 *   7. fourKind          (25×)  — 4 power-brass hits + soaring fanfare + 34 clangs
 *   8. straightFlush     (50×)  — rocket sweep + 2-phrase showband + 44 clangs
 *   9. royalFlush        (800×) — royal trumpet call + C→D key lift + 60 clangs
 *
 * Accepts any BaseAudioContext (live AudioContext or OfflineAudioContext) so
 * the exact production Web Audio graph can be auditioned and tested offline.
 */
import { HandRank } from '../core/videopoker/types';

export type PayingHandRank = Exclude<HandRank, 'highCard'>;

export interface VideoPokerWinMeta {
  rank: PayingHandRank;
  step: number;
  label: string;
  /** Approximate audible duration in seconds (including ringing tails). */
  durationSec: number;
  /** Number of metallic coin drops scheduled in the payout cascade. */
  coinDrops: number;
  /** Base loudness of coin clangs (scales smoothly upward across steps). */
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
    durationSec: 0.54,
    coinDrops: 2,
    coinGain: 0.115,
    duckMs: 0,
  },
  twoPair: {
    rank: 'twoPair',
    step: 2,
    label: 'Two Pair',
    durationSec: 0.86,
    coinDrops: 5,
    coinGain: 0.132,
    duckMs: 0,
  },
  threeKind: {
    rank: 'threeKind',
    step: 3,
    label: 'Three of a Kind',
    durationSec: 1.16,
    coinDrops: 9,
    coinGain: 0.148,
    duckMs: 0,
  },
  straight: {
    rank: 'straight',
    step: 4,
    label: 'Straight',
    durationSec: 1.48,
    coinDrops: 13,
    coinGain: 0.162,
    duckMs: 950,
  },
  flush: {
    rank: 'flush',
    step: 5,
    label: 'Flush',
    durationSec: 1.84,
    coinDrops: 18,
    coinGain: 0.176,
    duckMs: 1550,
  },
  fullHouse: {
    rank: 'fullHouse',
    step: 6,
    label: 'Full House',
    durationSec: 2.24,
    coinDrops: 25,
    coinGain: 0.19,
    duckMs: 2100,
  },
  fourKind: {
    rank: 'fourKind',
    step: 7,
    label: 'Four of a Kind',
    durationSec: 2.68,
    coinDrops: 34,
    coinGain: 0.205,
    duckMs: 2650,
  },
  straightFlush: {
    rank: 'straightFlush',
    step: 8,
    label: 'Straight Flush',
    durationSec: 3.2,
    coinDrops: 44,
    coinGain: 0.22,
    duckMs: 3200,
  },
  royalFlush: {
    rank: 'royalFlush',
    step: 9,
    label: 'Royal Flush',
    durationSec: 3.98,
    coinDrops: 60,
    coinGain: 0.238,
    duckMs: 4000,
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

/** Deterministic pseudo-random number in [0, 1) for realistic coin jitter. */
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
  // Deterministic white noise so offline renders and tests are reproducible.
  let s = 0x12345678;
  for (let i = 0; i < len; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    data[i] = s / 0x80000000 - 1;
  }
  noiseCache.set(c, buf);
  return buf;
}

// --- Physical metallic coin-drop CLANG synthesis ----------------------------

interface CoinClangOpts {
  /** Pitch multiplier (~0.82..1.18). Lower = heavier bare-steel tray clang. */
  pitchScale?: number;
  /** Peak loudness scalar. */
  gain?: number;
  /** Weight of the chunky steel-tray clang vs bright coin-disc ring (0.4..1.35). */
  trayWeight?: number;
  /** Include a short physical secondary tray bounce ~44ms after landing. */
  bounce?: boolean;
  /** Ring decay scale (1.0 = normal, >1 = heavier sustaining clang). */
  ringScale?: number;
}

/**
 * Authentic metallic coin dropping into a stainless-steel casino payout tray:
 *   1. Hard metal-on-metal impact transient (sharp bandpass click ~4.2 kHz).
 *   2. Resonant stainless-steel tray CLANG: irrational FM pair (C:M = 1 : 1.385
 *      around 1.48 kHz) with high impact modulation depth that blooms with
 *      crunchy metallic sidebands and settles into a clear steel ring, paired
 *      with an inharmonic upper tray body mode (~2.63 kHz).
 *   3. Circular silver/brass coin-disc RING: three Bessel-inspired plate modes
 *      (1 : 1.472 : 2.082 around 3.18 kHz) giving bright coin shimmer.
 *   4. Optional physical secondary tray bounce (~44ms later).
 */
export function scheduleCoinClang(
  c: BaseAudioContext,
  out: AudioNode,
  t: number,
  opts: CoinClangOpts = {},
): void {
  const pitch = opts.pitchScale ?? 1.0;
  const gain = Math.max(0.001, opts.gain ?? 0.16);
  const trayWeight = opts.trayWeight ?? 1.0;
  const ringScale = opts.ringScale ?? 1.0;
  const nyquistSafe = c.sampleRate * 0.44;

  // 1. Crisp hard metal-on-metal impact strike transient (~20ms)
  const strikeSrc = c.createBufferSource();
  strikeSrc.buffer = getNoiseBuffer(c);
  const strikeFilter = c.createBiquadFilter();
  strikeFilter.type = 'bandpass';
  strikeFilter.frequency.setValueAtTime(Math.min(nyquistSafe, 4350 * pitch), t);
  strikeFilter.Q.setValueAtTime(1.25, t);
  const strikeGain = c.createGain();
  strikeGain.gain.setValueAtTime(0.0001, t);
  strikeGain.gain.linearRampToValueAtTime(gain * 1.35, t + 0.0007);
  strikeGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.021);
  strikeSrc.connect(strikeFilter).connect(strikeGain).connect(out);
  strikeSrc.start(t);
  strikeSrc.stop(t + 0.03);

  // 2. FM stainless-steel tray CLANG (irrational 1 : 1.385 ratio)
  const fc = 1480 * pitch;
  const fm = fc * 1.385;
  const mod = c.createOscillator();
  const modGain = c.createGain();
  const carrier = c.createOscillator();
  const trayHp = c.createBiquadFilter();
  const trayEnv = c.createGain();

  mod.type = 'sine';
  mod.frequency.setValueAtTime(fm, t);
  // High modulation index on impact creates the unmistakable crunching metallic "CLANG!"
  modGain.gain.setValueAtTime(fc * 3.1, t);
  modGain.gain.exponentialRampToValueAtTime(fc * 0.22, t + 0.062 * ringScale);

  carrier.type = 'sine';
  carrier.frequency.setValueAtTime(fc, t);

  trayHp.type = 'highpass';
  trayHp.frequency.setValueAtTime(680, t);

  const trayDur = 0.165 * ringScale;
  trayEnv.gain.setValueAtTime(0.0001, t);
  trayEnv.gain.linearRampToValueAtTime(gain * 0.88 * trayWeight, t + 0.001);
  trayEnv.gain.exponentialRampToValueAtTime(gain * 0.26 * trayWeight, t + 0.038 * ringScale);
  trayEnv.gain.exponentialRampToValueAtTime(0.0001, t + trayDur);

  mod.connect(modGain).connect(carrier.frequency);
  carrier.connect(trayHp).connect(trayEnv).connect(out);

  mod.start(t);
  carrier.start(t);
  mod.stop(t + trayDur + 0.03);
  carrier.stop(t + trayDur + 0.03);

  // 2b. Second inharmonic steel tray mode (1.78x fc) — metallic plate beating!
  const trayBodyFreq = fc * 1.78;
  if (trayBodyFreq < nyquistSafe) {
    const tbOsc = c.createOscillator();
    const tbEnv = c.createGain();
    const tbDur = 0.13 * ringScale;
    tbOsc.type = 'triangle';
    tbOsc.frequency.setValueAtTime(trayBodyFreq, t);
    tbEnv.gain.setValueAtTime(0.0001, t);
    tbEnv.gain.linearRampToValueAtTime(gain * 0.42 * trayWeight, t + 0.001);
    tbEnv.gain.exponentialRampToValueAtTime(0.0001, t + tbDur);
    tbOsc.connect(tbEnv).connect(out);
    tbOsc.start(t);
    tbOsc.stop(t + tbDur + 0.025);
  }

  // 3. Inharmonic spinning coin-disc RING (3 Bessel-inspired modes: 1 : 1.472 : 2.082)
  const coinModes: Array<[number, number, number]> = [
    [3180 * pitch, 0.56, 0.175 * ringScale],
    [4680 * pitch, 0.38, 0.125 * ringScale],
    [6620 * pitch, 0.22, 0.078 * ringScale],
  ];
  for (const [freq, amp, dur] of coinModes) {
    if (freq >= nyquistSafe) continue;
    const osc = c.createOscillator();
    const env = c.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(Math.max(0.0002, gain * amp), t + 0.0009);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(env).connect(out);
    osc.start(t);
    osc.stop(t + dur + 0.025);
  }

  // 4. Optional physical tray bounce (coin hops and strikes steel a second time)
  if (opts.bounce) {
    const bounceAt = t + 0.046;
    scheduleCoinClang(c, out, bounceAt, {
      pitchScale: pitch * 1.075,
      gain: gain * 0.44,
      trayWeight: trayWeight * 0.68,
      bounce: false,
      ringScale: 0.74,
    });
  }
}

interface CoinCascadeOpts {
  count: number;
  start: number;
  end: number;
  gain: number;
  seed: number;
  /** Number of final coins that slow down slightly and bounce in the tray. */
  trailingBounces?: number;
  /** Initial heavy-steel tray bias (first coins slam onto bare metal tray). */
  heavyStart?: boolean;
  /** Optional swell point [0..1] where coin volume & steel clang accent surge. */
  surgeAt?: number;
}

/** Schedules a realistic cascading stream of coins pouring from a hopper chute. */
function scheduleCoinCascade(
  c: BaseAudioContext,
  out: AudioNode,
  opts: CoinCascadeOpts,
): void {
  const {
    count,
    start,
    end,
    gain,
    seed,
    trailingBounces = 1,
    heavyStart = true,
    surgeAt,
  } = opts;
  if (count <= 0) return;

  const mainCount = Math.max(1, count - trailingBounces);
  const span = Math.max(0.05, end - start);

  for (let i = 0; i < count; i++) {
    const r1 = hash01(seed * 97 + i * 13 + 1);
    const r2 = hash01(seed * 97 + i * 13 + 2);
    const r3 = hash01(seed * 97 + i * 13 + 3);

    let at: number;
    let isTrailer = false;

    if (i < mainCount) {
      const frac = mainCount === 1 ? 0 : i / Math.max(1, mainCount - 1);
      // Slight acceleration as coins tumble down the payout chute
      const curved = count >= 8 ? Math.pow(frac, 0.93) : frac;
      const jitter = count >= 4 ? (r1 - 0.5) * Math.min(0.017, (span / mainCount) * 0.3) : 0;
      at = Math.max(start, start + curved * (span * (trailingBounces > 0 ? 0.87 : 1)) + jitter);
    } else {
      isTrailer = true;
      const ti = i - mainCount;
      // Trailing stray coins land with charming wider spacing after the rush
      const tailStart = start + span * 0.91;
      at = tailStart + ti * (0.105 + r1 * 0.035);
    }

    // First coins hit bare steel tray; periodic heavy tray accents cut through dense showers
    const bareTray = heavyStart && i < Math.min(3, count);
    const heavyAccent = !bareTray && !isTrailer && i % 4 === 0;
    const surgeBoost = surgeAt !== undefined && i / count >= surgeAt ? 1.16 : 1.0;

    const pitchBase = bareTray
      ? 0.85 + r2 * 0.09 // heavy bare-steel tray CLANG
      : heavyAccent
        ? 0.84 + r2 * 0.1 // accented steel-tray CLANG amidst shower
        : isTrailer
          ? 0.96 + r2 * 0.14 // crisp stray settling coin
          : 1.02 + r2 * 0.16; // bright coin-on-coin silver clatter

    const trayWeight = bareTray
      ? 1.28
      : heavyAccent
        ? 1.22
        : isTrailer
          ? 1.08
          : 0.72 + r3 * 0.25;

    const coinGain =
      gain *
      surgeBoost *
      (bareTray ? 1.14 : heavyAccent ? 1.08 : isTrailer ? 0.92 : 0.82 + r3 * 0.26);

    scheduleCoinClang(c, out, at, {
      pitchScale: pitchBase,
      gain: coinGain,
      trayWeight,
      bounce: isTrailer || count <= 2,
      ringScale: bareTray || isTrailer ? 1.18 : heavyAccent ? 1.1 : 0.9 + r2 * 0.2,
    });
  }
}

// --- Musical / Arcade Reward Voices -----------------------------------------

/** Crisp arcade casino chime / bell (triangle fundamental + 2x & 3x sparkle). */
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

  // Sparkling octave overtone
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

  // Subtle 3rd harmonic bell ping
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

/**
 * Warm, punchy Vegas horn / synth-brass with carved lowpass filter envelope
 * so rich big-band chords sound full and exciting while leaving clean top-end
 * headroom for metallic coin-drop clangs to shine through!
 */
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
  // Subtle detuned unison chorus for big brass sheen
  o2.frequency.setValueAtTime(f * 1.004, t);

  flt.type = 'lowpass';
  // Keep brass peak warm (~1.0-2.9 kHz) so 3-6 kHz coin clangs sparkle effortlessly on top
  const peakCut = Math.min(2950, Math.max(980, f * 3.4 * bright));
  const settleCut = Math.min(1650, Math.max(620, f * 1.45));
  flt.frequency.setValueAtTime(Math.max(460, f * 1.2), t);
  flt.frequency.exponentialRampToValueAtTime(peakCut, t + Math.min(0.028, dur * 0.25));
  flt.frequency.exponentialRampToValueAtTime(settleCut, t + dur);
  flt.Q.setValueAtTime(1.15, t);

  env.gain.setValueAtTime(0.0001, t);
  env.gain.linearRampToValueAtTime(Math.max(0.0002, gain), t + 0.009);
  env.gain.setValueAtTime(Math.max(0.0002, gain * 0.84), t + Math.max(0.02, dur * 0.56));
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  o1.connect(flt);
  o2.connect(flt);
  flt.connect(env).connect(out);

  o1.start(t);
  o2.start(t);
  o1.stop(t + dur + 0.05);
  o2.stop(t + dur + 0.05);
}

/** Warm sub/punchy cabinet bass foundation for bigger paytable steps. */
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
  flt.frequency.setValueAtTime(440, t);
  flt.frequency.exponentialRampToValueAtTime(190, t + dur);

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

/** Celebratory rising crystalline air shimmer sweep. */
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
 * Returns the meta entry (including durationSec and duckMs).
 */
export function scheduleVideoPokerWin(
  c: BaseAudioContext,
  out: AudioNode,
  rank: PayingHandRank,
  t: number,
): VideoPokerWinMeta {
  const meta = VP_WIN_META[rank];

  switch (rank) {
    // ------------------------------------------------------------------------
    // STEP 1 · JACKS OR BETTER (1×) — crisp tidy 2-note chime + 2 bold coin clangs
    // ------------------------------------------------------------------------
    case 'pairJacksOrBetter': {
      chime(c, out, 72, t, 0.16, 0.082); // C5
      chime(c, out, 79, t + 0.08, 0.23, 0.092); // G5

      scheduleCoinCascade(c, out, {
        count: meta.coinDrops, // 2
        start: t + 0.075,
        end: t + 0.24,
        gain: meta.coinGain,
        seed: 11,
        trailingBounces: 1,
        heavyStart: true,
      });
      break;
    }

    // ------------------------------------------------------------------------
    // STEP 2 · TWO PAIR (3×) — perky 2+2 paired motif + 5 coin clangs
    // ------------------------------------------------------------------------
    case 'twoPair': {
      // Pair 1
      chime(c, out, 72, t, 0.14, 0.092); // C5
      chime(c, out, 76, t + 0.068, 0.15, 0.098); // E5
      // Pair 2 (lifts brightly to C6 with soft harmony)
      chime(c, out, 79, t + 0.17, 0.16, 0.102); // G5
      chime(c, out, 84, t + 0.245, 0.34, 0.112); // C6
      chime(c, out, 76, t + 0.245, 0.28, 0.048); // E5

      scheduleCoinCascade(c, out, {
        count: meta.coinDrops, // 5
        start: t + 0.09,
        end: t + 0.58,
        gain: meta.coinGain,
        seed: 22,
        trailingBounces: 2,
        heavyStart: true,
      });
      break;
    }

    // ------------------------------------------------------------------------
    // STEP 3 · THREE OF A KIND (4×) — punchy 3-strike pickup + brass landing + 9 clangs
    // ------------------------------------------------------------------------
    case 'threeKind': {
      // Three brisk rising strikes (C5-E5-G5)
      chime(c, out, 72, t, 0.13, 0.098);
      chime(c, out, 76, t + 0.062, 0.13, 0.104);
      chime(c, out, 79, t + 0.124, 0.14, 0.11);

      // Ringing chord landing with first taste of warm Vegas brass!
      brassChord(c, out, [60, 67], t + 0.2, 0.44, 0.052, 0.92); // C4 + G4
      chimeChord(c, out, [76, 79, 84], t + 0.2, 0.46, 0.088, 0.012); // E5-G5-C6
      chime(c, out, 88, t + 0.35, 0.34, 0.078); // E6 sparkle tag

      scheduleCoinCascade(c, out, {
        count: meta.coinDrops, // 9
        start: t + 0.11,
        end: t + 0.88,
        gain: meta.coinGain,
        seed: 33,
        trailingBounces: 2,
        heavyStart: true,
      });
      break;
    }

    // ------------------------------------------------------------------------
    // STEP 4 · STRAIGHT (5×) — crisp rising 7-note scalar run + brass 6/9 + 13 clangs
    // ------------------------------------------------------------------------
    case 'straight': {
      // Brisk major scale run — literally evokes a 5-card Straight!
      const run = [72, 74, 76, 77, 79, 81, 84]; // C5 D5 E5 F5 G5 A5 C6
      run.forEach((n, i) => {
        const at = t + i * 0.056;
        const isTop = i === run.length - 1;
        chime(c, out, n, at, isTop ? 0.56 : 0.16, isTop ? 0.12 : 0.092 + i * 0.004);
      });

      // Warm ascending bass & brass bloom on the top C6 landing
      const land = t + 0.336;
      bass(c, out, 48, land, 0.56, 0.12); // C3
      brassChord(c, out, [60, 64, 67, 72], land, 0.58, 0.054, 1.05);
      chime(c, out, 88, land + 0.09, 0.42, 0.082); // E6
      chime(c, out, 91, land + 0.17, 0.4, 0.074); // G6
      shimmerSweep(c, out, land, 0.42, 0.032, 2600, 6200);

      scheduleCoinCascade(c, out, {
        count: meta.coinDrops, // 13
        start: t + 0.12,
        end: t + 1.18,
        gain: meta.coinGain,
        seed: 44,
        trailingBounces: 2,
        heavyStart: true,
      });
      break;
    }

    // ------------------------------------------------------------------------
    // STEP 5 · FLUSH (9×) — gleaming arpeggio wave + lush chord bloom + 18 clangs
    // ------------------------------------------------------------------------
    case 'flush': {
      // Two brisk harmonic lift chords into a gleaming C major 9 bloom (9× payoff!)
      brassChord(c, out, [65, 69, 72], t, 0.2, 0.054, 0.96); // F major
      bass(c, out, 53, t, 0.2, 0.13); // F3

      brassChord(c, out, [67, 71, 74], t + 0.18, 0.2, 0.058, 1.05); // G major
      bass(c, out, 55, t + 0.18, 0.2, 0.14); // G3

      // Main gleaming Flush bloom at t+0.36
      const bloom = t + 0.36;
      bass(c, out, 48, bloom, 0.9, 0.16); // C3
      brassChord(c, out, [60, 64, 67, 71, 74], bloom, 0.88, 0.056, 1.12); // Cmaj9

      // Sweeping fluid harp/bell arpeggio wave (gleaming like 5 matching suits!)
      const wave = [72, 76, 79, 83, 84, 88, 91, 96]; // C5 E5 G5 B5 C6 E6 G6 C7
      wave.forEach((n, i) => {
        chime(c, out, n, t + 0.06 + i * 0.058, 0.42, 0.088 + i * 0.004);
      });
      // Sparkling tail cascade
      chimeChord(c, out, [84, 88, 91, 96], bloom + 0.36, 0.55, 0.07, 0.048);
      shimmerSweep(c, out, bloom - 0.04, 0.65, 0.045, 2200, 7400);

      scheduleCoinCascade(c, out, {
        count: meta.coinDrops, // 18
        start: t + 0.14,
        end: t + 1.52,
        gain: meta.coinGain,
        seed: 55,
        trailingBounces: 2,
        heavyStart: true,
        surgeAt: 0.28,
      });
      break;
    }

    // ------------------------------------------------------------------------
    // STEP 6 · FULL HOUSE (12×) — 3+2 Vegas horn fanfare + bell cascade + 25 clangs
    // ------------------------------------------------------------------------
    case 'fullHouse': {
      // Rhythmic 3 + 2 horn motif (echoes Full House: trips + pair!)
      const hits: Array<{ at: number; d: number; notes: number[]; bassNote: number; bright: number }> = [
        { at: 0.0, d: 0.11, notes: [67, 72, 76], bassNote: 48, bright: 1.05 }, // 1
        { at: 0.105, d: 0.11, notes: [67, 72, 76], bassNote: 48, bright: 1.08 }, // 2
        { at: 0.21, d: 0.13, notes: [67, 72, 76], bassNote: 48, bright: 1.12 }, // 3!
        { at: 0.35, d: 0.13, notes: [69, 74, 77], bassNote: 50, bright: 1.15 }, // +1
        { at: 0.48, d: 0.15, notes: [71, 74, 79], bassNote: 55, bright: 1.2 }, // +2!
      ];
      for (const h of hits) {
        brassChord(c, out, h.notes, t + h.at, h.d, 0.062, h.bright);
        bass(c, out, h.bassNote, t + h.at, h.d + 0.04, 0.155);
        chime(c, out, h.notes[h.notes.length - 1] + 12, t + h.at, h.d + 0.08, 0.072);
      }

      // Triumphant sustained Vegas climax chord
      const peak = t + 0.65;
      bass(c, out, 48, peak, 1.12, 0.19);
      brassChord(c, out, [60, 64, 67, 72, 76], peak, 1.08, 0.062, 1.22);

      // Gleaming upper arcade bell flourish
      [79, 84, 88, 91, 96, 100].forEach((n, i) => {
        chime(c, out, n, peak + 0.04 + i * 0.068, 0.52, 0.09);
      });
      shimmerSweep(c, out, peak, 0.8, 0.052, 2200, 7800);

      scheduleCoinCascade(c, out, {
        count: meta.coinDrops, // 25
        start: t + 0.15,
        end: t + 1.92,
        gain: meta.coinGain,
        seed: 66,
        trailingBounces: 2,
        heavyStart: true,
        surgeAt: 0.35,
      });
      break;
    }

    // ------------------------------------------------------------------------
    // STEP 7 · FOUR OF A KIND (25×) — 4 power-brass strikes + soaring jackpot fanfare + 34 clangs
    // ------------------------------------------------------------------------
    case 'fourKind': {
      // FOUR rising powerhouse Vegas horn strikes!
      const quads: Array<{ at: number; root: number; chord: number[]; top: number }> = [
        { at: 0.0, root: 48, chord: [60, 64, 67, 72], top: 84 }, // C
        { at: 0.145, root: 50, chord: [62, 66, 69, 74], top: 86 }, // D
        { at: 0.29, root: 52, chord: [64, 68, 71, 76], top: 88 }, // E
        { at: 0.435, root: 55, chord: [67, 71, 74, 79], top: 91 }, // G!
      ];
      quads.forEach((q, idx) => {
        brassChord(c, out, q.chord, t + q.at, 0.155, 0.066, 1.12 + idx * 0.07);
        bass(c, out, q.root, t + q.at, 0.17, 0.185);
        chime(c, out, q.top, t + q.at, 0.2, 0.09);
      });

      // Dramatic rapid pickup into towering C major 9 jackpot fanfare
      chime(c, out, 81, t + 0.61, 0.14, 0.096); // A5
      chime(c, out, 83, t + 0.69, 0.14, 0.102); // B5

      const peak = t + 0.78;
      bass(c, out, 48, peak, 1.38, 0.21); // C3
      brassChord(c, out, [60, 64, 67, 72, 74], peak, 1.32, 0.066, 1.28);

      // High-energy Vegas jackpot bell cascade
      const bells = [84, 88, 91, 96, 91, 96, 100, 103];
      bells.forEach((n, i) => {
        chime(c, out, n, peak + 0.02 + i * 0.072, 0.56, 0.09);
      });

      // Second triumphant brass accent punch near tail
      brassChord(c, out, [60, 67, 72, 76], peak + 0.62, 0.76, 0.056, 1.22);
      shimmerSweep(c, out, peak - 0.05, 0.95, 0.06, 2000, 8200);

      scheduleCoinCascade(c, out, {
        count: meta.coinDrops, // 34
        start: t + 0.14,
        end: t + 2.34,
        gain: meta.coinGain,
        seed: 77,
        trailingBounces: 2,
        heavyStart: true,
        surgeAt: 0.3,
      });
      break;
    }

    // ------------------------------------------------------------------------
    // STEP 8 · STRAIGHT FLUSH (50×) — rocket scale sweep + 2-phrase showband + 44 clangs
    // ------------------------------------------------------------------------
    case 'straightFlush': {
      // Blazing 8-note upward rocket sweep backed by rising brass swell
      const rocket = [72, 74, 76, 77, 79, 81, 83, 84];
      rocket.forEach((n, i) => {
        chime(c, out, n, t + i * 0.035, 0.18, 0.096 + i * 0.004);
      });
      bass(c, out, 48, t, 0.28, 0.16);
      shimmerSweep(c, out, t, 0.42, 0.056, 1800, 7600);

      // Phrase 1: Bold rising Vegas showband brass progression (C -> D -> E -> G7)
      const phrase1: Array<{ at: number; d: number; root: number; chord: number[] }> = [
        { at: 0.29, d: 0.19, root: 48, chord: [60, 64, 67, 72] },
        { at: 0.49, d: 0.19, root: 50, chord: [62, 66, 69, 74] },
        { at: 0.69, d: 0.19, root: 52, chord: [64, 68, 71, 76] },
        { at: 0.9, d: 0.26, root: 55, chord: [67, 71, 74, 77, 79] },
      ];
      phrase1.forEach((p, idx) => {
        brassChord(c, out, p.chord, t + p.at, p.d, 0.07, 1.18 + idx * 0.06);
        bass(c, out, p.root, t + p.at, p.d + 0.06, 0.21);
        chime(c, out, p.chord[p.chord.length - 1] + 12, t + p.at, p.d + 0.12, 0.094);
      });

      // Phrase 2: Big triumph hit -> energetic pickup -> towering sustained climax!
      const hit1 = t + 1.19;
      bass(c, out, 48, hit1, 0.34, 0.23);
      brassChord(c, out, [60, 64, 67, 72, 76], hit1, 0.32, 0.072, 1.3);
      chimeChord(c, out, [84, 88, 91], hit1, 0.36, 0.095, 0.018);

      // Brisk triumphant pickup (G5 - A5 - B5)
      [79, 81, 83].forEach((n, i) => {
        brass(c, out, n, t + 1.46 + i * 0.072, 0.11, 0.076, 1.28);
        chime(c, out, n + 12, t + 1.46 + i * 0.072, 0.15, 0.092);
      });

      const climax = t + 1.7;
      bass(c, out, 48, climax, 1.38, 0.24);
      brassChord(c, out, [60, 64, 67, 72, 74, 76], climax, 1.32, 0.068, 1.35);

      // Rapid twinkling jackpot strobe-bell cascade!
      const strobe = [84, 88, 91, 96, 88, 91, 96, 100, 96, 100, 103, 108];
      strobe.forEach((n, i) => {
        chime(c, out, n, climax + i * 0.062, 0.52, 0.088);
      });
      shimmerSweep(c, out, climax - 0.04, 1.1, 0.068, 2200, 8600);

      scheduleCoinCascade(c, out, {
        count: meta.coinDrops, // 44
        start: t + 0.18,
        end: t + 2.84,
        gain: meta.coinGain,
        seed: 88,
        trailingBounces: 2,
        heavyStart: true,
        surgeAt: 0.45,
      });
      break;
    }

    // ------------------------------------------------------------------------
    // STEP 9 · ROYAL FLUSH (250× / 800×) — Royal trumpet call + C→D key lift + 60-coin avalanche!
    // ------------------------------------------------------------------------
    case 'royalFlush': {
      // ACT 1: Iconic Regal Royal Trumpet Call (G4 - C5 - E5 - G5!!)
      const call: Array<{ at: number; d: number; notes: number[]; root: number }> = [
        { at: 0.0, d: 0.12, notes: [67, 79], root: 43 }, // G
        { at: 0.125, d: 0.12, notes: [72, 84], root: 48 }, // C
        { at: 0.25, d: 0.12, notes: [76, 88], root: 52 }, // E
        { at: 0.38, d: 0.35, notes: [60, 64, 67, 72, 76], root: 48 }, // Grand C major!
      ];
      call.forEach((s, i) => {
        brassChord(c, out, s.notes, t + s.at, s.d, i === 3 ? 0.072 : 0.084, 1.28);
        bass(c, out, s.root, t + s.at, s.d + 0.06, i === 3 ? 0.23 : 0.175);
        chime(c, out, s.notes[s.notes.length - 1] + 12, t + s.at, s.d + 0.12, 0.098);
      });
      shimmerSweep(c, out, t + 0.36, 0.48, 0.056, 2200, 7600);

      // ACT 2: Heroic rising progression building into euphoric C -> D MAJOR key modulation!
      const march: Array<{ at: number; d: number; root: number; chord: number[]; bell: number }> = [
        { at: 0.78, d: 0.22, root: 53, chord: [65, 69, 72, 77], bell: 89 }, // F major
        { at: 1.02, d: 0.22, root: 55, chord: [67, 71, 74, 79], bell: 91 }, // G major
        { at: 1.26, d: 0.22, root: 57, chord: [69, 73, 76, 81], bell: 93 }, // A major (bright lift!)
        { at: 1.5, d: 0.28, root: 57, chord: [69, 73, 76, 79, 81], bell: 97 }, // A7 tension!
      ];
      march.forEach((m, idx) => {
        brassChord(c, out, m.chord, t + m.at, m.d, 0.072, 1.24 + idx * 0.06);
        bass(c, out, m.root, t + m.at, m.d + 0.06, 0.225);
        chime(c, out, m.bell, t + m.at, m.d + 0.18, 0.098);
      });

      // ACT 3: EUPHORIC D MAJOR ROYAL JACKPOT CLIMAX (modulated up a whole step!)
      const royalClimax = t + 1.82;
      bass(c, out, 50, royalClimax, 1.7, 0.26); // D3 + sub D2
      brassChord(c, out, [62, 66, 69, 74, 78], royalClimax, 1.62, 0.074, 1.4);
      shimmerSweep(c, out, royalClimax - 0.05, 1.28, 0.08, 1900, 9000);

      // Soaring sparkling D major harp + jackpot bell choir cascade
      const harp = [74, 78, 81, 86, 90, 93, 98, 102, 105, 110]; // D5 up to D8!
      harp.forEach((n, i) => {
        chime(c, out, n, royalClimax + i * 0.05, 0.68, 0.092);
      });

      // Crowning royal brass & bell double-cadence punch ("DA-DAAA!!")
      const crownPre = royalClimax + 0.56;
      brassChord(c, out, [69, 73, 76, 81], crownPre, 0.16, 0.074, 1.35); // A major
      chimeChord(c, out, [93, 97, 100], crownPre, 0.2, 0.088, 0.015);

      const crown = royalClimax + 0.74;
      bass(c, out, 50, crown, 1.2, 0.26);
      brassChord(c, out, [62, 66, 69, 74, 78, 81], crown, 1.18, 0.068, 1.42);
      chimeChord(c, out, [86, 90, 93, 98, 102, 105], crown, 0.98, 0.085, 0.036);
      shimmerSweep(c, out, crown, 0.92, 0.068, 2600, 8800);

      // Nonstop silver-dollar metallic hopper avalanche surging at the D-major key lift!
      scheduleCoinCascade(c, out, {
        count: meta.coinDrops, // 60
        start: t + 0.18,
        end: t + 3.55,
        gain: meta.coinGain,
        seed: 99,
        trailingBounces: 3,
        heavyStart: true,
        surgeAt: 0.45,
      });
      break;
    }
  }

  return meta;
}
