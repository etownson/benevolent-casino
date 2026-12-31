/**
 * HTTP handler for /api/leaderboard and /api/leaderboard/me.
 * Runs inside the benevolent-casino Cloudflare Worker against env.LEADERBOARD_DB.
 */
import type { DeleteScoreResponse, SyncScoreResponse } from '../../src/net/leaderboardTypes';
import { deleteEntry, getLeaderboard, LeaderboardDb, upsertEntry } from './store';
import {
  hashEditToken,
  parseDeletePayload,
  parseLimit,
  parseMode,
  parsePlayerId,
  parseSyncPayload,
} from './validation';

const MAX_SYNC_BODY_BYTES = 2048;
const MAX_DELETE_BODY_BYTES = 1024;

function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
    },
  });
}

async function readBoundedJson(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; data: unknown } | { ok: false; status: 400 | 413; error: string }> {
  const contentLength = request.headers.get('content-length');
  if (contentLength) {
    const parsedLen = Number(contentLength);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      return { ok: false, status: 413, error: 'Payload too large.' };
    }
  }
  if (!request.body) {
    return { ok: false, status: 400, error: 'Missing request body.' };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { ok: false, status: 413, error: 'Payload too large.' };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const text = new TextDecoder().decode(merged);
    return { ok: true, data: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON payload.' };
  }
}

export async function handleLeaderboardApi(
  request: Request,
  url: URL,
  db: LeaderboardDb,
): Promise<Response> {
  const path = url.pathname.replace(/\/+$/, '');
  try {
    if (path === '/api/leaderboard') {
      if (request.method !== 'GET') {
        return jsonResponse({ error: 'Method not allowed.' }, 405);
      }
      const mode = parseMode(url.searchParams.get('mode'));
      const limit = parseLimit(url.searchParams.get('limit'));
      const playerId = parsePlayerId(url.searchParams.get('playerId'));
      const snapshot = await getLeaderboard(db, mode, limit, playerId);
      return jsonResponse(snapshot, 200);
    }

    if (path === '/api/leaderboard/me') {
      if (request.method === 'PUT') {
        const bodyRes = await readBoundedJson(request, MAX_SYNC_BODY_BYTES);
        if (!bodyRes.ok) {
          return jsonResponse({ error: bodyRes.error }, bodyRes.status);
        }
        const parsed = parseSyncPayload(bodyRes.data);
        if (!parsed.ok) {
          return jsonResponse({ error: parsed.error }, 400);
        }
        const tokenHash = await hashEditToken(parsed.value.editToken);
        const result = await upsertEntry(db, parsed.value, tokenHash);
        if (!result.ok) {
          return jsonResponse({ error: result.error }, result.status);
        }
        const response: SyncScoreResponse = {
          ok: true,
          ...(result.throttled ? { throttled: true } : {}),
          entry: result.entry,
          rank: result.rank,
          totalPlayers: result.totalPlayers,
          nextAbove: result.nextAbove,
        };
        return jsonResponse(response, 200);
      }

      if (request.method === 'DELETE') {
        const bodyRes = await readBoundedJson(request, MAX_DELETE_BODY_BYTES);
        if (!bodyRes.ok) {
          return jsonResponse({ error: bodyRes.error }, bodyRes.status);
        }
        const parsed = parseDeletePayload(bodyRes.data);
        if (!parsed.ok) {
          return jsonResponse({ error: parsed.error }, 400);
        }
        const tokenHash = await hashEditToken(parsed.value.editToken);
        const result = await deleteEntry(db, parsed.value.playerId, tokenHash);
        if (!result.ok) {
          return jsonResponse({ error: result.error }, result.status);
        }
        const response: DeleteScoreResponse = {
          ok: true,
          deleted: result.deleted,
        };
        return jsonResponse(response, 200);
      }

      return jsonResponse({ error: 'Method not allowed.' }, 405);
    }

    return jsonResponse({ error: 'Not found.' }, 404);
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'leaderboard_api_error',
        method: request.method,
        path,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return jsonResponse({ error: 'Internal server error.' }, 500);
  }
}
