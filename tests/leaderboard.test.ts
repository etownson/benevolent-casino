/**
 * Self-Worth Index™ Leaderboard tests — validation, Web Crypto token hashing,
 * real SQLite execution of migrations/0001_create_leaderboard.sql through the
 * Worker API handler, dual-mode ranking (current vs alltime), ownership checks,
 * opt-out deletion, and localStorage v1 save migration.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { handleLeaderboardApi } from '../server/leaderboard/api';
import { LeaderboardDb, LeaderboardPrepared, upsertEntry } from '../server/leaderboard/store';
import {
  hashEditToken,
  parseDeletePayload,
  parseLimit,
  parseMode,
  parsePlayerId,
  parseSyncPayload,
  sanitizeScreenName,
  timingSafeEqualStrings,
} from '../server/leaderboard/validation';
import type { LeaderboardResponse, SyncScoreResponse } from '../src/net/leaderboardTypes';
import { GOAL_CREDITS, loadPersisted, START_BANKROLL } from '../src/ui/persist';

const MIGRATION_SQL = readFileSync(
  resolve(process.cwd(), 'migrations/0001_create_leaderboard.sql'),
  'utf8',
);

/** Wraps Node's built-in SQLite (`node:sqlite`) in the D1 subset used by `store.ts`. */
function createTestDb(): LeaderboardDb {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(MIGRATION_SQL);

  function wrap(sql: string, bound: unknown[] = []): LeaderboardPrepared {
    return {
      bind(...values: unknown[]) {
        return wrap(sql, values);
      },
      async first<T = unknown>(): Promise<T | null> {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...(bound as SQLInputValue[]));
        return (row as T | undefined) ?? null;
      },
      async all<T = unknown>(): Promise<{ results: T[] }> {
        const stmt = sqlite.prepare(sql);
        const rows = stmt.all(...(bound as SQLInputValue[]));
        return { results: rows as T[] };
      },
      async run(): Promise<unknown> {
        const stmt = sqlite.prepare(sql);
        return stmt.run(...(bound as SQLInputValue[]));
      },
    };
  }

  return {
    prepare(query: string) {
      return wrap(query);
    },
  };
}

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';
const UUID_4 = '44444444-4444-4444-8444-444444444444';
const TOKEN_1 = 'a'.repeat(64);
const TOKEN_2 = 'b'.repeat(64);
const TOKEN_3 = 'c'.repeat(64);
const TOKEN_4 = 'd'.repeat(64);

function apiReq(
  path: string,
  method: 'GET' | 'PUT' | 'DELETE' | 'POST' = 'GET',
  body?: unknown,
): { request: Request; url: URL } {
  const url = new URL(`https://benevolent-casino.lamest.games${path}`);
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  return { request: new Request(url.toString(), init), url };
}

describe('leaderboard validation & crypto', () => {
  it('sanitizes screen names and strips control characters', () => {
    expect(sanitizeScreenName('  Lady\u0007   Luck  ')).toBe('Lady Luck');
    expect(sanitizeScreenName('A'.repeat(40))).toHaveLength(20);
    expect(sanitizeScreenName('   \n\t  ')).toBeNull();
    expect(sanitizeScreenName(123)).toBeNull();
  });

  it('validates sync payloads, rounds tenths, and clamps allTimeWorth >= currentCredits', () => {
    const res = parseSyncPayload({
      playerId: UUID_1.toUpperCase(),
      editToken: TOKEN_1,
      screenName: '  High Roller ',
      currentCredits: 1234.56,
      allTimeWorth: 900,
      rewardsClaimed: 2,
      handsPlayed: 88,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.playerId).toBe(UUID_1);
    expect(res.value.screenName).toBe('High Roller');
    expect(res.value.currentCredits).toBe(1234.6);
    expect(res.value.allTimeWorth).toBe(1234.6);
    expect(res.value.rewardsClaimed).toBe(2);
    expect(res.value.handsPlayed).toBe(88);
  });

  it('rejects malformed sync and delete payloads', () => {
    expect(parseSyncPayload(null).ok).toBe(false);
    expect(
      parseSyncPayload({
        playerId: 'not-a-uuid',
        editToken: TOKEN_1,
        screenName: 'Ace',
        currentCredits: 500,
        allTimeWorth: 500,
        rewardsClaimed: 0,
        handsPlayed: 1,
      }).ok,
    ).toBe(false);
    expect(
      parseSyncPayload({
        playerId: UUID_1,
        editToken: 'too-short',
        screenName: 'Ace',
        currentCredits: 500,
        allTimeWorth: 500,
        rewardsClaimed: 0,
        handsPlayed: 1,
      }).ok,
    ).toBe(false);
    expect(
      parseSyncPayload({
        playerId: UUID_1,
        editToken: TOKEN_1,
        screenName: 'Ace',
        currentCredits: -5,
        allTimeWorth: 500,
        rewardsClaimed: 0,
        handsPlayed: 1,
      }).ok,
    ).toBe(false);
    expect(parseDeletePayload({ playerId: UUID_1, editToken: 'bad' }).ok).toBe(false);
    expect(parseMode('alltime')).toBe('alltime');
    expect(parseMode('anything')).toBe('current');
    expect(parseLimit('999')).toBe(50);
    expect(parseLimit('0')).toBe(1);
    expect(parsePlayerId('bad')).toBeNull();
  });

  it('hashes edit tokens deterministically and compares in constant time', async () => {
    const h1 = await hashEditToken(TOKEN_1);
    const h1Again = await hashEditToken(TOKEN_1);
    const h2 = await hashEditToken(TOKEN_2);
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h1Again);
    expect(h1).not.toBe(h2);
    expect(await timingSafeEqualStrings(h1, h1Again)).toBe(true);
    expect(await timingSafeEqualStrings(h1, h2)).toBe(false);
  });
});

describe('leaderboard D1 store & HTTP API', () => {
  it('handles empty state, dual-mode ranking, prize redemptions, and gap-to-next-human', async () => {
    const db = createTestDb();

    // Empty leaderboard
    const emptyReq = apiReq('/api/leaderboard?mode=current');
    const emptyRes = await handleLeaderboardApi(emptyReq.request, emptyReq.url, db);
    expect(emptyRes.status).toBe(200);
    const emptyJson = (await emptyRes.json()) as LeaderboardResponse;
    expect(emptyJson.entries).toEqual([]);
    expect(emptyJson.totalPlayers).toBe(0);
    expect(emptyJson.me).toBeNull();

    // Player 1 reaches 7,600 CR, redeems Prize #1 -> drops to 500 CR live, keeps 7,600 CR all-time!
    const p1Put = apiReq('/api/leaderboard/me', 'PUT', {
      playerId: UUID_1,
      editToken: TOKEN_1,
      screenName: 'ResortIntern',
      currentCredits: 500,
      allTimeWorth: 7600,
      rewardsClaimed: 1,
      handsPlayed: 220,
    });
    const p1Res = await handleLeaderboardApi(p1Put.request, p1Put.url, db);
    expect(p1Res.status).toBe(200);

    // Player 2 has 4,200.5 CR live & all-time
    const p2Put = apiReq('/api/leaderboard/me', 'PUT', {
      playerId: UUID_2,
      editToken: TOKEN_2,
      screenName: 'CountDracula',
      currentCredits: 4200.5,
      allTimeWorth: 4200.5,
      rewardsClaimed: 0,
      handsPlayed: 95,
    });
    expect((await handleLeaderboardApi(p2Put.request, p2Put.url, db)).status).toBe(200);

    // Player 3 has 1,800 CR live & all-time
    const p3Put = apiReq('/api/leaderboard/me', 'PUT', {
      playerId: UUID_3,
      editToken: TOKEN_3,
      screenName: 'BuddingAce',
      currentCredits: 1800,
      allTimeWorth: 1800,
      rewardsClaimed: 0,
      handsPlayed: 40,
    });
    const p3Res = await handleLeaderboardApi(p3Put.request, p3Put.url, db);
    const p3Json = (await p3Res.json()) as SyncScoreResponse;
    expect(p3Json.rank).toBe(2);
    expect(p3Json.totalPlayers).toBe(3);
    expect(p3Json.nextAbove).toEqual({
      rank: 1,
      screenName: 'CountDracula',
      currentCredits: 4200.5,
      allTimeWorth: 4200.5,
    });

    // Live Self-Worth (current): CountDracula (4200.5) > BuddingAce (1800) > ResortIntern (500)
    const curReq = apiReq(`/api/leaderboard?mode=current&playerId=${UUID_1}`);
    const curJson = (await (
      await handleLeaderboardApi(curReq.request, curReq.url, db)
    ).json()) as LeaderboardResponse;
    expect(curJson.entries.map((e) => e.screenName)).toEqual([
      'CountDracula',
      'BuddingAce',
      'ResortIntern',
    ]);
    expect(curJson.me?.rank).toBe(3);
    expect(curJson.me?.nextAbove?.screenName).toBe('BuddingAce');
    // Ensure token_hash is never exposed publicly
    expect(JSON.stringify(curJson)).not.toContain('token_hash');

    // All-Time Worth (alltime): ResortIntern (7600) > CountDracula (4200.5) > BuddingAce (1800)
    const allReq = apiReq(`/api/leaderboard?mode=alltime&playerId=${UUID_1}`);
    const allJson = (await (
      await handleLeaderboardApi(allReq.request, allReq.url, db)
    ).json()) as LeaderboardResponse;
    expect(allJson.entries.map((e) => e.screenName)).toEqual([
      'ResortIntern',
      'CountDracula',
      'BuddingAce',
    ]);
    expect(allJson.me?.rank).toBe(1);
    expect(allJson.me?.nextAbove).toBeNull();
  });

  it('computes exact rank and nextAbove even when caller is outside Top-N limit', async () => {
    const db = createTestDb();
    const players = [
      { id: UUID_1, tok: TOKEN_1, name: 'Gold', cr: 5000, t: 1000 },
      { id: UUID_2, tok: TOKEN_2, name: 'Silver', cr: 3000, t: 2000 },
      { id: UUID_3, tok: TOKEN_3, name: 'Bronze', cr: 2000, t: 3000 },
      { id: UUID_4, tok: TOKEN_4, name: 'Humble', cr: 500, t: 4000 },
    ];
    for (const p of players) {
      await upsertEntry(
        db,
        {
          playerId: p.id,
          editToken: p.tok,
          screenName: p.name,
          currentCredits: p.cr,
          allTimeWorth: p.cr,
          rewardsClaimed: 0,
          handsPlayed: 10,
        },
        await hashEditToken(p.tok),
        p.t,
      );
    }

    const req = apiReq(`/api/leaderboard?mode=current&limit=2&playerId=${UUID_4}`);
    const res = await handleLeaderboardApi(req.request, req.url, db);
    const json = (await res.json()) as LeaderboardResponse;
    expect(json.entries).toHaveLength(2);
    expect(json.totalPlayers).toBe(4);
    expect(json.me?.rank).toBe(4);
    expect(json.me?.nextAbove).toEqual({
      rank: 3,
      screenName: 'Bronze',
      currentCredits: 2000,
      allTimeWorth: 2000,
    });
  });

  it('enforces token ownership (403 on mismatch), monotonic allTimeWorth, and opt-out DELETE', async () => {
    const db = createTestDb();
    const t1 = await hashEditToken(TOKEN_1);

    const first = await upsertEntry(
      db,
      {
        playerId: UUID_1,
        editToken: TOKEN_1,
        screenName: 'Original',
        currentCredits: 3000,
        allTimeWorth: 9000,
        rewardsClaimed: 1,
        handsPlayed: 50,
      },
      t1,
      10_000,
    );
    expect(first.ok).toBe(true);

    // Wrong token rejected with 403 on PUT
    const hijackPut = apiReq('/api/leaderboard/me', 'PUT', {
      playerId: UUID_1,
      editToken: TOKEN_2,
      screenName: 'Impostor',
      currentCredits: 999999,
      allTimeWorth: 999999,
      rewardsClaimed: 5,
      handsPlayed: 1,
    });
    expect((await handleLeaderboardApi(hijackPut.request, hijackPut.url, db)).status).toBe(403);

    // Wrong token rejected with 403 on DELETE
    const hijackDel = apiReq('/api/leaderboard/me', 'DELETE', {
      playerId: UUID_1,
      editToken: TOKEN_2,
    });
    expect((await handleLeaderboardApi(hijackDel.request, hijackDel.url, db)).status).toBe(403);

    // Valid token updates currentCredits downward (e.g. losing streak) while preserving monotonic allTimeWorth
    const updated = await upsertEntry(
      db,
      {
        playerId: UUID_1,
        editToken: TOKEN_1,
        screenName: 'RenamedHero',
        currentCredits: 1200,
        allTimeWorth: 1200, // stale lower value should not regress stored 9000
        rewardsClaimed: 0,
        handsPlayed: 10,
      },
      t1,
      15_000,
    );
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.entry.screenName).toBe('RenamedHero');
      expect(updated.entry.currentCredits).toBe(1200);
      expect(updated.entry.allTimeWorth).toBe(9000);
      expect(updated.entry.rewardsClaimed).toBe(1);
      expect(updated.entry.handsPlayed).toBe(50);
    }

    // Valid DELETE removes the player completely
    const delReq = apiReq('/api/leaderboard/me', 'DELETE', {
      playerId: UUID_1,
      editToken: TOKEN_1,
    });
    const delRes = await handleLeaderboardApi(delReq.request, delReq.url, db);
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ ok: true, deleted: true });

    const after = apiReq('/api/leaderboard');
    const afterJson = (await (
      await handleLeaderboardApi(after.request, after.url, db)
    ).json()) as LeaderboardResponse;
    expect(afterJson.totalPlayers).toBe(0);
  });

  it('rejects oversized bodies (413), invalid JSON (400), unsupported methods (405), and unknown paths (404)', async () => {
    const db = createTestDb();

    const bigReq = apiReq('/api/leaderboard/me', 'PUT', 'x'.repeat(3000));
    expect((await handleLeaderboardApi(bigReq.request, bigReq.url, db)).status).toBe(413);

    const badJson = apiReq('/api/leaderboard/me', 'PUT', '{not-json');
    expect((await handleLeaderboardApi(badJson.request, badJson.url, db)).status).toBe(400);

    const badMethod = apiReq('/api/leaderboard', 'POST', {});
    expect((await handleLeaderboardApi(badMethod.request, badMethod.url, db)).status).toBe(405);

    const unknownPath = apiReq('/api/leaderboard/nope', 'GET');
    expect((await handleLeaderboardApi(unknownPath.request, unknownPath.url, db)).status).toBe(404);
  });
});

describe('persist v1 save migration for leaderboard fields', () => {
  it('migrates legacy localStorage saves with playerId, token, creditsRedeemed, peakWorth, and opt-in', () => {
    const store = new Map<string, string>();
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
    try {
      store.set(
        'benevolent-casino-v1',
        JSON.stringify({
          bankroll: 1200,
          settings: { sfxVolume: 0.5, musicVolume: 0.25, theme: 'gilded-sanctuary' },
          profile: {
            screenName: 'VeteranGuest',
            onboarded: true,
            rewardsClaimed: 3,
            goalCredits: GOAL_CREDITS,
            handsPlayed: 412,
          },
        }),
      );
      const loaded = loadPersisted();
      expect(loaded.settings.leaderboardOptIn).toBe(true);
      expect(loaded.profile.playerId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
      expect(loaded.profile.leaderboardToken).toHaveLength(64);
      const expectedRedeemed = 3 * (GOAL_CREDITS - START_BANKROLL);
      expect(loaded.profile.creditsRedeemed).toBe(expectedRedeemed);
      expect(loaded.profile.peakWorth).toBe(1200 + expectedRedeemed);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: prevStorage,
      });
    }
  });
});
