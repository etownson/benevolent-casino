/**
 * Zingy, upbeat procedural casino lounge-arcade soundtrack — pure Web Audio API.
 *
 * A 16-bar cheerful jazz-funk / electro-swing loop in F major (~120 BPM):
 *   - Warm Rhodes-style electric piano chords (soft filtered sine + triangle)
 *   - Bouncy walking synth-upright bass
 *   - Zingy vibraphone / marimba melody with catchy A & B sections
 *   - Crisp light brushed jazz percussion (swing hi-hat + gentle warm kick)
 *
 * Starts automatically on the first user gesture, obeys musicVolume (0..1),
 * ducks gently during huge jackpot fanfares, and pauses when the tab is hidden.
 */
import { getAudioContext } from './sfx';

let musicVolume = 0.45;
let musicGain: GainNode | null = null;
let duckGain: GainNode | null = null;
let musicNoise: AudioBuffer | null = null;
let schedulerId: number | null = null;
let nextStepTime = 0;
let currentStep = 0; // 128 eighth-note steps = 16 bars of 4/4
let running = false;
let userUnlocked = false;
let duckTimer: number | null = null;
let duckUntilMs = 0;

const BPM = 120;
const EIGHTH = 60 / BPM / 2; // 0.25s per eighth-note grid slot
const SWING_RATIO = 0.58; // bouncy swing feel on off-beats
const LOOKAHEAD_SEC = 0.18;
const TOTAL_STEPS = 128; // 16 bars × 8 eighth-notes

/** Convert MIDI note number to frequency in Hz. */
function midi(n: number): number {
  return 440 * Math.pow(2, (n - 69) / 12);
}

// 16-bar cheerful casino jazz-funk progression in F major (one chord per bar)
// Each entry: [bassRoot, walkNotes (4 quarter-note bass MIDI), chordVoicing MIDI[]]
interface BarHarmony {
  walk: [number, number, number, number];
  chord: number[];
}

const BARS: BarHarmony[] = [
  // A1: Fmaj7 -> Dm7 -> Gm7 -> C9
  { walk: [41, 45, 48, 50], chord: [57, 60, 64, 67] }, // Fmaj9
  { walk: [50, 48, 45, 43], chord: [57, 60, 62, 65] }, // Dm7
  { walk: [43, 46, 50, 49], chord: [58, 62, 65, 69] }, // Gm9
  { walk: [48, 52, 55, 53], chord: [58, 62, 64, 67] }, // C9
  // A2: Fmaj7 -> D7 -> Gm7 -> C13
  { walk: [41, 45, 48, 52], chord: [57, 60, 64, 69] }, // Fmaj7
  { walk: [50, 54, 57, 55], chord: [60, 62, 66, 69] }, // D7
  { walk: [43, 46, 50, 53], chord: [58, 62, 65, 67] }, // Gm7
  { walk: [48, 50, 52, 47], chord: [58, 62, 64, 69] }, // C13
  // B1: Bbmaj7 -> Bdim7 -> Am7 -> D7
  { walk: [46, 50, 53, 55], chord: [62, 65, 69, 72] }, // Bbmaj9
  { walk: [47, 50, 53, 56], chord: [62, 65, 68, 71] }, // Bdim7
  { walk: [45, 48, 52, 55], chord: [60, 64, 67, 71] }, // Am9
  { walk: [50, 54, 57, 55], chord: [60, 62, 66, 69] }, // D7
  // B2: Gm7 -> C9 -> Fmaj7 -> Gm7 / C9 turnaround
  { walk: [43, 46, 50, 53], chord: [58, 62, 65, 69] }, // Gm9
  { walk: [48, 52, 55, 58], chord: [58, 62, 64, 67] }, // C9
  { walk: [41, 45, 48, 50], chord: [57, 60, 64, 67] }, // Fmaj9
  { walk: [43, 46, 48, 52], chord: [58, 62, 64, 69] }, // C13 turnaround
];

// Zingy vibraphone / marimba lead melody (MIDI notes per 8th-note step, 0 = rest).
// Playful, upbeat, lounge-arcade motif with generous breathing room so it never fatigues.
const MELODY: number[] = [
  // Bar 0 (Fmaj7)
  72, 0, 77, 79, 81, 0, 77, 0,
  // Bar 1 (Dm7)
  74, 0, 77, 0, 72, 0, 69, 0,
  // Bar 2 (Gm7)
  70, 0, 74, 77, 79, 0, 77, 74,
  // Bar 3 (C9)
  76, 0, 72, 0, 0, 0, 72, 74,
  // Bar 4 (Fmaj7)
  77, 0, 81, 0, 84, 0, 81, 79,
  // Bar 5 (D7)
  78, 0, 81, 74, 0, 0, 74, 77,
  // Bar 6 (Gm7)
  79, 0, 77, 74, 77, 0, 74, 70,
  // Bar 7 (C13)
  72, 0, 76, 79, 77, 0, 0, 0,
  // Bar 8 (Bbmaj7) — bright sunny lift!
  81, 0, 82, 0, 86, 0, 82, 81,
  // Bar 9 (Bdim7)
  80, 0, 83, 0, 80, 0, 77, 0,
  // Bar 10 (Am7)
  76, 0, 79, 81, 84, 0, 79, 0,
  // Bar 11 (D7)
  78, 0, 81, 0, 74, 0, 0, 0,
  // Bar 12 (Gm7)
  77, 0, 79, 81, 82, 0, 79, 77,
  // Bar 13 (C9)
  76, 0, 79, 82, 81, 0, 79, 76,
  // Bar 14 (Fmaj7)
  77, 0, 81, 84, 86, 0, 84, 0,
  // Bar 15 (Turnaround)
  81, 79, 77, 0, 76, 0, 74, 0,
];

function ensureNodes(): { c: AudioContext; out: GainNode } | null {
  const c = getAudioContext();
  if (!c) return null;
  if (!musicGain || !duckGain) {
    duckGain = c.createGain();
    duckGain.gain.value = 1;
    musicGain = c.createGain();
    musicGain.gain.value = musicVolume * 0.36;
    duckGain.connect(musicGain);
    musicGain.connect(c.destination);
  }
  return { c, out: duckGain };
}

function getNoise(c: AudioContext): AudioBuffer {
  if (!musicNoise) {
    musicNoise = c.createBuffer(1, Math.floor(c.sampleRate * 0.2), c.sampleRate);
    const d = musicNoise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return musicNoise;
}

function playBass(c: AudioContext, out: AudioNode, note: number, t: number, dur: number): void {
  const o = c.createOscillator();
  const f = c.createBiquadFilter();
  const g = c.createGain();
  o.type = 'triangle';
  o.frequency.setValueAtTime(midi(note), t);
  f.type = 'lowpass';
  f.frequency.setValueAtTime(520, t);
  f.frequency.exponentialRampToValueAtTime(190, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.32, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(f).connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.04);
}

function playChord(c: AudioContext, out: AudioNode, notes: number[], t: number, dur: number): void {
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(1600, t);
  f.frequency.exponentialRampToValueAtTime(850, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.085, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  f.connect(g).connect(out);

  for (const n of notes) {
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(midi(n), t);
    o.connect(f);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
}

function playLead(c: AudioContext, out: AudioNode, note: number, t: number): void {
  const freq = midi(note);
  // Warm vibraphone/marimba bell pluck
  const o1 = c.createOscillator();
  const o2 = c.createOscillator();
  const g1 = c.createGain();
  const g2 = c.createGain();
  o1.type = 'sine';
  o1.frequency.setValueAtTime(freq, t);
  o2.type = 'triangle';
  o2.frequency.setValueAtTime(freq * 2, t);

  g1.gain.setValueAtTime(0.0001, t);
  g1.gain.linearRampToValueAtTime(0.14, t + 0.008);
  g1.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);

  g2.gain.setValueAtTime(0.0001, t);
  g2.gain.linearRampToValueAtTime(0.04, t + 0.004);
  g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);

  o1.connect(g1).connect(out);
  o2.connect(g2).connect(out);
  o1.start(t);
  o2.start(t);
  o1.stop(t + 0.36);
  o2.stop(t + 0.14);
}

function playKick(c: AudioContext, out: AudioNode, t: number): void {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(125, t);
  o.frequency.exponentialRampToValueAtTime(46, t + 0.11);
  g.gain.setValueAtTime(0.24, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.16);
}

function playHat(c: AudioContext, out: AudioNode, t: number, accent: boolean): void {
  const s = c.createBufferSource();
  s.buffer = getNoise(c);
  const f = c.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = 6800;
  const g = c.createGain();
  const dur = accent ? 0.065 : 0.032;
  g.gain.setValueAtTime(accent ? 0.065 : 0.032, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(out);
  s.start(t);
  s.stop(t + dur + 0.02);
}

function scheduleStep(c: AudioContext, out: AudioNode, step: number, t: number): void {
  const barIdx = Math.floor(step / 8) % BARS.length;
  const beatInBar = step % 8; // 0..7 eighth notes
  const bar = BARS[barIdx];

  // Walking bass on every quarter note (steps 0, 2, 4, 6)
  if (beatInBar % 2 === 0) {
    const q = beatInBar / 2;
    playBass(c, out, bar.walk[q], t, EIGHTH * 1.85);
  }

  // Syncopated lounge Rhodes comping: beats 0 (long), 3 (upbeat stab), 6 (soft bounce)
  if (beatInBar === 0) {
    playChord(c, out, bar.chord, t, EIGHTH * 2.4);
  } else if (beatInBar === 3) {
    playChord(c, out, bar.chord, t, EIGHTH * 1.4);
  } else if (beatInBar === 6 && barIdx % 2 === 1) {
    playChord(c, out, bar.chord, t, EIGHTH * 1.1);
  }

  // Zingy vibraphone melody
  const mel = MELODY[step % MELODY.length];
  if (mel > 0) {
    playLead(c, out, mel, t);
  }

  // Light bouncy percussion
  if (beatInBar === 0 || beatInBar === 4) {
    playKick(c, out, t);
  }
  if (beatInBar === 2 || beatInBar === 6) {
    playHat(c, out, t, true);
  } else if (beatInBar === 3 || beatInBar === 7) {
    playHat(c, out, t, false);
  }
}

function tick(): void {
  if (!running || document.hidden || musicVolume <= 0.001) return;
  const nodes = ensureNodes();
  if (!nodes) return;
  const { c, out } = nodes;
  if (c.state !== 'running') return;

  // Catch up cleanly if the tab was throttled
  if (nextStepTime < c.currentTime - 0.5) {
    nextStepTime = c.currentTime + 0.05;
  }

  while (nextStepTime < c.currentTime + LOOKAHEAD_SEC) {
    scheduleStep(c, out, currentStep, nextStepTime);
    const isEven = currentStep % 2 === 0;
    const stepDur = isEven ? EIGHTH * 2 * SWING_RATIO : EIGHTH * 2 * (1 - SWING_RATIO);
    nextStepTime += stepDur;
    currentStep = (currentStep + 1) % TOTAL_STEPS;
  }
}

export function startMusic(): void {
  userUnlocked = true;
  if (musicVolume <= 0.001) return;
  const nodes = ensureNodes();
  if (!nodes) return;
  if (!running) {
    running = true;
    nextStepTime = nodes.c.currentTime + 0.08;
    if (schedulerId === null) {
      schedulerId = window.setInterval(tick, 75);
    }
  }
}

export function stopMusic(): void {
  running = false;
  if (schedulerId !== null) {
    window.clearInterval(schedulerId);
    schedulerId = null;
  }
}

export function setMusicVolume(vol: number): void {
  musicVolume = Math.max(0, Math.min(1, Number.isFinite(vol) ? vol : 0.45));
  if (musicGain) {
    const c = getAudioContext();
    if (c) {
      musicGain.gain.setTargetAtTime(musicVolume * 0.36, c.currentTime, 0.04);
    }
  }
  if (musicVolume <= 0.001) {
    stopMusic();
  } else if (userUnlocked && !running) {
    startMusic();
  }
}

export function getMusicVolume(): number {
  return musicVolume;
}

/** Gently lower music volume during a big win fanfare, then swell back up. */
export function duckMusic(durationMs = 1500): void {
  if (!duckGain) return;
  const c = getAudioContext();
  if (!c) return;
  const targetUntil = Date.now() + durationMs;
  if (duckTimer !== null && targetUntil <= duckUntilMs) return;
  duckUntilMs = targetUntil;
  duckGain.gain.setTargetAtTime(0.28, c.currentTime, 0.05);
  if (duckTimer !== null) window.clearTimeout(duckTimer);
  duckTimer = window.setTimeout(() => {
    duckTimer = null;
    duckUntilMs = 0;
    if (duckGain) {
      const ac = getAudioContext();
      if (ac) duckGain.gain.setTargetAtTime(1, ac.currentTime, 0.25);
    }
  }, durationMs);
}

/** Wire one-time user gesture unlock + tab-visibility handling. */
export function attachMusicLifecycle(): () => void {
  const unlock = () => {
    startMusic();
  };
  const onVis = () => {
    if (!document.hidden && userUnlocked && musicVolume > 0.001 && !running) {
      startMusic();
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
  document.addEventListener('visibilitychange', onVis);
  return () => {
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
    document.removeEventListener('visibilitychange', onVis);
    stopMusic();
  };
}
