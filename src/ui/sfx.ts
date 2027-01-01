/**
 * Synthesized machine audio — Web Audio only, no asset files.
 * Layered synth recipes with master SFX volume control, soft limiting,
 * generic tiered win candy, and 9-step escalating Video Poker paytable rewards.
 */
import { HandRank } from '../core/videopoker/types';
import slotCoinsUrl from '../assets/slot-coins.mp3';
import {
  isPayingHandRank,
  scheduleCoinDrop,
  scheduleSampledCoinPour,
  scheduleVideoPokerWin,
  VideoPokerWinMeta,
} from './vpSfx';

let ctx: AudioContext | null = null;
let sfxInput: AudioNode | null = null;
let sfxGain: GainNode | null = null;
let activeVpWinGain: GainNode | null = null;
let coinPayoutBuffer: AudioBuffer | null = null;
let coinPayoutLoadStarted = false;
let sfxVolume = 0.75;
let noiseBuf: AudioBuffer | null = null;

function startCoinDecode(c: AudioContext): void {
  if (coinPayoutBuffer || coinPayoutLoadStarted) return;
  if (typeof fetch !== 'function') return;
  coinPayoutLoadStarted = true;
  void fetch(slotCoinsUrl)
    .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(`HTTP ${res.status}`))))
    .then((arr) => c.decodeAudioData(arr))
    .then((decoded) => {
      coinPayoutBuffer = decoded;
    })
    .catch(() => {
      // Allow retry if initial fetch failed; synth fallback covers any gap.
      coinPayoutLoadStarted = false;
    });
}

/** Decode & cache the real CC0 slot-machine coin payout sample once. */
export function preloadVideoPokerAudio(): void {
  if (coinPayoutBuffer || coinPayoutLoadStarted) return;
  const c = getAudioContext();
  if (c) startCoinDecode(c);
}

/** Shared AudioContext getter (also used by music.ts). */
export function getAudioContext(): AudioContext | null {
  if (!ctx) {
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined);
  }
  // Kick off background decode of the CC0 slot coin sample as soon as audio unlocks.
  startCoinDecode(ctx);
  return ctx;
}

export function setSfxVolume(vol: number): void {
  sfxVolume = Math.max(0, Math.min(1, Number.isFinite(vol) ? vol : 0.75));
  if (sfxGain && ctx) {
    sfxGain.gain.setTargetAtTime(sfxVolume, ctx.currentTime, 0.02);
  }
}

export function getSfxVolume(): number {
  return sfxVolume;
}

/** Legacy mute shim (maps to volume 0 / 0.75). */
export function setMuted(m: boolean): void {
  setSfxVolume(m ? 0 : sfxVolume > 0 ? sfxVolume : 0.75);
}

function bus(): { c: AudioContext; out: AudioNode } | null {
  if (sfxVolume <= 0.001) return null;
  const c = getAudioContext();
  if (!c) return null;
  if (!sfxGain || !sfxInput) {
    sfxGain = c.createGain();
    sfxGain.gain.value = sfxVolume;
    sfxGain.connect(c.destination);
    if (typeof c.createDynamicsCompressor === 'function') {
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -9;
      comp.knee.value = 14;
      comp.ratio.value = 6;
      comp.attack.value = 0.003;
      comp.release.value = 0.12;
      comp.connect(sfxGain);
      sfxInput = comp;
    } else {
      sfxInput = sfxGain;
    }
  }
  return { c, out: sfxInput };
}

function noise(c: AudioContext): AudioBuffer {
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, Math.floor(c.sampleRate * 0.4), c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}

function tone(
  c: AudioContext,
  out: AudioNode,
  freq: number,
  start: number,
  dur: number,
  type: OscillatorType,
  gain: number,
  endFreq?: number,
): void {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, start);
  if (endFreq !== undefined) o.frequency.exponentialRampToValueAtTime(endFreq, start + dur);
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  o.connect(g).connect(out);
  o.start(start);
  o.stop(start + dur + 0.06);
}

/** Filtered noise burst — card slides, chip clicks, shimmer air. */
function swish(
  c: AudioContext,
  out: AudioNode,
  start: number,
  dur: number,
  gain: number,
  freq = 1800,
  q = 0.8,
): void {
  const s = c.createBufferSource();
  s.buffer = noise(c);
  const f = c.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(Math.max(0.0002, gain), start);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  s.connect(f);
  f.connect(g);
  g.connect(out);
  s.start(start);
  s.stop(start + dur + 0.06);
}

/** Metallic casino coin clink at time t. */
function coinClink(c: AudioContext, out: AudioNode, t: number, pitchScale = 1, gain = 0.07): void {
  tone(c, out, 2637 * pitchScale, t, 0.075, 'sine', gain);
  tone(c, out, 3951 * pitchScale, t, 0.055, 'triangle', gain * 0.55);
  tone(c, out, 5274 * pitchScale, t + 0.006, 0.04, 'sine', gain * 0.3);
}

/**
 * Recorded slot-machine coin payout (same sample as Video Poker wins),
 * with the synthesized dispenser as a fallback until the sample decodes.
 */
function winCoinPour(c: AudioContext, out: AudioNode, start: number, durSec: number, gain: number): void {
  if (coinPayoutBuffer && coinPayoutBuffer.duration > 0.2) {
    scheduleSampledCoinPour(c, out, coinPayoutBuffer, { start, durSec, gain });
  } else {
    scheduleCoinDrop(c, out, start, { bareTray: true, settleBounce: true });
  }
}

export const sfx = {
  click(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    tone(b.c, b.out, 1100, t, 0.035, 'triangle', 0.055, 760);
  },

  hold(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    tone(b.c, b.out, 784, t, 0.05, 'triangle', 0.07);
    tone(b.c, b.out, 1175, t + 0.035, 0.07, 'sine', 0.07);
  },

  unhold(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    tone(b.c, b.out, 660, t, 0.05, 'triangle', 0.055, 440);
  },

  chip(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    tone(b.c, b.out, 2750, t, 0.032, 'triangle', 0.085);
    tone(b.c, b.out, 4120, t + 0.01, 0.025, 'sine', 0.045);
    swish(b.c, b.out, t, 0.045, 0.055, 3400, 1.4);
  },

  /** Card sliding out of the shoe. */
  deal(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    swish(b.c, b.out, t, 0.085, 0.12, 1650, 0.9);
    tone(b.c, b.out, 280, t, 0.035, 'sine', 0.035, 140);
  },

  /** Card flipping over. */
  flip(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    swish(b.c, b.out, t, 0.065, 0.1, 2800, 1.1);
  },

  /** Cheerful small win — crisp coin clink + bright major triad. */
  win(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      tone(b.c, b.out, f, t + i * 0.065, 0.16, 'triangle', 0.1);
      tone(b.c, b.out, f * 2, t + i * 0.065, 0.11, 'sine', 0.035);
    });
    coinClink(b.c, b.out, t + 0.08, 1.0, 0.06);
    coinClink(b.c, b.out, t + 0.19, 1.08, 0.06);
  },

  /** Medium win (2:1 21, Trips, Straight, Flush) — lively brass-bell run + coin burst. */
  mediumWin(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    const notes = [523.25, 659.25, 783.99, 987.77, 1046.5, 1318.5];
    notes.forEach((f, i) => {
      tone(b.c, b.out, f, t + i * 0.06, 0.22, 'triangle', 0.11);
      tone(b.c, b.out, f * 2, t + i * 0.06, 0.14, 'sine', 0.04);
    });
    for (let i = 0; i < 5; i++) {
      coinClink(b.c, b.out, t + 0.12 + i * 0.075, 0.96 + (i % 3) * 0.09, 0.07);
    }
  },

  /** Big win (Full House, Quads, Straight Flush, 3:1 Natural BJ) — radiant jackpot fanfare! */
  bigWin(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    // Fanfare brass chord hit + sparkling upper arpeggio
    const melody = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98, 2093.0];
    melody.forEach((f, i) => {
      tone(b.c, b.out, f, t + i * 0.07, 0.28, 'triangle', 0.12);
      tone(b.c, b.out, f * 0.5, t + i * 0.07, 0.25, 'sawtooth', 0.025);
    });
    // Final shimmering chord
    [523.25, 659.25, 783.99, 1046.5, 1567.98].forEach((f) => {
      tone(b.c, b.out, f, t + 0.52, 0.65, 'triangle', 0.075);
      tone(b.c, b.out, f * 2, t + 0.52, 0.55, 'sine', 0.03);
    });
    // Coin waterfall
    for (let i = 0; i < 9; i++) {
      coinClink(b.c, b.out, t + 0.18 + i * 0.065, 0.92 + (i % 4) * 0.08, 0.075);
    }
  },

  /** Natural 3:1 Blackjack fanfare — punchy Vegas horn stabs + golden shimmer! */
  blackjack(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    const stabs = [
      { f: 392.0, at: 0.0, d: 0.14 },
      { f: 523.25, at: 0.09, d: 0.14 },
      { f: 659.25, at: 0.18, d: 0.16 },
      { f: 783.99, at: 0.27, d: 0.18 },
    ];
    for (const s of stabs) {
      tone(b.c, b.out, s.f, t + s.at, s.d, 'sawtooth', 0.045);
      tone(b.c, b.out, s.f * 2, t + s.at, s.d, 'triangle', 0.095);
    }
    // Triumphant sustain chord
    [523.25, 659.25, 783.99, 1046.5, 1567.98].forEach((f) => {
      tone(b.c, b.out, f, t + 0.38, 0.72, 'triangle', 0.085);
      tone(b.c, b.out, f * 2, t + 0.38, 0.55, 'sine', 0.035);
    });
    winCoinPour(b.c, b.out, t + 0.22, 1.5, 0.95);
  },

  /** Blackjack small win — same melody as win(), with real slot-machine coin pour. */
  blackjackWin(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      tone(b.c, b.out, f, t + i * 0.065, 0.16, 'triangle', 0.1);
      tone(b.c, b.out, f * 2, t + i * 0.065, 0.11, 'sine', 0.035);
    });
    winCoinPour(b.c, b.out, t + 0.08, 0.48, 0.85);
  },

  /** Blackjack 21 (2:1) — same melody as mediumWin(), with real slot-machine coin pour. */
  blackjack21(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    const notes = [523.25, 659.25, 783.99, 987.77, 1046.5, 1318.5];
    notes.forEach((f, i) => {
      tone(b.c, b.out, f, t + i * 0.06, 0.22, 'triangle', 0.11);
      tone(b.c, b.out, f * 2, t + i * 0.06, 0.14, 'sine', 0.04);
    });
    winCoinPour(b.c, b.out, t + 0.12, 0.82, 0.9);
  },

  /** Blackjack big table win — same melody as bigWin(), with real slot-machine coin pour. */
  blackjackBigWin(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    const melody = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98, 2093.0];
    melody.forEach((f, i) => {
      tone(b.c, b.out, f, t + i * 0.07, 0.28, 'triangle', 0.12);
      tone(b.c, b.out, f * 0.5, t + i * 0.07, 0.25, 'sawtooth', 0.025);
    });
    [523.25, 659.25, 783.99, 1046.5, 1567.98].forEach((f) => {
      tone(b.c, b.out, f, t + 0.52, 0.65, 'triangle', 0.075);
      tone(b.c, b.out, f * 2, t + 0.52, 0.55, 'sine', 0.03);
    });
    winCoinPour(b.c, b.out, t + 0.18, 1.15, 0.95);
  },

  /** Mega win (Royal Flush, Grand Prize Unlock, Benevolence Family Finale) — full casino spectacle! */
  megaWin(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    const fanfare = [
      { notes: [523.25, 659.25, 783.99], at: 0.0, d: 0.2 },
      { notes: [587.33, 739.99, 880.0], at: 0.18, d: 0.2 },
      { notes: [659.25, 830.61, 987.77], at: 0.36, d: 0.2 },
      { notes: [698.46, 880.0, 1046.5], at: 0.54, d: 0.24 },
      { notes: [783.99, 987.77, 1174.66, 1567.98], at: 0.76, d: 0.32 },
      { notes: [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98, 2093.0], at: 1.04, d: 1.1 },
    ];
    for (const step of fanfare) {
      for (const f of step.notes) {
        tone(b.c, b.out, f, t + step.at, step.d, 'triangle', 0.075);
        tone(b.c, b.out, f * 0.5, t + step.at, step.d * 0.85, 'sawtooth', 0.018);
      }
    }
    for (let i = 0; i < 16; i++) {
      coinClink(b.c, b.out, t + 0.2 + i * 0.075, 0.9 + (i % 5) * 0.07, 0.075);
    }
    swish(b.c, b.out, t + 1.0, 0.5, 0.06, 4800, 0.6);
  },

  /** Old-style casino coin dispense burst (uses real CC0 sample once decoded). */
  coinDrop(): void {
    const b = bus();
    if (!b) return;
    if (coinPayoutBuffer) {
      scheduleSampledCoinPour(b.c, b.out, coinPayoutBuffer, {
        start: b.c.currentTime,
        durSec: 0.48,
        gain: 0.85,
      });
    } else {
      scheduleCoinDrop(b.c, b.out, b.c.currentTime, { bareTray: true, settleBounce: true });
    }
  },

  /**
   * Escalating 9-step Video Poker win reward — every paytable rung from
   * Jacks or Better through Royal Flush plays a distinctly bigger musical
   * reward layered with real recorded old-style slot-machine coin dispensing.
   */
  videoPokerWin(rank: HandRank): VideoPokerWinMeta | null {
    if (!isPayingHandRank(rank)) return null;
    const b = bus();
    if (!b) return null;
    const t = b.c.currentTime;

    // Smoothly fade any still-ringing prior Video Poker win so rapid hands never clash.
    if (activeVpWinGain) {
      const prev = activeVpWinGain;
      try {
        prev.gain.cancelScheduledValues(t);
        prev.gain.setValueAtTime(Math.max(0.0001, prev.gain.value), t);
        prev.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
      } catch {
        // Ignore if context state prevents scheduling.
      }
    }

    const winBus = b.c.createGain();
    winBus.gain.setValueAtTime(1, t);
    winBus.connect(b.out);
    activeVpWinGain = winBus;

    return scheduleVideoPokerWin(b.c, winBus, rank, t, coinPayoutBuffer);
  },

  /** Gentle, comedic, non-punishing miss. */
  lose(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    tone(b.c, b.out, 310, t, 0.14, 'triangle', 0.06, 250);
    tone(b.c, b.out, 235, t + 0.12, 0.2, 'triangle', 0.055, 185);
  },

  bust(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    tone(b.c, b.out, 220, t, 0.24, 'sawtooth', 0.05, 95);
    swish(b.c, b.out, t, 0.14, 0.06, 520, 1.0);
  },

  push(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    tone(b.c, b.out, 440, t, 0.08, 'sine', 0.06);
    tone(b.c, b.out, 554.37, t + 0.07, 0.08, 'sine', 0.045);
  },

  /** Rebate credits landing — heavenly sparkle harp. */
  rebate(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    [1046.5, 1318.5, 1567.98, 2093.0, 2637.0, 3135.96].forEach((f, i) =>
      tone(b.c, b.out, f, t + i * 0.055, 0.2, 'sine', 0.065),
    );
  },

  /** Cheerful airport/casino PA ding-dong for BCC prize teases. */
  tease(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    tone(b.c, b.out, 880, t, 0.24, 'sine', 0.065);
    tone(b.c, b.out, 1108.73, t + 0.16, 0.34, 'sine', 0.07);
    tone(b.c, b.out, 1760, t + 0.16, 0.22, 'sine', 0.025);
  },

  /** Theme unlock sparkle sweep. */
  unlock(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98, 2093.0, 2637.0].forEach((f, i) => {
      tone(b.c, b.out, f, t + i * 0.05, 0.26, 'sine', 0.075);
      tone(b.c, b.out, f * 0.5, t + i * 0.05, 0.22, 'triangle', 0.045);
    });
  },

  /** BCC AI™ taking the wheel — sleek futuristic neural-link chime. */
  aiEngage(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    [587.33, 880.0, 1174.66, 1567.98].forEach((f, i) => {
      tone(b.c, b.out, f, t + i * 0.055, 0.16, 'sine', 0.075);
      tone(b.c, b.out, f * 1.5, t + i * 0.055, 0.1, 'triangle', 0.025);
    });
  },

  /** BCC AI™ returning manual control — polite descending handoff tone. */
  aiDisengage(): void {
    const b = bus();
    if (!b) return;
    const t = b.c.currentTime;
    tone(b.c, b.out, 987.77, t, 0.12, 'sine', 0.065);
    tone(b.c, b.out, 659.25, t + 0.08, 0.18, 'triangle', 0.06);
  },
};
