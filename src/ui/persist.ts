/**
 * localStorage persistence: bankroll, rebate meter, settings.
 * Corrupt or partial data falls back to defaults (the rebate module has its
 * own deserialize guard; this wraps the whole save).
 */
import { makeRebateState, serializeRebate } from '../core/rebate';

export interface Settings {
  sound: boolean;
  turbo: boolean;
  /** Easter egg: JoB strategy advisor (Wizard simple strategy). */
  advisor: boolean;
  /** Easter egg: BJ Hi-Lo count mirror. */
  countMirror: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  sound: true,
  turbo: false,
  advisor: false,
  countMirror: false,
};

export const START_BANKROLL = 500;

const KEY = 'benevolent-casino-v1';

export interface Persisted {
  bankroll: number;
  rebate: string;
  settings: Settings;
}

export function loadPersisted(): Persisted {
  const fallback: Persisted = {
    bankroll: START_BANKROLL,
    rebate: serializeRebate(makeRebateState()),
    settings: { ...DEFAULT_SETTINGS },
  };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fallback;
    const p = JSON.parse(raw) as Partial<Persisted>;
    return {
      bankroll:
        typeof p.bankroll === 'number' && Number.isFinite(p.bankroll) && p.bankroll >= 0
          ? p.bankroll
          : START_BANKROLL,
      rebate: typeof p.rebate === 'string' ? p.rebate : fallback.rebate,
      settings: {
        ...DEFAULT_SETTINGS,
        ...(typeof p.settings === 'object' && p.settings !== null ? p.settings : {}),
      },
    };
  } catch {
    return fallback;
  }
}

export function savePersisted(p: Persisted): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // storage unavailable (private mode, quota) — play on without persistence
  }
}

/** Credit display: integers plain, halves with one decimal. */
export function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
