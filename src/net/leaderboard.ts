/**
 * Browser API client for The Official Self-Worth Index™ (Cloudflare D1 leaderboard).
 *
 * Uses same-origin /api/leaderboard* (routed to the Cloudflare Worker on
 * benevolent-casino.lamest.games and proxied to wrangler dev locally).
 * Gracefully unavailable on raw *.github.io previews where no Worker route exists.
 */
import type {
  DeleteScoreRequest,
  DeleteScoreResponse,
  LeaderboardMode,
  LeaderboardResponse,
  SyncScoreRequest,
  SyncScoreResponse,
} from './leaderboardTypes';

export type {
  DeleteScoreRequest,
  DeleteScoreResponse,
  LeaderboardEntry,
  LeaderboardMode,
  LeaderboardNeighbor,
  LeaderboardResponse,
  PlayerStanding,
  SyncScoreRequest,
  SyncScoreResponse,
} from './leaderboardTypes';

export function isLeaderboardAvailable(): boolean {
  return typeof location !== 'undefined' && !location.hostname.endsWith('github.io');
}

export async function fetchLeaderboard(
  mode: LeaderboardMode,
  playerId?: string,
  signal?: AbortSignal,
): Promise<LeaderboardResponse> {
  const params = new URLSearchParams({ mode, limit: '50' });
  if (playerId) params.set('playerId', playerId);
  const res = await fetch(`/api/leaderboard?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!res.ok) {
    throw new Error(`Leaderboard fetch failed (${res.status})`);
  }
  return (await res.json()) as LeaderboardResponse;
}

export async function syncLeaderboardScore(
  payload: SyncScoreRequest,
  opts?: { keepalive?: boolean },
): Promise<SyncScoreResponse> {
  const res = await fetch('/api/leaderboard/me', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
    keepalive: opts?.keepalive ?? false,
  });
  if (!res.ok) {
    throw new Error(`Leaderboard sync failed (${res.status})`);
  }
  return (await res.json()) as SyncScoreResponse;
}

export async function removeFromLeaderboard(
  payload: DeleteScoreRequest,
): Promise<DeleteScoreResponse> {
  const res = await fetch('/api/leaderboard/me', {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`Leaderboard removal failed (${res.status})`);
  }
  return (await res.json()) as DeleteScoreResponse;
}
