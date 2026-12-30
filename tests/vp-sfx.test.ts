/**
 * Video Poker 9-step escalating paytable SFX verification.
 *
 * Ensures every paying hand on the Jacks or Better paytable has a distinct,
 * strictly escalating sound reward (duration, metallic coin-drop clangs,
 * scheduled synth richness) and that all Web Audio scheduling parameters are
 * valid (finite, non-negative times, strictly positive exponential targets).
 */
import { describe, expect, it } from 'vitest';
import { JOB_BENEVOLENT, payoutFor } from '../src/core/videopoker/types';
import {
  VP_PAYTABLE_ORDER,
  getVideoPokerWinMeta,
  isPayingHandRank,
  scheduleCoinClang,
  scheduleVideoPokerWin,
} from '../src/ui/vpSfx';

interface ScheduledEvent {
  kind: 'osc' | 'noise';
  start: number;
  stop: number;
}

/** Minimal mock BaseAudioContext that validates all Web Audio API invariants. */
function makeMockAudioContext(sampleRate = 44100) {
  const events: ScheduledEvent[] = [];
  let fmConnections = 0;
  let filterCount = 0;

  function makeParam(initial = 0) {
    return {
      value: initial,
      setValueAtTime(v: number, t: number) {
        expect(Number.isFinite(v)).toBe(true);
        expect(Number.isFinite(t)).toBe(true);
        expect(t).toBeGreaterThanOrEqual(0);
        this.value = v;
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
      __isAudioParam: true,
    };
  }

  function makeNode(extra: Record<string, unknown> = {}) {
    return {
      connect(dest: unknown) {
        if (dest && typeof dest === 'object' && '__isAudioParam' in dest) {
          fmConnections += 1;
        }
        return dest;
      },
      ...extra,
    };
  }

  const ctx = {
    sampleRate,
    createBuffer(channels: number, length: number) {
      const data = new Float32Array(length);
      return {
        numberOfChannels: channels,
        length,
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
      });
    },
    createOscillator() {
      const rec: ScheduledEvent = { kind: 'osc', start: -1, stop: -1 };
      return makeNode({
        type: 'sine',
        frequency: makeParam(440),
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
      return makeNode({
        buffer: null,
        loop: false,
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
  };

  return {
    ctx: ctx as unknown as BaseAudioContext,
    out: makeNode() as unknown as AudioNode,
    getEvents: () => events,
    getFmConnections: () => fmConnections,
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

  it('strictly escalates duration, coin drops, coin gain, and scheduled audio density on every step', () => {
    const measured = VP_PAYTABLE_ORDER.map((rank) => {
      const mock = makeMockAudioContext();
      const t0 = 1.5;
      const meta = scheduleVideoPokerWin(mock.ctx, mock.out, rank, t0);
      const events = mock.getEvents();
      const oscCount = events.filter((e) => e.kind === 'osc').length;
      const noiseCount = events.filter((e) => e.kind === 'noise').length;
      const maxStop = Math.max(...events.map((e) => e.stop));
      const minStart = Math.min(...events.map((e) => e.start));

      expect(minStart).toBeGreaterThanOrEqual(t0);
      expect(mock.getFmConnections()).toBeGreaterThanOrEqual(meta.coinDrops);
      expect(noiseCount).toBeGreaterThanOrEqual(meta.coinDrops);

      return {
        rank,
        meta,
        oscCount,
        noiseCount,
        spanSec: maxStop - t0,
      };
    });

    for (let i = 1; i < measured.length; i++) {
      const prev = measured[i - 1];
      const cur = measured[i];

      expect(cur.meta.durationSec).toBeGreaterThan(prev.meta.durationSec);
      expect(cur.meta.coinDrops).toBeGreaterThan(prev.meta.coinDrops);
      expect(cur.meta.coinGain).toBeGreaterThan(prev.meta.coinGain);
      expect(cur.meta.duckMs).toBeGreaterThanOrEqual(prev.meta.duckMs);
      expect(cur.spanSec).toBeGreaterThan(prev.spanSec);
      expect(cur.oscCount).toBeGreaterThan(prev.oscCount);
      expect(cur.noiseCount).toBeGreaterThan(prev.noiseCount);
    }
  });

  it('synthesizes metallic coin-drop clangs with strike transient, FM tray clang, disc ring, and optional bounce', () => {
    const single = makeMockAudioContext();
    scheduleCoinClang(single.ctx, single.out, 0.5, { bounce: false });

    const bounced = makeMockAudioContext();
    scheduleCoinClang(bounced.ctx, bounced.out, 0.5, { bounce: true });

    // Single coin: 1 noise strike + FM pair (2 osc) + tray body (1 osc) + 3 coin-disc modes = 6 osc
    expect(single.getEvents().filter((e) => e.kind === 'noise')).toHaveLength(1);
    expect(single.getEvents().filter((e) => e.kind === 'osc')).toHaveLength(6);
    expect(single.getFmConnections()).toBe(1);
    expect(single.getFilterCount()).toBe(2); // strike bandpass + tray highpass

    // With bounce: doubles the impact + clang + disc ring with a delayed second strike
    expect(bounced.getEvents().filter((e) => e.kind === 'noise')).toHaveLength(2);
    expect(bounced.getEvents().filter((e) => e.kind === 'osc')).toHaveLength(12);
    expect(bounced.getFmConnections()).toBe(2);
    const bounceStarts = bounced
      .getEvents()
      .filter((e) => e.kind === 'noise')
      .map((e) => e.start);
    expect(bounceStarts[1]).toBeGreaterThan(bounceStarts[0] + 0.03);
  });
});
