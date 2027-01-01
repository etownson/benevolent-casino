/**
 * localStorage persistence: bankroll, player profile/progression, rebate meter, and settings.
 * Seamlessly migrates existing v1 saves so returning players keep their credit balance.
 */
import { makeRebateState, serializeRebate } from '../core/rebate';
import { GOAL_CREDITS, START_BANKROLL } from './progression';
import { isValidThemeId, STARTER_THEMES, ThemeId } from './themes';

export { START_BANKROLL, GOAL_CREDITS };

export type StrategyAdvisorMode = 'off' | 'basic' | 'benevolent';

export interface Settings {
  sfxVolume: number;
  musicVolume: number;
  theme: ThemeId;
  turbo: boolean;
  /** Strategy advisor mode: off, classic Basic Strategy, or payout-aligned Benevolent Strategy. */
  advisor: StrategyAdvisorMode;
  /** Easter egg: BJ Hi-Lo count mirror. */
  countMirror: boolean;
  /** Automatically publish balance to BCC's global Self-Worth Index™ leaderboard. */
  leaderboardOptIn: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  sfxVolume: 0.75,
  musicVolume: 0.45,
  theme: 'gilded-sanctuary',
  turbo: false,
  advisor: 'off',
  countMirror: false,
  leaderboardOptIn: true,
};

export interface PlayerProfile {
  /** Stable per-browser UUID used to update the player's own leaderboard row. */
  playerId: string;
  /** Secret local token hashed on the server so only this browser can update/delete its row. */
  leaderboardToken: string;
  screenName: string;
  onboarded: boolean;
  rewardsClaimed: number;
  goalCredits: number;
  /** Cumulative credits spent redeeming BCC Grand Prizes (preserved in All-Time Worth). */
  creditsRedeemed: number;
  /** Highest (bankroll + creditsRedeemed) ever reached; immune to Dignity Top-Up inflation. */
  peakWorth: number;
  unlockedThemes: ThemeId[];
  handsPlayed: number;
  lastMilestonePct: number;
  claimedTournaments: string[];
  familyFinaleSeen: boolean;
  /** Whether the player has already viewed the comical BCC AI™ Autonomous Leisure briefing. */
  aiIntroSeen: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteCount; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function generatePlayerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().toLowerCase();
  }
  const hex = randomHex(16);
  // RFC 4122 v4 variant bits
  const v = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${v}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

export function generateLeaderboardToken(): string {
  return randomHex(32);
}

export const DEFAULT_PROFILE: PlayerProfile = {
  playerId: '',
  leaderboardToken: '',
  screenName: '',
  onboarded: false,
  rewardsClaimed: 0,
  goalCredits: GOAL_CREDITS,
  creditsRedeemed: 0,
  peakWorth: START_BANKROLL,
  unlockedThemes: [...STARTER_THEMES],
  handsPlayed: 0,
  lastMilestonePct: 0,
  claimedTournaments: [],
  familyFinaleSeen: false,
  aiIntroSeen: false,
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

export function parseAdvisorMode(v: unknown): StrategyAdvisorMode {
  if (v === 'off' || v === 'basic' || v === 'benevolent') return v;
  // Seamless migration from previous boolean advisor setting.
  if (v === true) return 'basic';
  if (v === false) return 'off';
  return DEFAULT_SETTINGS.advisor;
}

export function loadPersisted(): Persisted {
  const freshIdentity = () => ({
    playerId: generatePlayerId(),
    leaderboardToken: generateLeaderboardToken(),
  });
  const fallback: Persisted = {
    bankroll: START_BANKROLL,
    rebate: serializeRebate(makeRebateState()),
    settings: { ...DEFAULT_SETTINGS },
    profile: {
      ...DEFAULT_PROFILE,
      ...freshIdentity(),
      unlockedThemes: [...STARTER_THEMES],
      claimedTournaments: [],
    },
  };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fallback;
    const p = JSON.parse(raw) as Partial<Persisted> & {
      settings?: Partial<Omit<Settings, 'advisor'>> & {
        advisor?: StrategyAdvisorMode | boolean;
        sound?: boolean;
      };
    };

    const rawSettings: Partial<Omit<Settings, 'advisor'>> & {
      advisor?: StrategyAdvisorMode | boolean;
      sound?: boolean;
    } = typeof p.settings === 'object' && p.settings !== null ? p.settings : {};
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

    const bankroll =
      typeof p.bankroll === 'number' && Number.isFinite(p.bankroll) && p.bankroll >= 0
        ? Math.round(p.bankroll * 10) / 10
        : START_BANKROLL;

    const rewardsClaimed =
      typeof rawProfile.rewardsClaimed === 'number' && Number.isFinite(rawProfile.rewardsClaimed)
        ? Math.max(0, Math.min(5, Math.floor(rawProfile.rewardsClaimed)))
        : 0;

    // Migrate existing saves: credit previously claimed Grand Prizes toward All-Time Worth.
    const defaultRedeemed = rewardsClaimed * (GOAL_CREDITS - START_BANKROLL);
    const creditsRedeemed =
      typeof rawProfile.creditsRedeemed === 'number' &&
      Number.isFinite(rawProfile.creditsRedeemed) &&
      rawProfile.creditsRedeemed >= 0
        ? Math.round(rawProfile.creditsRedeemed * 10) / 10
        : defaultRedeemed;

    const currentTotalWorth = Math.round((bankroll + creditsRedeemed) * 10) / 10;
    const rawPeak =
      typeof rawProfile.peakWorth === 'number' &&
      Number.isFinite(rawProfile.peakWorth) &&
      rawProfile.peakWorth >= 0
        ? Math.round(rawProfile.peakWorth * 10) / 10
        : Math.max(currentTotalWorth, START_BANKROLL);
    const peakWorth = Math.max(rawPeak, currentTotalWorth);

    const playerId =
      typeof rawProfile.playerId === 'string' && UUID_RE.test(rawProfile.playerId.trim())
        ? rawProfile.playerId.trim().toLowerCase()
        : generatePlayerId();

    const leaderboardToken =
      typeof rawProfile.leaderboardToken === 'string' &&
      TOKEN_RE.test(rawProfile.leaderboardToken.trim())
        ? rawProfile.leaderboardToken.trim()
        : generateLeaderboardToken();

    return {
      bankroll,
      rebate: typeof p.rebate === 'string' ? p.rebate : fallback.rebate,
      settings: {
        sfxVolume,
        musicVolume,
        theme: chosenTheme,
        turbo: typeof rawSettings.turbo === 'boolean' ? rawSettings.turbo : DEFAULT_SETTINGS.turbo,
        advisor: parseAdvisorMode(rawSettings.advisor),
        countMirror:
          typeof rawSettings.countMirror === 'boolean'
            ? rawSettings.countMirror
            : DEFAULT_SETTINGS.countMirror,
        leaderboardOptIn:
          typeof rawSettings.leaderboardOptIn === 'boolean'
            ? rawSettings.leaderboardOptIn
            : DEFAULT_SETTINGS.leaderboardOptIn,
      },
      profile: {
        playerId,
        leaderboardToken,
        screenName,
        onboarded: Boolean(rawProfile.onboarded && screenName.length > 0),
        rewardsClaimed,
        goalCredits:
          typeof rawProfile.goalCredits === 'number' &&
          Number.isFinite(rawProfile.goalCredits) &&
          rawProfile.goalCredits >= 1000
            ? rawProfile.goalCredits
            : GOAL_CREDITS,
        creditsRedeemed,
        peakWorth,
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
        aiIntroSeen: Boolean(rawProfile.aiIntroSeen),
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
