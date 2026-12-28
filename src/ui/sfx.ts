/**
 * Synthesized machine audio — Web Audio only, no asset files.
 * Every sound is a tiny synth recipe (oscillators + filtered noise), so the
 * machines clack, chirp and fanfare like real hardware. Mute via settings.
 */
let ctx: AudioContext | null = null;
let muted = false;
let noiseBuf: AudioBuffer | null = null;

export function setMuted(m: boolean): void {
  muted = m;
}

function ac(): AudioContext | null {
  if (muted) return null;
  if (!ctx) {
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function noise(c: AudioContext): AudioBuffer {
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, Math.floor(c.sampleRate * 0.3), c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}

function tone(
  c: AudioContext,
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
  g.gain.exponentialRampToValueAtTime(gain, start + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  o.connect(g).connect(c.destination);
  o.start(start);
  o.stop(start + dur + 0.05);
}

/** Filtered noise burst — card slides, chip clicks. */
function swish(c: AudioContext, start: number, dur: number, gain: number, freq = 1800): void {
  const s = c.createBufferSource();
  s.buffer = noise(c);
  const f = c.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = 0.8;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, start);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  s.connect(f);
  f.connect(g);
  g.connect(c.destination);
  s.start(start);
  s.stop(start + dur + 0.05);
}

export const sfx = {
  click(): void {
    const c = ac();
    if (!c) return;
    tone(c, 950, c.currentTime, 0.045, 'square', 0.045);
  },

  chip(): void {
    const c = ac();
    if (!c) return;
    const t = c.currentTime;
    tone(c, 2400, t, 0.03, 'triangle', 0.07);
    swish(c, t, 0.05, 0.05, 3200);
  },

  /** Card sliding out of the shoe. */
  deal(): void {
    const c = ac();
    if (!c) return;
    swish(c, c.currentTime, 0.09, 0.11, 1500);
  },

  /** Card flipping over. */
  flip(): void {
    const c = ac();
    if (!c) return;
    swish(c, c.currentTime, 0.06, 0.09, 2600);
  },

  win(): void {
    const c = ac();
    if (!c) return;
    const t = c.currentTime;
    [523, 659, 784].forEach((f, i) => tone(c, f, t + i * 0.09, 0.15, 'triangle', 0.11));
  },

  bigWin(): void {
    const c = ac();
    if (!c) return;
    const t = c.currentTime;
    [523, 659, 784, 1047, 1319].forEach((f, i) => tone(c, f, t + i * 0.1, 0.22, 'triangle', 0.12));
  },

  blackjack(): void {
    const c = ac();
    if (!c) return;
    const t = c.currentTime;
    [392, 523, 659, 784].forEach((f, i) => tone(c, f, t + i * 0.08, 0.2, 'square', 0.055));
    tone(c, 1047, t + 0.36, 0.5, 'triangle', 0.12);
    tone(c, 1568, t + 0.36, 0.5, 'sine', 0.06);
  },

  lose(): void {
    const c = ac();
    if (!c) return;
    const t = c.currentTime;
    tone(c, 220, t, 0.18, 'sawtooth', 0.05, 165);
    tone(c, 150, t + 0.16, 0.26, 'sawtooth', 0.05, 110);
  },

  bust(): void {
    const c = ac();
    if (!c) return;
    const t = c.currentTime;
    tone(c, 170, t, 0.3, 'sawtooth', 0.08, 65);
    swish(c, t, 0.16, 0.07, 480);
  },

  push(): void {
    const c = ac();
    if (!c) return;
    tone(c, 440, c.currentTime, 0.09, 'sine', 0.06);
  },

  /** Rebate credits landing — bright sparkle arpeggio. */
  rebate(): void {
    const c = ac();
    if (!c) return;
    const t = c.currentTime;
    [1568, 2093, 2637, 3136, 2637, 3951].forEach((f, i) =>
      tone(c, f, t + i * 0.06, 0.13, 'sine', 0.06),
    );
  },
};
