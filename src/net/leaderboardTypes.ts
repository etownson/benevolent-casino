/**
 * Shared wire types for The Official Self-Worth Index™ (Cloudflare D1 leaderboard).
 * Imported by both the Cloudflare Worker (server/) and the browser SPA (src/).
 */

export type LeaderboardMode = 'current' | 'alltime';

export interface LeaderboardEntry {
  playerId: string;
  screenName: string;
  currentCredits: number;
  allTimeWorth: number;
  rewardsClaimed: number;
  handsPlayed: number;
  updatedAt: number;
}

export interface LeaderboardNeighbor {
  rank: number;
  screenName: string;
  currentCredits: number;
  allTimeWorth: number;
}

export interface PlayerStanding {
  entry: LeaderboardEntry;
  rank: number;
  nextAbove: LeaderboardNeighbor | null;
}

export interface LeaderboardResponse {
  mode: LeaderboardMode;
  entries: LeaderboardEntry[];
  totalPlayers: number;
  me: PlayerStanding | null;
  generatedAt: number;
}

export interface SyncScoreRequest {
  playerId: string;
  editToken: string;
  screenName: string;
  currentCredits: number;
  allTimeWorth: number;
  rewardsClaimed: number;
  handsPlayed: number;
}

export interface SyncScoreResponse {
  ok: true;
  throttled?: boolean;
  entry: LeaderboardEntry;
  rank: number;
  totalPlayers: number;
  nextAbove: LeaderboardNeighbor | null;
}

export interface DeleteScoreRequest {
  playerId: string;
  editToken: string;
}

export interface DeleteScoreResponse {
  ok: true;
  deleted: boolean;
}
