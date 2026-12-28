/**
 * TournamentRoom — one Durable Object per room code. Owns the two client
 * WebSockets, persists the authoritative MatchState to storage after every
 * mutation, and enforces the forfeit grace period.
 *
 * Uses the WebSocket Hibernation API: sockets are accepted with
 * `state.acceptWebSocket()`, per-socket data (room code + seat) lives in
 * serialized attachments, and the Match itself is loaded from / saved to
 * storage on demand — so the DO can safely hibernate between messages.
 */
import { DurableObject } from 'cloudflare:workers';
import { ClientMsg, ServerMsg } from '../../src/net/protocol';
import { Match } from './match';
import { MatchState } from './types';

/** Grace period before a disconnected player forfeits a live match. */
const FORFEIT_AFTER_MS = 120_000;
const STORAGE_KEY = 'match';

interface Attachment {
  room: string;
  role?: 0 | 1;
}

type HelloMsg = Extract<ClientMsg, { t: 'hello' }>;

export class TournamentRoom extends DurableObject<unknown> {
  constructor(ctx: DurableObjectState, _env: unknown) {
    super(ctx, _env);
  }

  async fetch(request: Request): Promise<Response> {
    if ((request.headers.get('Upgrade') ?? '').toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }
    const url = new URL(request.url);
    const room = (url.searchParams.get('room') ?? '')
      .toUpperCase()
      .replace(/[^A-Z2-9]/g, '')
      .slice(0, 5);
    if (room.length !== 5) {
      return new Response('Invalid room code', { status: 400 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ room } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    let msg: ClientMsg;
    try {
      msg = JSON.parse(message) as ClientMsg;
    } catch {
      return;
    }
    const att = ws.deserializeAttachment() as Attachment | null;
    const room = att?.room ?? '';

    if (msg.t === 'hello') {
      await this.handleHello(ws, room, msg);
      return;
    }
    if (!att || att.role === undefined) {
      this.send(ws, { t: 'error', code: 'say-hello', message: 'Send a hello message first.' });
      return;
    }
    const match = await this.load();
    if (!match) return;
    const role = att.role;

    let res: { ok: boolean; error?: string };
    switch (msg.t) {
      case 'start':
        res = role === 0 ? match.start() : { ok: false, error: 'host-only' };
        break;
      case 'action':
        res = match.action(role, msg.action);
        break;
      case 'holds':
        res = match.holds(role, msg.holds);
        break;
      case 'ready':
        res = match.ready(role);
        break;
      case 'leave':
        // Graceful leave = detach. The seat stays claimable (reconnect with the
        // same code) and the forfeit alarm covers a live match.
        match.detach(role);
        res = { ok: true };
        break;
      default:
        res = { ok: false, error: 'unknown-message' };
    }
    if (!res.ok && res.error) {
      this.send(ws, { t: 'error', code: res.error, message: res.error });
    }
    await this.save(match);
    // The actor included: they need the post-action view too.
    this.broadcast(match);
    if (msg.t === 'leave') {
      this.notifyOpponent(role, { t: 'opp', status: 'left' });
    }
  }

  async webSocketClose(
    ws: WebSocket,
    _code: number,
    _reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!att || att.role === undefined) return;
    const match = await this.load();
    if (!match) return;
    const role = att.role;
    // If a replacement socket already holds this seat, this close is stale.
    const replaced = this.ctx.getWebSockets().some((o) => {
      if (o === ws) return false;
      const oa = o.deserializeAttachment() as Attachment | null;
      return oa?.role === role;
    });
    if (replaced) return;
    match.detach(role);
    await this.save(match);
    this.notifyOpponent(role, { t: 'opp', status: 'left' });
    this.broadcast(match);
    const phase = match.state.phase;
    if (phase === 'playing' || phase === 'settling') {
      await this.ctx.storage.setAlarm(Date.now() + FORFEIT_AFTER_MS);
    }
  }

  async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    console.error('tournament socket error', error);
    try {
      ws.close(1011, 'internal error');
    } catch {
      /* already gone */
    }
  }

  /** Forfeit grace period expired: settle the match if still nobody home. */
  async alarm(): Promise<void> {
    const match = await this.load();
    if (!match) return;
    const res = match.forfeit();
    if (!res.ok) return;
    await this.save(match);
    this.broadcast(match);
  }

  // --- internals -----------------------------------------------------------------

  private async handleHello(ws: WebSocket, room: string, msg: HelloMsg): Promise<void> {
    const role: 0 | 1 = msg.role === 'host' ? 0 : 1;
    let match = await this.load();
    if (role === 0 && msg.create && !match) {
      match = new Match(room, msg.create);
    }
    if (!match) {
      this.send(ws, {
        t: 'error',
        code: 'no-room',
        message: 'No match with that code yet — ask the host to create one, then join.',
      });
      return;
    }
    const res = match.attach(role, msg.name);
    if (!res.ok) {
      this.send(ws, {
        t: 'error',
        code: res.error ?? 'join-failed',
        message: res.error === 'seat-taken' ? 'That seat is already taken.' : 'Could not join.',
      });
      return;
    }
    ws.serializeAttachment({ room, role } satisfies Attachment);
    // Take over any stale socket still attached to this seat.
    for (const other of this.ctx.getWebSockets()) {
      if (other === ws) continue;
      const oa = other.deserializeAttachment() as Attachment | null;
      if (oa?.role === role) {
        try {
          other.close(4000, 'replaced');
        } catch {
          /* ignore */
        }
      }
    }
    await this.save(match);
    await this.ctx.storage.deleteAlarm();
    this.send(ws, { t: 'welcome', view: match.view(role) });
    this.notifyOpponent(role, {
      t: 'opp',
      status: 'joined',
      name: match.state.players[role].name,
    });
    this.broadcast(match, ws);
  }

  private async load(): Promise<Match | null> {
    const stored = await this.ctx.storage.get<MatchState>(STORAGE_KEY);
    if (!stored) return null;
    return Match.restore(stored);
  }

  private async save(match: Match): Promise<void> {
    await this.ctx.storage.put(STORAGE_KEY, match.state);
  }

  private send(ws: WebSocket, msg: ServerMsg): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* socket went away mid-send */
    }
  }

  /** Push each connected seat its own filtered view. */
  private broadcast(match: Match, except?: WebSocket): void {
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (!att || att.role === undefined) continue;
      if (ws === except) continue;
      if (ws.readyState !== WebSocket.OPEN) continue;
      this.send(ws, { t: 'state', view: match.view(att.role) });
    }
  }

  private notifyOpponent(role: 0 | 1, msg: ServerMsg): void {
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (att?.role === (1 - role) && ws.readyState === WebSocket.OPEN) {
        this.send(ws, msg);
        return;
      }
    }
  }
}
