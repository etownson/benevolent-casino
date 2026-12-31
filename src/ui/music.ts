/**
 * Ambient casino lounge soundtrack player — streams a rotating 3-track playlist
 * (casino1, casino2, casino3) through the shared Web Audio graph for click-free
 * fade-in/out, perceptual volume scaling, win-fanfare ducking, smooth track
 * rotation, and tab-visibility pause/resume.
 *
 * Reuses a single HTMLAudioElement across track transitions so playback remains
 * unlocked on Safari/iOS and the MediaElementAudioSourceNode stays wired cleanly.
 * Falls back to direct HTMLAudioElement.volume if Web Audio attachment fails.
 */
import casino1Url from '../assets/casino1.mp3';
import casino2Url from '../assets/casino2.mp3';
import casino3Url from '../assets/casino3.mp3';
import { getAudioContext } from './sfx';

export interface MusicTrack {
  id: string;
  title: string;
  subtitle: string;
  url: string;
}

export const MUSIC_TRACKS: readonly MusicTrack[] = [
  {
    id: 'casino1',
    title: 'Velvet Sanctuary',
    subtitle: 'Nocturnal felt piano & warm Rhodes',
    url: casino1Url,
  },
  {
    id: 'casino2',
    title: 'Grand Terrace Bossa',
    subtitle: 'Nylon-string guitar & resort strings',
    url: casino2Url,
  },
  {
    id: 'casino3',
    title: 'Midnight Velvet Groove',
    subtitle: 'Hollow-body jazz guitar & upright bass',
    url: casino3Url,
  },
] as const;

const DEFAULT_MUSIC_VOLUME = 0.45;
const DUCK_LEVEL = 0.28;
const MAX_MUSIC_GAIN = 0.65; // -3.7 dB ceiling against the -14.2 LUFS masters
const VOLUME_CURVE_EXPONENT = 1.45;
const PAUSE_FADE_MS = 95;
const SWITCH_FADE_MS = 75;
const INTER_TRACK_GAP_MS = 650;

let musicVolume = DEFAULT_MUSIC_VOLUME;
let currentTrackIdx = 0;
let loadedTrackIdx = -1;

let audioEl: HTMLAudioElement | null = null;
let mediaSource: MediaElementAudioSourceNode | null = null;
let mediaSourceFailed = false;
let musicGain: GainNode | null = null;
let duckGain: GainNode | null = null;

let userUnlocked = false;
let wantPlaying = false;
let playPending = false;
let playGen = 0;
let duckLevel = 1;
let duckTimer: ReturnType<typeof setTimeout> | null = null;
let duckUntilMs = 0;
let pauseTimer: ReturnType<typeof setTimeout> | null = null;
let gapTimer: ReturnType<typeof setTimeout> | null = null;
let switchTimer: ReturnType<typeof setTimeout> | null = null;

type TrackListener = (track: MusicTrack, index: number) => void;
const trackListeners = new Set<TrackListener>();

function isDocHidden(): boolean {
  return typeof document !== 'undefined' && Boolean(document.hidden);
}

function normalizeTrackIndex(idx: number): number {
  const n = MUSIC_TRACKS.length;
  return ((Math.floor(idx) % n) + n) % n;
}

function notifyTrackListeners(): void {
  const track = MUSIC_TRACKS[currentTrackIdx];
  for (const fn of trackListeners) {
    fn(track, currentTrackIdx);
  }
}

/**
 * Map the 0..1 UI slider to a perceptual linear gain calibrated so default
 * 45% (~-28 LUFS) sits warmly beneath card flips, chips, and coin pours while
 * 100% (~-18 LUFS) gives a rich full lounge volume without clipping.
 */
export function musicVolumeToGain(vol: number): number {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(vol) ? vol : DEFAULT_MUSIC_VOLUME));
  if (clamped <= 0.001) return 0;
  return Math.pow(clamped, VOLUME_CURVE_EXPONENT) * MAX_MUSIC_GAIN;
}

function clearPlaybackTimers(): void {
  if (pauseTimer !== null) {
    clearTimeout(pauseTimer);
    pauseTimer = null;
  }
  if (gapTimer !== null) {
    clearTimeout(gapTimer);
    gapTimer = null;
  }
  if (switchTimer !== null) {
    clearTimeout(switchTimer);
    switchTimer = null;
  }
}

function handleTrackEnded(): void {
  playPending = false;
  currentTrackIdx = normalizeTrackIndex(currentTrackIdx + 1);
  notifyTrackListeners();

  if (!wantPlaying || musicVolume <= 0.001 || isDocHidden()) {
    return;
  }

  // Brief velvet parlor breath between tracks before starting the next one.
  clearPlaybackTimers();
  gapTimer = setTimeout(() => {
    gapTimer = null;
    if (!wantPlaying || musicVolume <= 0.001 || isDocHidden()) return;
    beginPlayback(0.25, true);
  }, INTER_TRACK_GAP_MS);
}

function handleTrackError(): void {
  playPending = false;
  wantPlaying = false;
}

function ensureAudioElement(): HTMLAudioElement | null {
  if (audioEl) return audioEl;
  if (typeof Audio === 'undefined') return null;

  const track = MUSIC_TRACKS[currentTrackIdx];
  const el = new Audio(track.url);
  el.loop = false;
  el.preload = 'auto';
  loadedTrackIdx = currentTrackIdx;

  if (typeof el.addEventListener === 'function') {
    el.addEventListener('ended', handleTrackEnded);
    el.addEventListener('error', handleTrackError);
  }

  audioEl = el;
  return el;
}

function ensureGraph(
  el: HTMLAudioElement,
): { c: AudioContext; gain: GainNode; duck: GainNode } | null {
  if (mediaSourceFailed) return null;
  const c = getAudioContext();
  if (!c || typeof c.createMediaElementSource !== 'function') return null;

  if (!mediaSource) {
    try {
      mediaSource = c.createMediaElementSource(el);
      duckGain = c.createGain();
      duckGain.gain.value = duckLevel;
      musicGain = c.createGain();
      musicGain.gain.value = 0;
      mediaSource.connect(duckGain);
      duckGain.connect(musicGain);
      musicGain.connect(c.destination);
    } catch {
      mediaSourceFailed = true;
      mediaSource = null;
      duckGain = null;
      musicGain = null;
      return null;
    }
  }

  if (!musicGain || !duckGain) return null;
  return { c, gain: musicGain, duck: duckGain };
}

function applyDirectFallbackVolume(): void {
  if (!audioEl || mediaSource) return;
  audioEl.volume = Math.max(0, Math.min(1, musicVolumeToGain(musicVolume) * duckLevel));
}

function beginPlayback(fadeSec: number, forceLoadTrack = false): void {
  clearPlaybackTimers();
  if (musicVolume <= 0.001 || isDocHidden()) return;

  const el = ensureAudioElement();
  if (!el) return;

  const trackChanged = forceLoadTrack || loadedTrackIdx !== currentTrackIdx;
  if (trackChanged) {
    const track = MUSIC_TRACKS[currentTrackIdx];
    el.src = track.url;
    try {
      el.currentTime = 0;
    } catch {
      // Ignore if currentTime is not yet seekable before metadata loads.
    }
    loadedTrackIdx = currentTrackIdx;
  }

  const graph = ensureGraph(el);
  wantPlaying = true;
  const targetGain = musicVolumeToGain(musicVolume);

  if (graph) {
    el.volume = 1;
    const tau = Math.max(0.015, fadeSec / 3);
    graph.gain.gain.setTargetAtTime(targetGain, graph.c.currentTime, tau);
    graph.duck.gain.setTargetAtTime(duckLevel, graph.c.currentTime, 0.04);
  } else {
    applyDirectFallbackVolume();
  }

  if (trackChanged || (el.paused && !playPending)) {
    const gen = ++playGen;
    playPending = true;
    try {
      const p = el.play();
      if (p && typeof p.then === 'function') {
        p.then(
          () => {
            if (gen !== playGen) return;
            playPending = false;
            if (!wantPlaying) {
              el.pause();
            }
          },
          () => {
            if (gen !== playGen) return;
            // Autoplay blocked or interrupted — allow the next user gesture to retry cleanly.
            playPending = false;
            wantPlaying = false;
          },
        );
      } else {
        playPending = false;
      }
    } catch {
      playPending = false;
      wantPlaying = false;
    }
  }
}

function suspendPlayback(immediate = false): void {
  wantPlaying = false;
  clearPlaybackTimers();
  if (!audioEl) return;

  if (musicGain && !immediate) {
    const c = getAudioContext();
    if (c) {
      musicGain.gain.setTargetAtTime(0, c.currentTime, 0.025);
      pauseTimer = setTimeout(() => {
        pauseTimer = null;
        if (!wantPlaying && audioEl && !playPending) {
          audioEl.pause();
        }
      }, PAUSE_FADE_MS);
      return;
    }
  }

  if (musicGain) {
    const c = getAudioContext();
    if (c) {
      if (typeof musicGain.gain.cancelScheduledValues === 'function') {
        musicGain.gain.cancelScheduledValues(c.currentTime);
      }
      musicGain.gain.setValueAtTime(0, c.currentTime);
    }
  }
  if (!playPending) {
    audioEl.pause();
  }
}

/** Switch to a specific playlist track index with a brief click-free fade. */
export function selectMusicTrack(index: number): MusicTrack {
  const nextIdx = normalizeTrackIndex(index);
  currentTrackIdx = nextIdx;
  notifyTrackListeners();

  // Manual track selection counts as a user gesture, while still respecting mute.
  userUnlocked = true;
  clearPlaybackTimers();

  if (musicVolume <= 0.001 || isDocHidden()) {
    return MUSIC_TRACKS[currentTrackIdx];
  }

  if (audioEl && !audioEl.paused && musicGain) {
    const c = getAudioContext();
    if (c) {
      musicGain.gain.setTargetAtTime(0, c.currentTime, 0.02);
      switchTimer = setTimeout(() => {
        switchTimer = null;
        if (musicVolume > 0.001 && !isDocHidden()) {
          beginPlayback(0.25, true);
        }
      }, SWITCH_FADE_MS);
      return MUSIC_TRACKS[currentTrackIdx];
    }
  }

  beginPlayback(0.25, true);
  return MUSIC_TRACKS[currentTrackIdx];
}

export function nextMusicTrack(): MusicTrack {
  return selectMusicTrack(currentTrackIdx + 1);
}

export function prevMusicTrack(): MusicTrack {
  return selectMusicTrack(currentTrackIdx - 1);
}

export function getCurrentMusicTrack(): { track: MusicTrack; index: number; total: number } {
  return {
    track: MUSIC_TRACKS[currentTrackIdx],
    index: currentTrackIdx,
    total: MUSIC_TRACKS.length,
  };
}

/** Subscribe to active track changes (used by SettingsModal Now Playing bar). */
export function subscribeMusicTrack(listener: TrackListener): () => void {
  trackListeners.add(listener);
  return () => {
    trackListeners.delete(listener);
  };
}

export function startMusic(): void {
  userUnlocked = true;
  if (musicVolume <= 0.001 || isDocHidden()) return;
  // Already playing (or waiting in the brief gap between tracks); ensure AudioContext stays resumed.
  if (wantPlaying && (gapTimer !== null || switchTimer !== null || (audioEl && !audioEl.paused))) {
    if (mediaSource) getAudioContext();
    return;
  }
  beginPlayback(0.45);
}

export function stopMusic(): void {
  suspendPlayback(false);
}

export function setMusicVolume(vol: number): void {
  musicVolume = Math.max(0, Math.min(1, Number.isFinite(vol) ? vol : DEFAULT_MUSIC_VOLUME));

  if (musicVolume <= 0.001) {
    suspendPlayback(false);
    return;
  }

  const targetGain = musicVolumeToGain(musicVolume);
  if (wantPlaying) {
    if (musicGain) {
      const c = getAudioContext();
      if (c) {
        musicGain.gain.setTargetAtTime(targetGain, c.currentTime, 0.04);
      }
    } else {
      applyDirectFallbackVolume();
    }
  } else if (userUnlocked && !isDocHidden()) {
    beginPlayback(0.35);
  }
}

export function getMusicVolume(): number {
  return musicVolume;
}

/** Gently lower music volume during a big win fanfare, then swell back up. */
export function duckMusic(durationMs = 1500): void {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return;
  const targetUntil = Date.now() + durationMs;
  if (duckTimer !== null && targetUntil <= duckUntilMs) return;

  duckUntilMs = targetUntil;
  duckLevel = DUCK_LEVEL;

  if (duckGain) {
    const c = getAudioContext();
    if (c) duckGain.gain.setTargetAtTime(DUCK_LEVEL, c.currentTime, 0.05);
  } else {
    applyDirectFallbackVolume();
  }

  if (duckTimer !== null) clearTimeout(duckTimer);
  duckTimer = setTimeout(() => {
    duckTimer = null;
    duckUntilMs = 0;
    duckLevel = 1;
    if (duckGain) {
      const ac = getAudioContext();
      if (ac) duckGain.gain.setTargetAtTime(1, ac.currentTime, 0.28);
    } else {
      applyDirectFallbackVolume();
    }
  }, durationMs);
}

/** Wire user-gesture unlock + tab-visibility pause/resume handling. */
export function attachMusicLifecycle(): () => void {
  const unlock = () => {
    startMusic();
  };
  const onVis = () => {
    if (isDocHidden()) {
      suspendPlayback(false);
    } else if (userUnlocked && musicVolume > 0.001) {
      beginPlayback(0.4);
    }
  };

  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
  document.addEventListener('visibilitychange', onVis);

  return () => {
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
    document.removeEventListener('visibilitychange', onVis);
    suspendPlayback(true);
  };
}

/** Internal test helper to reset singleton module state between test cases. */
export function _resetMusicForTests(): void {
  clearPlaybackTimers();
  if (duckTimer !== null) {
    clearTimeout(duckTimer);
    duckTimer = null;
  }
  if (audioEl) {
    if (typeof audioEl.removeEventListener === 'function') {
      audioEl.removeEventListener('ended', handleTrackEnded);
      audioEl.removeEventListener('error', handleTrackError);
    }
    try {
      audioEl.pause();
    } catch {
      // Ignore mock cleanup errors
    }
  }
  trackListeners.clear();
  musicVolume = DEFAULT_MUSIC_VOLUME;
  currentTrackIdx = 0;
  loadedTrackIdx = -1;
  audioEl = null;
  mediaSource = null;
  mediaSourceFailed = false;
  musicGain = null;
  duckGain = null;
  userUnlocked = false;
  wantPlaying = false;
  playPending = false;
  playGen = 0;
  duckLevel = 1;
  duckUntilMs = 0;
}
