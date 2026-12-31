/**
 * Video Poker 9-step escalating paytable SFX verification.
 *
 * Ensures every paying hand on the Jacks or Better paytable has a distinct,
 * strictly escalating sound reward in both real-sample playback mode
 * (src/assets/slot-coins.mp3) and synth fallback mode, and that all Web Audio
 * scheduling parameters are valid (finite, non-negative times, strictly
 * positive exponential targets).
 */
import { describe, expect, it } from 'vitest';
import { JOB_BENEVOLENT, payoutFor } from '../src/core/videopoker/types';
import {
  VP_PAYTABLE_ORDER,
  getVideoPokerWinMeta,
  isPayingHandRank,
  scheduleCoinDrop,
  scheduleSampledCoinPour,
  scheduleVideoPokerWin,
} from '../src/ui/vpSfx';

interface ScheduledEvent {
  kind: 'osc' | 'noise' | 'sample';
  start: number;
  stop: number;
  freq?: number;
}

/** Minimal mock BaseAudioContext that validates all Web Audio API invariants. */
function makeMockAudioContext(sampleRate = 44100) {
  const events: ScheduledEvent[] = [];
  let filterCount = 0;

  function makeParam(initial = 0, onSet?: (v: number) => void) {
    return {
      value: initial,
      setValueAtTime(v: number, t: number) {
        expect(Number.isFinite(v)).toBe(true);
        expect(Number.isFinite(t)).toBe(true);
        expect(t).toBeGreaterThanOrEqual(0);
        this.value = v;
        onSet?.(v);
        return this;
      },
      linearRampToValueAtTime(v: number, t: number) {
        expect(Number.isFinite(v)).toBe(true);
        expect(Number.isFinite(t)).toBe(true);
        expect(t).toBeGreaterThanOrEqual(0);
        this.value = v;
        return this;
      },
      exponentialRampToValueAtTime(v: number, t: number) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThan(0); // Web Audio throws RangeError for <= 0
        expect(Number.isFinite(t)).toBe(true);
        expect(t).toBeGreaterThanOrEqual(0);
        this.value = v;
        return this;
      },
      cancelScheduledValues(t: number) {
        expect(Number.isFinite(t)).toBe(true);
        return this;
      },
    };
  }

  function makeNode<T extends object>(extra: T): T & { connect: <D>(dest: D) => D } {
    return {
      connect<D>(dest: D) {
        return dest;
      },
      ...extra,
    };
  }

  const fakeSampleBuf = {
    numberOfChannels: 1,
    length: Math.floor(sampleRate * 3.82),
    duration: 3.82,
    sampleRate,
    getChannelData: () => new Float32Array(Math.floor(sampleRate * 3.82)),
  } as unknown as AudioBuffer;

  const ctx = {
    sampleRate,
    createBuffer(channels: number, length: number) {
      const data = new Float32Array(length);
      return {
        numberOfChannels: channels,
        length,
        duration: length / sampleRate,
        sampleRate,
        getChannelData: () => data,
      };
    },
    createGain() {
      return makeNode({ gain: makeParam(1) });
    },
    createBiquadFilter() {
      filterCount += 1;
      return makeNode({
        type: 'lowpass',
        frequency: makeParam(1000),
        Q: makeParam(1),
        gain: makeParam(0),
      });
    },
    createOscillator() {
      const rec: ScheduledEvent = { kind: 'osc', start: -1, stop: -1, freq: 440 };
      return makeNode({
        type: 'sine',
        frequency: makeParam(440, (v) => {
          rec.freq = v;
        }),
        start(t = 0) {
          expect(Number.isFinite(t)).toBe(true);
          expect(t).toBeGreaterThanOrEqual(0);
          rec.start = t;
          events.push(rec);
        },
        stop(t = 0) {
          expect(Number.isFinite(t)).toBe(true);
          expect(t).toBeGreaterThan(rec.start);
          rec.stop = t;
        },
      });
    },
    createBufferSource() {
      const rec: ScheduledEvent = { kind: 'noise', start: -1, stop: -1 };
      const node = {
        connect<D>(dest: D) {
          return dest;
        },
        buffer: null as AudioBuffer | null,
        loop: false,
        playbackRate: makeParam(1),
        start(t = 0, offset?: number, dur?: number) {
          expect(Number.isFinite(t)).toBe(true);
          expect(t).toBeGreaterThanOrEqual(0);
          if (offset !== undefined) expect(offset).toBeGreaterThanOrEqual(0);
          if (dur !== undefined) expect(dur).toBeGreaterThan(0);
          rec.kind = node.buffer === fakeSampleBuf ? 'sample' : 'noise';
          rec.start = t;
          events.push(rec);
        },
        stop(t = 0) {
          expect(Number.isFinite(t)).toBe(true);
          expect(t).toBeGreaterThan(rec.start);
          rec.stop = t;
        },
      };
      return node;
    },
  };

  return {
    ctx: ctx as unknown as BaseAudioContext,
    out: makeNode({}) as unknown as AudioNode,
    fakeSampleBuf,
    getEvents: () => events,
    getFilterCount: () => filterCount,
  };
}

describe('video poker 9-step escalating paytable SFX', () => {
  it('covers all 9 paying hand ranks in exact ascending paytable order', () => {
    expect(VP_PAYTABLE_ORDER).toHaveLength(9);
    expect(isPayingHandRank('highCard')).toBe(false);
    expect(isPayingHandRank(null)).toBe(false);
    expect(isPayingHandRank(undefined)).toBe(false);

    let prevPay = 0;
    for (let i = 0; i < VP_PAYTABLE_ORDER.length; i++) {
      const rank = VP_PAYTABLE_ORDER[i];
      expect(isPayingHandRank(rank)).toBe(true);
      const meta = getVideoPokerWinMeta(rank);
      expect(meta.step).toBe(i + 1);
      const pay = payoutFor(JOB_BENEVOLENT, rank, 5);
      expect(pay).toBeGreaterThan(prevPay);
      prevPay = pay;
    }
  });

  it('strictly escalates duration, coin pour length, sample gain, and scheduled span with real sample buffer', () => {
    const measured = VP_PAYTABLE_ORDER.map((rank) => {
      const mock = makeMockAudioContext();
      const t0 = 1.5;
      const meta = scheduleVideoPokerWin(mock.ctx, mock.out, rank, t0, mock.fakeSampleBuf);
      const events = mock.getEvents();
      const sampleEvents = events.filter((e) => e.kind === 'sample');
      const oscCount = events.filter((e) => e.kind === 'osc').length;
      const maxStop = Math.max(...events.map((e) => e.stop));
      const minStart = Math.min(...events.map((e) => e.start));

      expect(minStart).toBeGreaterThanOrEqual(t0);
      expect(sampleEvents.length).toBeGreaterThanOrEqual(1);

      return {
        rank,
        meta,
        oscCount,
        sampleCount: sampleEvents.length,
        spanSec: maxStop - t0,
      };
    });

    for (let i = 1; i < measured.length; i++) {
      const prev = measured[i - 1];
      const cur = measured[i];

      expect(cur.meta.durationSec).toBeGreaterThan(prev.meta.durationSec);
      expect(cur.meta.coinDurSec).toBeGreaterThan(prev.meta.coinDurSec);
      expect(cur.meta.coinDrops).toBeGreaterThan(prev.meta.coinDrops);
      expect(cur.meta.sampleGain).toBeGreaterThan(prev.meta.sampleGain);
      expect(cur.meta.duckMs).toBeGreaterThanOrEqual(prev.meta.duckMs);
      expect(cur.spanSec).toBeGreaterThan(prev.spanSec);
      expect(cur.oscCount).toBeGreaterThan(prev.oscCount);
    }

    // Royal Flush layers an extended pour + second hopper stream at climax
    expect(measured[measured.length - 1].sampleCount).toBeGreaterThanOrEqual(3);
  });

  it('also strictly escalates cleanly in synth fallback mode before the sample finishes decoding', () => {
    const measured = VP_PAYTABLE_ORDER.map((rank) => {
      const mock = makeMockAudioContext();
      const t0 = 1.0;
      const meta = scheduleVideoPokerWin(mock.ctx, mock.out, rank, t0, null);
      const events = mock.getEvents();
      const maxStop = Math.max(...events.map((e) => e.stop));
      return {
        meta,
        oscCount: events.filter((e) => e.kind === 'osc').length,
        noiseCount: events.filter((e) => e.kind === 'noise').length,
        spanSec: maxStop - t0,
      };
    });

    for (let i = 1; i < measured.length; i++) {
      expect(measured[i].spanSec).toBeGreaterThan(measured[i - 1].spanSec);
      expect(measured[i].oscCount).toBeGreaterThan(measured[i - 1].oscCount);
      expect(measured[i].noiseCount).toBeGreaterThan(measured[i - 1].noiseCount);
    }
  });

  it('handles short, medium, full, and extended sampled coin pours without invalid offsets', () => {
    for (const durSec of [0.45, 1.4, 3.6, 4.5]) {
      const mock = makeMockAudioContext();
      scheduleSampledCoinPour(mock.ctx, mock.out, mock.fakeSampleBuf, {
        start: 0.2,
        durSec,
        gain: 1.0,
        doubleHopperAt: durSec > 3.5 ? 1.5 : undefined,
      });
      const samples = mock.getEvents().filter((e) => e.kind === 'sample');
      expect(samples.length).toBeGreaterThanOrEqual(1);
      expect(mock.getFilterCount()).toBe(2); // highpass + highshelf conditioning
    }

    // Fallback coin drop stays clean & high-register
    const fallback = makeMockAudioContext();
    scheduleCoinDrop(fallback.ctx, fallback.out, 0.5, { clatter: false, settleBounce: false });
    const oscs = fallback.getEvents().filter((e) => e.kind === 'osc');
    expect(oscs).toHaveLength(5);
    for (const o of oscs) expect(o.freq).toBeGreaterThan(2500);
  });
});
