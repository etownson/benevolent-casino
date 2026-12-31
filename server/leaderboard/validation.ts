/**
 * Input validation, screen-name sanitization, and Web Crypto token helpers
 * for the BCC Self-Worth Index™ Worker API.
 */
import type { LeaderboardMode, SyncScoreRequest } from '../../src/net/leaderboardTypes';

export const MAX_CREDITS = 100_000_000;
export const MAX_HANDS = 10_000_000;
export const MAX_REWARDS = 5;
export const MAX_NAME_LEN = 20;
export const MAX_LEADERBOARD_LIMIT = 50;
export const DEFAULT_LEADERBOARD_LIMIT = 50;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function parseMode(raw: string | null): LeaderboardMode {
  return raw === 'alltime' ? 'alltime' : 'current';
}

export function parseLimit(raw: string | null): number {
  if (!raw) return DEFAULT_LEADERBOARD_LIMIT;
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_LEADERBOARD_LIMIT;
  return Math.max(1, Math.min(MAX_LEADERBOARD_LIMIT, Math.floor(n)));
}

export function parsePlayerId(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  return UUID_RE.test(trimmed) ? trimmed : null;
}

export function sanitizeScreenName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // Strip ASCII/Unicode control chars and collapse whitespace runs.
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LEN);
  return cleaned.length > 0 ? cleaned : null;
}

export function roundCredits(n: number): number {
  return Math.round(n * 10) / 10;
}

function parseBoundedCredits(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  if (raw < 0 || raw > MAX_CREDITS) return null;
  return roundCredits(raw);
}

function parseBoundedInt(raw: unknown, max: number): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  const n = Math.floor(raw);
  if (n < 0 || n > max) return null;
  return n;
}

export function parseSyncPayload(raw: unknown): ValidationResult<SyncScoreRequest> {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;

  const playerId = typeof obj.playerId === 'string' ? parsePlayerId(obj.playerId) : null;
  if (!playerId) {
    return { ok: false, error: 'Invalid playerId (expected UUID).' };
  }

  const editToken = typeof obj.editToken === 'string' ? obj.editToken.trim() : '';
  if (!TOKEN_RE.test(editToken)) {
    return { ok: false, error: 'Invalid editToken.' };
  }

  const screenName = sanitizeScreenName(obj.screenName);
  if (!screenName) {
    return { ok: false, error: 'Invalid screenName (1-20 visible characters required).' };
  }

  const currentCredits = parseBoundedCredits(obj.currentCredits);
  if (currentCredits === null) {
    return { ok: false, error: 'Invalid currentCredits.' };
  }

  const rawAllTime = parseBoundedCredits(obj.allTimeWorth);
  if (rawAllTime === null) {
    return { ok: false, error: 'Invalid allTimeWorth.' };
  }
  const allTimeWorth = Math.max(currentCredits, rawAllTime);

  const rewardsClaimed = parseBoundedInt(obj.rewardsClaimed, MAX_REWARDS);
  if (rewardsClaimed === null) {
    return { ok: false, error: 'Invalid rewardsClaimed.' };
  }

  const handsPlayed = parseBoundedInt(obj.handsPlayed, MAX_HANDS);
  if (handsPlayed === null) {
    return { ok: false, error: 'Invalid handsPlayed.' };
  }

  return {
    ok: true,
    value: {
      playerId,
      editToken,
      screenName,
      currentCredits,
      allTimeWorth,
      rewardsClaimed,
      handsPlayed,
    },
  };
}

export function parseDeletePayload(
  raw: unknown,
): ValidationResult<{ playerId: string; editToken: string }> {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;

  const playerId = typeof obj.playerId === 'string' ? parsePlayerId(obj.playerId) : null;
  if (!playerId) {
    return { ok: false, error: 'Invalid playerId (expected UUID).' };
  }

  const editToken = typeof obj.editToken === 'string' ? obj.editToken.trim() : '';
  if (!TOKEN_RE.test(editToken)) {
    return { ok: false, error: 'Invalid editToken.' };
  }

  return { ok: true, value: { playerId, editToken } };
}

/** Hash the player's local edit token to a SHA-256 hex digest for storage in D1. */
export async function hashEditToken(token: string): Promise<string> {
  const bytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Constant-time string comparison via fixed-size SHA-256 digest + Workers
 * `crypto.subtle.timingSafeEqual` (with constant-time XOR fallback for Vitest/Node).
 */
export async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(a)),
    crypto.subtle.digest('SHA-256', encoder.encode(b)),
  ]);
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (
      x: ArrayBuffer | ArrayBufferView,
      y: ArrayBuffer | ArrayBufferView,
    ) => boolean;
  };
  if (typeof subtle.timingSafeEqual === 'function') {
    return subtle.timingSafeEqual(hashA, hashB);
  }
  const viewA = new Uint8Array(hashA);
  const viewB = new Uint8Array(hashB);
  if (viewA.length !== viewB.length) return false;
  let diff = 0;
  for (let i = 0; i < viewA.length; i++) {
    diff |= viewA[i] ^ viewB[i];
  }
  return diff === 0;
}
