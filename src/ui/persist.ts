/**
 * localStorage persistence: bankroll, player profile/progression, rebate meter, and settings.
 * Seamlessly migrates existing v1 saves so returning players keep their credit balance.
 */
import { makeRebateState, serializeRebate } from '../core/rebate';
import { GOAL_CREDITS, START_BANKROLL } from './progression';
import { isValidThemeId, STARTER_THEMES, ThemeId } from './themes';

export { START_BANKROLL, GOAL_CREDITS };

export interface Settings {
  sfxVolume: number;
  musicVolume: number;
  theme: ThemeId;
  turbo: boolean;
  /** Easter egg: JoB / BJ strategy advisor. */
  advisor: boolean;
  /** Easter egg: BJ Hi-Lo count mirror. */
  countMirror: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  sfxVolume: 0.75,
  musicVolume: 0.45,
  theme: 'gilded-sanctuary',
  turbo: false,
  advisor: false,
  countMirror: false,
};

export interface PlayerProfile {
  screenName: string;
  onboarded: boolean;
  rewardsClaimed: number;
  goalCredits: number;
  unlockedThemes: ThemeId[];
  handsPlayed: number;
  lastMilestonePct: number;
  claimedTournaments: string[];
  familyFinaleSeen: boolean;
}

export const DEFAULT_PROFILE: PlayerProfile = {
  screenName: '',
  onboarded: false,
  rewardsClaimed: 0,
  goalCredits: GOAL_CREDITS,
  unlockedThemes: [...STARTER_THEMES],
  handsPlayed: 0,
  lastMilestonePct: 0,
  claimedTournaments: [],
  familyFinaleSeen: false,
};

const KEY = 'benevolent-casino-v1';

export interface Persisted {
  bankroll: number;
  rebate: string;
  settings: Settings;
  profile: PlayerProfile;
}

function clampUnit(v: unknown, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(0, Math.min(1, v));
}

export function loadPersisted(): Persisted {
  const fallback: Persisted = {
    bankroll: START_BANKROLL,
    rebate: serializeRebate(makeRebateState()),
    settings: { ...DEFAULT_SETTINGS },
    profile: { ...DEFAULT_PROFILE, unlockedThemes: [...STARTER_THEMES], claimedTournaments: [] },
  };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fallback;
    const p = JSON.parse(raw) as Partial<Persisted> & {
      settings?: Partial<Settings> & { sound?: boolean };
    };

    const rawSettings: Partial<Settings> & { sound?: boolean } =
      typeof p.settings === 'object' && p.settings !== null ? p.settings : {};
    const legacyMuted = rawSettings.sound === false;
    const sfxVolume =
      typeof rawSettings.sfxVolume === 'number'
        ? clampUnit(rawSettings.sfxVolume, DEFAULT_SETTINGS.sfxVolume)
        : legacyMuted
          ? 0
          : DEFAULT_SETTINGS.sfxVolume;
    const musicVolume =
      typeof rawSettings.musicVolume === 'number'
        ? clampUnit(rawSettings.musicVolume, DEFAULT_SETTINGS.musicVolume)
        : legacyMuted
          ? 0
          : DEFAULT_SETTINGS.musicVolume;

    const rawProfile =
      typeof p.profile === 'object' && p.profile !== null ? (p.profile as Partial<PlayerProfile>) : {};

    const unlockedSet = new Set<ThemeId>(STARTER_THEMES);
    if (Array.isArray(rawProfile.unlockedThemes)) {
      for (const id of rawProfile.unlockedThemes) {
        if (isValidThemeId(id)) unlockedSet.add(id);
      }
    }
    const unlockedThemes = [...unlockedSet];

    const chosenTheme =
      isValidThemeId(rawSettings.theme) && unlockedSet.has(rawSettings.theme)
        ? rawSettings.theme
        : DEFAULT_SETTINGS.theme;

    const screenName =
      typeof rawProfile.screenName === 'string' ? rawProfile.screenName.trim().slice(0, 20) : '';

    return {
      bankroll:
        typeof p.bankroll === 'number' && Number.isFinite(p.bankroll) && p.bankroll >= 0
          ? p.bankroll
          : START_BANKROLL,
      rebate: typeof p.rebate === 'string' ? p.rebate : fallback.rebate,
      settings: {
        sfxVolume,
        musicVolume,
        theme: chosenTheme,
        turbo: typeof rawSettings.turbo === 'boolean' ? rawSettings.turbo : DEFAULT_SETTINGS.turbo,
        advisor:
          typeof rawSettings.advisor === 'boolean' ? rawSettings.advisor : DEFAULT_SETTINGS.advisor,
        countMirror:
          typeof rawSettings.countMirror === 'boolean'
            ? rawSettings.countMirror
            : DEFAULT_SETTINGS.countMirror,
      },
      profile: {
        screenName,
        onboarded: Boolean(rawProfile.onboarded && screenName.length > 0),
        rewardsClaimed:
          typeof rawProfile.rewardsClaimed === 'number' && Number.isFinite(rawProfile.rewardsClaimed)
            ? Math.max(0, Math.min(5, Math.floor(rawProfile.rewardsClaimed)))
            : 0,
        goalCredits:
          typeof rawProfile.goalCredits === 'number' &&
          Number.isFinite(rawProfile.goalCredits) &&
          rawProfile.goalCredits >= 1000
            ? rawProfile.goalCredits
            : GOAL_CREDITS,
        unlockedThemes,
        handsPlayed:
          typeof rawProfile.handsPlayed === 'number' && Number.isFinite(rawProfile.handsPlayed)
            ? Math.max(0, Math.floor(rawProfile.handsPlayed))
            : 0,
        lastMilestonePct:
          typeof rawProfile.lastMilestonePct === 'number' && Number.isFinite(rawProfile.lastMilestonePct)
            ? Math.max(0, Math.min(100, Math.floor(rawProfile.lastMilestonePct)))
            : 0,
        claimedTournaments: Array.isArray(rawProfile.claimedTournaments)
          ? rawProfile.claimedTournaments.filter((x): x is string => typeof x === 'string').slice(-50)
          : [],
        familyFinaleSeen: Boolean(rawProfile.familyFinaleSeen),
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

/** Credit display: integers plain (with thousands commas for large totals), halves with one decimal. */
export function fmt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (Number.isInteger(n)) return n.toLocaleString();
  return n.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}
