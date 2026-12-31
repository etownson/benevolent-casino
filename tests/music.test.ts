/**
 * Ambient casino music playlist tests (src/ui/music.ts).
 *
 * Verifies perceptual volume scaling, 3-track rotating playlist on a single
 * unlocked HTMLAudioElement, Web Audio MediaElementAudioSourceNode routing,
 * smooth mute/unmute, longest-window win ducking, manual track switching,
 * autoplay rejection recovery, pending-play pause race protection,
 * tab-visibility pause/resume, and direct HTMLAudioElement.volume fallback.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as sfxMod from '../src/ui/sfx';
import {
  _resetMusicForTests,
  attachMusicLifecycle,
  duckMusic,
  getCurrentMusicTrack,
  getMusicVolume,
  MUSIC_TRACKS,
  musicVolumeToGain,
  nextMusicTrack,
  prevMusicTrack,
  selectMusicTrack,
  setMusicVolume,
  startMusic,
  stopMusic,
  subscribeMusicTrack,
} from '../src/ui/music';

interface ParamCall {
  op: 'setTarget' | 'setValue' | 'cancel';
  value?: number;
  time: number;
  tau?: number;
}

function makeMockParam(initial = 0) {
  const calls: ParamCall[] = [];
  return {
    value: initial,
    calls,
    setTargetAtTime(v: number, t: number, tau: number) {
      this.value = v;
      calls.push({ op: 'setTarget', value: v, time: t, tau });
      return this;
    },
    setValueAtTime(v: number, t: number) {
      this.value = v;
      calls.push({ op: 'setValue', value: v, time: t });
      return this;
    },
    cancelScheduledValues(t: number) {
      calls.push({ op: 'cancel', time: t });
      return this;
    },
  };
}

class MockAudio {
  static instances: MockAudio[] = [];
  static nextPlayImpl: (() => Promise<void>) | null = null;

  src: string;
  loop = false;
  preload = '';
  volume = 1;
  currentTime = 0;
  paused = true;
  playCount = 0;
  pauseCount = 0;
  private listeners = new Map<string, Set<() => void>>();

  constructor(src = '') {
    this.src = src;
    MockAudio.instances.push(this);
  }

  addEventListener(type: string, fn: () => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }

  removeEventListener(type: string, fn: () => void): void {
    this.listeners.get(type)?.delete(fn);
  }

  emit(type: string): void {
    if (type === 'ended') this.paused = true;
    for (const fn of this.listeners.get(type) ?? []) fn();
  }

  play(): Promise<void> {
    this.playCount += 1;
    if (MockAudio.nextPlayImpl) {
      const fn = MockAudio.nextPlayImpl;
      MockAudio.nextPlayImpl = null;
      return fn().then(() => {
        this.paused = false;
      });
    }
    this.paused = false;
    return Promise.resolve();
  }

  pause(): void {
    this.pauseCount += 1;
    this.paused = true;
  }
}

function makeMockAudioContext(opts: { throwOnMediaSource?: boolean } = {}) {
  const gains: Array<{ gain: ReturnType<typeof makeMockParam> }> = [];
  let mediaSourceCalls = 0;

  const ctx = {
    currentTime: 10,
    state: 'running',
    destination: {},
    createGain() {
      const node = {
        gain: makeMockParam(1),
        connect<D>(dest: D) {
          return dest;
        },
      };
      gains.push(node);
      return node;
    },
    createMediaElementSource(_el: HTMLAudioElement) {
      mediaSourceCalls += 1;
      if (opts.throwOnMediaSource) {
        throw new Error('MediaElementAudioSourceNode unsupported');
      }
      return {
        connect<D>(dest: D) {
          return dest;
        },
      };
    },
  };

  return {
    ctx: ctx as unknown as AudioContext,
    getGains: () => gains,
    getMediaSourceCalls: () => mediaSourceCalls,
  };
}

function installDomStubs() {
  const winListeners = new Map<string, Set<() => void>>();
  const docListeners = new Map<string, Set<() => void>>();
  let hidden = false;

  const fakeWindow = {
    addEventListener(type: string, fn: () => void) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      winListeners.get(type)?.delete(fn);
    },
  };

  const fakeDocument = {
    get hidden() {
      return hidden;
    },
    addEventListener(type: string, fn: () => void) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      docListeners.get(type)?.delete(fn);
    },
  };

  vi.stubGlobal('window', fakeWindow);
  vi.stubGlobal('document', fakeDocument);

  return {
    dispatchWindow(type: string) {
      for (const fn of winListeners.get(type) ?? []) fn();
    },
    setHidden(v: boolean) {
      hidden = v;
      for (const fn of docListeners.get('visibilitychange') ?? []) fn();
    },
    listenerCounts() {
      let win = 0;
      let doc = 0;
      for (const s of winListeners.values()) win += s.size;
      for (const s of docListeners.values()) doc += s.size;
      return { win, doc };
    },
  };
}

describe('ambient casino music playlist', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    MockAudio.instances = [];
    MockAudio.nextPlayImpl = null;
    vi.stubGlobal('Audio', MockAudio);
    _resetMusicForTests();
  });

  afterEach(() => {
    _resetMusicForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('registers all 3 distinct lounge tracks and calibrates gain monotonically', () => {
    expect(MUSIC_TRACKS).toHaveLength(3);
    expect(MUSIC_TRACKS.map((t) => t.id)).toEqual(['casino1', 'casino2', 'casino3']);

    expect(musicVolumeToGain(0)).toBe(0);
    expect(musicVolumeToGain(-0.5)).toBe(0);
    expect(musicVolumeToGain(0.0005)).toBe(0);

    const gLow = musicVolumeToGain(0.2);
    const gDefault = musicVolumeToGain(0.45);
    const gHigh = musicVolumeToGain(0.8);
    const gMax = musicVolumeToGain(1);

    expect(gLow).toBeGreaterThan(0);
    expect(gDefault).toBeGreaterThan(gLow);
    expect(gDefault).toBeCloseTo(0.204, 2); // ~-13.8 dB against -14.2 LUFS masters
    expect(gHigh).toBeGreaterThan(gDefault);
    expect(gMax).toBeCloseTo(0.65, 5);
    expect(musicVolumeToGain(5)).toBe(gMax);
    expect(musicVolumeToGain(Number.NaN)).toBeCloseTo(gDefault, 5);
  });

  it('does not touch Audio or AudioContext before a user gesture', () => {
    const spy = vi.spyOn(sfxMod, 'getAudioContext');
    setMusicVolume(0.6);
    expect(getMusicVolume()).toBe(0.6);
    expect(MockAudio.instances).toHaveLength(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it('rotates through all 3 tracks on a single Audio element and notifies listeners', async () => {
    const mockAc = makeMockAudioContext();
    vi.spyOn(sfxMod, 'getAudioContext').mockReturnValue(mockAc.ctx);
    const seen: string[] = [];
    const unsub = subscribeMusicTrack((track) => seen.push(track.id));

    startMusic();
    await Promise.resolve();

    expect(MockAudio.instances).toHaveLength(1);
    const el = MockAudio.instances[0];
    expect(el.src).toContain('casino1.mp3');
    expect(el.loop).toBe(false);
    expect(el.preload).toBe('auto');
    expect(el.volume).toBe(1);
    expect(el.paused).toBe(false);
    expect(mockAc.getMediaSourceCalls()).toBe(1);

    // Track 1 ends -> waits brief parlor breath -> plays Track 2 on same element
    el.emit('ended');
    expect(getCurrentMusicTrack().track.id).toBe('casino2');
    expect(seen).toEqual(['casino2']);
    expect(el.paused).toBe(true); // breathing gap before Track 2 starts

    vi.advanceTimersByTime(650);
    await Promise.resolve();
    expect(el.src).toContain('casino2.mp3');
    expect(el.paused).toBe(false);

    // Track 2 ends -> Track 3
    el.emit('ended');
    vi.advanceTimersByTime(650);
    await Promise.resolve();
    expect(el.src).toContain('casino3.mp3');
    expect(getCurrentMusicTrack().index).toBe(2);

    // Track 3 ends -> wraps back to Track 1
    el.emit('ended');
    vi.advanceTimersByTime(650);
    await Promise.resolve();
    expect(el.src).toContain('casino1.mp3');
    expect(getCurrentMusicTrack().index).toBe(0);

    expect(MockAudio.instances).toHaveLength(1);
    expect(mockAc.getMediaSourceCalls()).toBe(1);
    expect(seen).toEqual(['casino2', 'casino3', 'casino1']);
    unsub();
  });

  it('supports manual next/prev/select track switching with click-free fade and mute respect', async () => {
    const mockAc = makeMockAudioContext();
    vi.spyOn(sfxMod, 'getAudioContext').mockReturnValue(mockAc.ctx);

    startMusic();
    await Promise.resolve();
    const el = MockAudio.instances[0];
    const [, musicNode] = mockAc.getGains();

    // Manual skip fades out then loads Track 2
    nextMusicTrack();
    expect(getCurrentMusicTrack().track.id).toBe('casino2');
    expect(musicNode.gain.value).toBe(0);
    vi.advanceTimersByTime(75);
    await Promise.resolve();
    expect(el.src).toContain('casino2.mp3');
    expect(el.paused).toBe(false);
    expect(musicNode.gain.value).toBeCloseTo(musicVolumeToGain(0.45), 5);

    // Rapid double-skip cancels intermediate swap and lands cleanly on Track 1 (wrap)
    nextMusicTrack(); // -> casino3
    nextMusicTrack(); // -> casino1
    vi.advanceTimersByTime(75);
    await Promise.resolve();
    expect(el.src).toContain('casino1.mp3');
    expect(getCurrentMusicTrack().track.id).toBe('casino1');

    // prevMusicTrack wraps backward to casino3
    prevMusicTrack();
    vi.advanceTimersByTime(75);
    await Promise.resolve();
    expect(el.src).toContain('casino3.mp3');

    // While muted, selecting a track updates the active track without unmuting
    setMusicVolume(0);
    vi.advanceTimersByTime(100);
    expect(el.paused).toBe(true);

    selectMusicTrack(1);
    vi.advanceTimersByTime(100);
    expect(getCurrentMusicTrack().track.id).toBe('casino2');
    expect(el.paused).toBe(true);

    // Unmuting loads and plays the newly selected track
    setMusicVolume(0.5);
    await Promise.resolve();
    expect(el.src).toContain('casino2.mp3');
    expect(el.paused).toBe(false);
  });

  it('handles volume changes, longest-window ducking, and mute/unmute', async () => {
    const mockAc = makeMockAudioContext();
    vi.spyOn(sfxMod, 'getAudioContext').mockReturnValue(mockAc.ctx);

    startMusic();
    await Promise.resolve();
    const el = MockAudio.instances[0];
    const [duckNode, musicNode] = mockAc.getGains();

    setMusicVolume(0.8);
    expect(musicNode.gain.value).toBeCloseTo(musicVolumeToGain(0.8), 5);

    duckMusic(2000);
    expect(duckNode.gain.value).toBeCloseTo(0.28, 5);
    vi.advanceTimersByTime(500);
    duckMusic(500); // ends earlier than active duck -> ignored
    vi.advanceTimersByTime(1000);
    expect(duckNode.gain.value).toBeCloseTo(0.28, 5);
    vi.advanceTimersByTime(500);
    expect(duckNode.gain.value).toBe(1);

    setMusicVolume(0);
    expect(musicNode.gain.value).toBe(0);
    vi.advanceTimersByTime(100);
    expect(el.paused).toBe(true);
  });

  it('recovers cleanly when autoplay is blocked on the first gesture', async () => {
    const mockAc = makeMockAudioContext();
    vi.spyOn(sfxMod, 'getAudioContext').mockReturnValue(mockAc.ctx);

    MockAudio.nextPlayImpl = () => Promise.reject(new Error('NotAllowedError'));
    startMusic();
    await Promise.resolve();
    await Promise.resolve();

    const el = MockAudio.instances[0];
    expect(el.paused).toBe(true);

    startMusic();
    await Promise.resolve();
    expect(el.paused).toBe(false);
    expect(el.playCount).toBe(2);
  });

  it('pauses safely if stopMusic() happens while play() promise is still pending', async () => {
    const mockAc = makeMockAudioContext();
    vi.spyOn(sfxMod, 'getAudioContext').mockReturnValue(mockAc.ctx);

    let resolvePlay!: () => void;
    MockAudio.nextPlayImpl = () =>
      new Promise<void>((res) => {
        resolvePlay = res;
      });

    startMusic();
    const el = MockAudio.instances[0];
    stopMusic();
    vi.advanceTimersByTime(150);
    expect(el.pauseCount).toBe(0);

    resolvePlay();
    await Promise.resolve();
    await Promise.resolve();
    expect(el.paused).toBe(true);
    expect(el.pauseCount).toBe(1);
  });

  it('unlocks via lifecycle events, pauses on tab hide (including mid-gap), resumes on show, and cleans up', async () => {
    const dom = installDomStubs();
    const mockAc = makeMockAudioContext();
    vi.spyOn(sfxMod, 'getAudioContext').mockReturnValue(mockAc.ctx);

    const detach = attachMusicLifecycle();
    expect(dom.listenerCounts()).toEqual({ win: 2, doc: 1 });

    dom.dispatchWindow('pointerdown');
    await Promise.resolve();
    const el = MockAudio.instances[0];
    expect(el.paused).toBe(false);

    // Hide tab while playing -> fades out and pauses
    dom.setHidden(true);
    vi.advanceTimersByTime(100);
    expect(el.paused).toBe(true);

    // Show tab -> resumes automatically
    dom.setHidden(false);
    await Promise.resolve();
    expect(el.paused).toBe(false);

    // Hide tab during inter-track breathing gap -> next track waits until tab is visible again
    el.emit('ended');
    expect(getCurrentMusicTrack().track.id).toBe('casino2');
    dom.setHidden(true);
    vi.advanceTimersByTime(1000);
    expect(el.paused).toBe(true);

    dom.setHidden(false);
    await Promise.resolve();
    expect(el.src).toContain('casino2.mp3');
    expect(el.paused).toBe(false);

    detach();
    expect(dom.listenerCounts()).toEqual({ win: 0, doc: 0 });
    expect(el.paused).toBe(true);
  });

  it('falls back to HTMLAudioElement.volume when MediaElementAudioSourceNode fails', async () => {
    const mockAc = makeMockAudioContext({ throwOnMediaSource: true });
    vi.spyOn(sfxMod, 'getAudioContext').mockReturnValue(mockAc.ctx);

    startMusic();
    await Promise.resolve();
    const el = MockAudio.instances[0];
    expect(el.paused).toBe(false);
    expect(el.volume).toBeCloseTo(musicVolumeToGain(0.45), 5);

    duckMusic(1000);
    expect(el.volume).toBeCloseTo(musicVolumeToGain(0.45) * 0.28, 5);
    vi.advanceTimersByTime(1000);
    expect(el.volume).toBeCloseTo(musicVolumeToGain(0.45), 5);
  });
});
