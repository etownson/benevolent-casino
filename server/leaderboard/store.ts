/**
 * D1 persistence & ranking queries for The Official Self-Worth Index™.
 * All SQL statements use parameterized bindings; dynamic ordering is strictly
 * allowlisted by LeaderboardMode.
 */
import type {
  LeaderboardEntry,
  LeaderboardMode,
  LeaderboardNeighbor,
  LeaderboardResponse,
  PlayerStanding,
  SyncScoreRequest,
} from '../../src/net/leaderboardTypes';
import { timingSafeEqualStrings } from './validation';

/** Minimum interval between routine non-milestone credit writes for the same player. */
export const MIN_WRITE_INTERVAL_MS = 2_000;

interface LeaderboardRow {
  player_id: string;
  token_hash?: string;
  screen_name: string;
  current_credits: number;
  all_time_worth: number;
  rewards_claimed: number;
  hands_played: number;
  created_at?: number;
  updated_at: number;
}

interface CountRow {
  cnt: number;
}

/** Minimal D1Database-compatible interface (enables clean unit tests without workerd). */
export interface LeaderboardPrepared {
  bind(...values: unknown[]): LeaderboardPrepared;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface LeaderboardDb {
  prepare(query: string): LeaderboardPrepared;
}

const PUBLIC_COLS =
  'player_id, screen_name, current_credits, all_time_worth, rewards_claimed, hands_played, updated_at';

function rowToEntry(row: LeaderboardRow): LeaderboardEntry {
  return {
    playerId: row.player_id,
    screenName: row.screen_name,
    currentCredits: Number(row.current_credits),
    allTimeWorth: Number(row.all_time_worth),
    rewardsClaimed: Number(row.rewards_claimed),
    handsPlayed: Number(row.hands_played),
    updatedAt: Number(row.updated_at),
  };
}

function orderColumns(mode: LeaderboardMode): {
  primary: 'current_credits' | 'all_time_worth';
  secondary: 'all_time_worth' | 'current_credits';
} {
  return mode === 'alltime'
    ? { primary: 'all_time_worth', secondary: 'current_credits' }
    : { primary: 'current_credits', secondary: 'all_time_worth' };
}

function aheadClause(mode: LeaderboardMode): string {
  const { primary, secondary } = orderColumns(mode);
  return `(
    ${primary} > ?1
    OR (${primary} = ?1 AND rewards_claimed > ?2)
    OR (${primary} = ?1 AND rewards_claimed = ?2 AND ${secondary} > ?3)
    OR (${primary} = ?1 AND rewards_claimed = ?2 AND ${secondary} = ?3 AND updated_at < ?4)
    OR (${primary} = ?1 AND rewards_claimed = ?2 AND ${secondary} = ?3 AND updated_at = ?4 AND player_id < ?5)
  )`;
}

function aheadBinds(entry: LeaderboardEntry, mode: LeaderboardMode): unknown[] {
  const primaryVal = mode === 'alltime' ? entry.allTimeWorth : entry.currentCredits;
  const secondaryVal = mode === 'alltime' ? entry.currentCredits : entry.allTimeWorth;
  return [primaryVal, entry.rewardsClaimed, secondaryVal, entry.updatedAt, entry.playerId];
}

async function computeStanding(
  db: LeaderboardDb,
  entry: LeaderboardEntry,
  mode: LeaderboardMode,
): Promise<PlayerStanding> {
  const { primary, secondary } = orderColumns(mode);
  const where = aheadClause(mode);
  const binds = aheadBinds(entry, mode);

  const [aheadRow, aboveRow] = await Promise.all([
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM leaderboard_entries WHERE ${where}`)
      .bind(...binds)
      .first<CountRow>(),
    db
      .prepare(
        `SELECT ${PUBLIC_COLS} FROM leaderboard_entries
         WHERE ${where}
         ORDER BY ${primary} ASC, rewards_claimed ASC, ${secondary} ASC, updated_at DESC, player_id DESC
         LIMIT 1`,
      )
      .bind(...binds)
      .first<LeaderboardRow>(),
  ]);

  const rank = Number(aheadRow?.cnt ?? 0) + 1;
  const nextAbove: LeaderboardNeighbor | null = aboveRow
    ? {
        rank: Math.max(1, rank - 1),
        screenName: aboveRow.screen_name,
        currentCredits: Number(aboveRow.current_credits),
        allTimeWorth: Number(aboveRow.all_time_worth),
      }
    : null;

  return { entry, rank, nextAbove };
}

async function countTotalPlayers(db: LeaderboardDb): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS cnt FROM leaderboard_entries')
    .first<CountRow>();
  return Number(row?.cnt ?? 0);
}

export async function getLeaderboard(
  db: LeaderboardDb,
  mode: LeaderboardMode,
  limit: number,
  playerId: string | null,
  now = Date.now(),
): Promise<LeaderboardResponse> {
  const { primary, secondary } = orderColumns(mode);
  const topSql = `SELECT ${PUBLIC_COLS} FROM leaderboard_entries
    ORDER BY ${primary} DESC, rewards_claimed DESC, ${secondary} DESC, updated_at ASC, player_id ASC
    LIMIT ?`;

  const [topRes, totalPlayers, myRow] = await Promise.all([
    db.prepare(topSql).bind(limit).all<LeaderboardRow>(),
    countTotalPlayers(db),
    playerId
      ? db
          .prepare(`SELECT ${PUBLIC_COLS} FROM leaderboard_entries WHERE player_id = ?`)
          .bind(playerId)
          .first<LeaderboardRow>()
      : Promise.resolve(null),
  ]);

  const entries = (topRes.results ?? []).map(rowToEntry);
  let me: PlayerStanding | null = null;
  if (myRow) {
    const myEntry = rowToEntry(myRow);
    // Fast path: if the player is inside the fetched Top-N slice, derive rank & neighbor without extra queries.
    const idx = entries.findIndex((e) => e.playerId === myEntry.playerId);
    if (idx >= 0) {
      const above = idx > 0 ? entries[idx - 1] : null;
      me = {
        entry: entries[idx],
        rank: idx + 1,
        nextAbove: above
          ? {
              rank: idx,
              screenName: above.screenName,
              currentCredits: above.currentCredits,
              allTimeWorth: above.allTimeWorth,
            }
          : null,
      };
    } else {
      me = await computeStanding(db, myEntry, mode);
    }
  }

  return {
    mode,
    entries,
    totalPlayers,
    me,
    generatedAt: now,
  };
}

export type UpsertResult =
  | {
      ok: true;
      throttled?: boolean;
      entry: LeaderboardEntry;
      rank: number;
      totalPlayers: number;
      nextAbove: LeaderboardNeighbor | null;
    }
  | { ok: false; status: 403; error: string };

export async function upsertEntry(
  db: LeaderboardDb,
  input: SyncScoreRequest,
  tokenHash: string,
  now = Date.now(),
): Promise<UpsertResult> {
  const existing = await db
    .prepare(
      `SELECT player_id, token_hash, screen_name, current_credits, all_time_worth,
              rewards_claimed, hands_played, created_at, updated_at
       FROM leaderboard_entries
       WHERE player_id = ?`,
    )
    .bind(input.playerId)
    .first<LeaderboardRow>();

  let savedEntry: LeaderboardEntry;
  let throttled = false;

  if (!existing) {
    const allTimeWorth = Math.max(input.allTimeWorth, input.currentCredits);
    await db
      .prepare(
        `INSERT INTO leaderboard_entries (
           player_id, token_hash, screen_name, current_credits, all_time_worth,
           rewards_claimed, hands_played, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.playerId,
        tokenHash,
        input.screenName,
        input.currentCredits,
        allTimeWorth,
        input.rewardsClaimed,
        input.handsPlayed,
        now,
        now,
      )
      .run();

    savedEntry = {
      playerId: input.playerId,
      screenName: input.screenName,
      currentCredits: input.currentCredits,
      allTimeWorth,
      rewardsClaimed: input.rewardsClaimed,
      handsPlayed: input.handsPlayed,
      updatedAt: now,
    };
  } else {
    const validToken = await timingSafeEqualStrings(existing.token_hash ?? '', tokenHash);
    if (!validToken) {
      return { ok: false, status: 403, error: 'Player token mismatch.' };
    }

    const nextName = input.screenName;
    const nextCurrent = input.currentCredits;
    const nextAllTime = Math.max(
      Number(existing.all_time_worth),
      input.allTimeWorth,
      input.currentCredits,
    );
    const nextRewards = Math.max(Number(existing.rewards_claimed), input.rewardsClaimed);
    const nextHands = Math.max(Number(existing.hands_played), input.handsPlayed);

    const nameChanged = nextName !== existing.screen_name;
    const rewardsChanged = nextRewards !== Number(existing.rewards_claimed);
    const anyChanged =
      nameChanged ||
      rewardsChanged ||
      nextCurrent !== Number(existing.current_credits) ||
      nextAllTime !== Number(existing.all_time_worth) ||
      nextHands !== Number(existing.hands_played);

    if (!anyChanged) {
      savedEntry = rowToEntry(existing);
    } else if (
      now - Number(existing.updated_at) < MIN_WRITE_INTERVAL_MS &&
      !nameChanged &&
      !rewardsChanged
    ) {
      throttled = true;
      savedEntry = rowToEntry(existing);
    } else {
      await db
        .prepare(
          `UPDATE leaderboard_entries
           SET screen_name = ?, current_credits = ?, all_time_worth = ?,
               rewards_claimed = ?, hands_played = ?, updated_at = ?
           WHERE player_id = ?`,
        )
        .bind(
          nextName,
          nextCurrent,
          nextAllTime,
          nextRewards,
          nextHands,
          now,
          input.playerId,
        )
        .run();

      savedEntry = {
        playerId: input.playerId,
        screenName: nextName,
        currentCredits: nextCurrent,
        allTimeWorth: nextAllTime,
        rewardsClaimed: nextRewards,
        handsPlayed: nextHands,
        updatedAt: now,
      };
    }
  }

  const [standing, totalPlayers] = await Promise.all([
    computeStanding(db, savedEntry, 'current'),
    countTotalPlayers(db),
  ]);

  return {
    ok: true,
    ...(throttled ? { throttled: true } : {}),
    entry: standing.entry,
    rank: standing.rank,
    totalPlayers,
    nextAbove: standing.nextAbove,
  };
}

export type DeleteResult =
  | { ok: true; deleted: boolean }
  | { ok: false; status: 403; error: string };

export async function deleteEntry(
  db: LeaderboardDb,
  playerId: string,
  tokenHash: string,
): Promise<DeleteResult> {
  const existing = await db
    .prepare('SELECT token_hash FROM leaderboard_entries WHERE player_id = ?')
    .bind(playerId)
    .first<{ token_hash: string }>();

  if (!existing) {
    return { ok: true, deleted: false };
  }

  const validToken = await timingSafeEqualStrings(existing.token_hash, tokenHash);
  if (!validToken) {
    return { ok: false, status: 403, error: 'Player token mismatch.' };
  }

  await db.prepare('DELETE FROM leaderboard_entries WHERE player_id = ?').bind(playerId).run();
  return { ok: true, deleted: true };
}
