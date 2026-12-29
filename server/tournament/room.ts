/**
 * TournamentRoom — one Durable Object per room code. Owns the two client
 * WebSockets, persists the authoritative MatchState to storage on real state
 * transitions, and enforces the forfeit grace period.
 *
 * Uses the WebSocket Hibernation API: sockets are accepted with
 * `ctx.acceptWebSocket()`, per-socket metadata (room code + seat) lives in
 * serialized attachments, and the Match is cached in memory while awake and
 * loaded lazily from storage after hibernation.
 *
 * Free-tier safeguards:
 *  - In-memory match cache: one row read per wake instead of one per message.
 *  - Write-only-on-change: rejected intents and no-ops (duplicate READY,
 *    identical holds, already-detached socket) skip storage writes and
 *    broadcasts.
 *  - Per-socket token bucket: caps runaway clients/scripts with zero storage
 *    reads/writes once throttled and closes persistent abusers (code 1008).
 */
import { DurableObject } from 'cloudflare:workers';
import { ClientMsg, ServerMsg } from '../../src/net/protocol';
import { ActionResult, Match } from './match';
import { MatchState } from './types';

/** Grace period before a disconnected player forfeits a live match. */
const FORFEIT_AFTER_MS = 120_000;
const STORAGE_KEY = 'match';

/** Per-socket message budget: generous for human play, safe against runaway loops. */
const MSG_BURST = 30;
const MSG_SUSTAINED_PER_SEC = 10;
const MAX_RATE_VIOLATIONS = 50;
const RATE_WARN_COOLDOWN_MS = 2_000;

interface Attachment {
  room: string;
  role?: 0 | 1;
}

interface RateBucket {
  tokens: number;
  at: number;
  violations: number;
  warnedAt: number;
}

type HelloMsg = Extract<ClientMsg, { t: 'hello' }>;

export class TournamentRoom extends DurableObject<unknown> {
  /** Lazily loaded match cached for the current awake period. */
  private match: Match | null = null;
  /** Cached socket attachments to avoid repeated deserialization. */
  private atts = new WeakMap<WebSocket, Attachment>();
  /** Per-socket token buckets for abuse / runaway-loop protection. */
  private buckets = new WeakMap<WebSocket, RateBucket>();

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
    const att: Attachment = { room };
    server.serializeAttachment(att);
    this.atts.set(server, att);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (!this.checkRateLimit(ws)) return;
    if (typeof message !== 'string') return;
    let msg: ClientMsg;
    try {
      const parsed = JSON.parse(message) as unknown;
      if (!parsed || typeof parsed !== 'object' || typeof (parsed as { t?: unknown }).t !== 'string') {
        return;
      }
      msg = parsed as ClientMsg;
    } catch {
      return;
    }
    const att = this.attOf(ws);
    const room = att?.room ?? '';

    if (msg.t === 'hello') {
      await this.handleHello(ws, room, msg);
      return;
    }
    if (!att || att.role === undefined) {
      this.send(ws, { t: 'error', code: 'say-hello', message: 'Send a hello message first.' });
      return;
    }
    const match = await this.ensureMatch();
    if (!match) return;
    const role = att.role;

    let res: ActionResult;
    switch (msg.t) {
      case 'start':
        res = role === 0 ? match.start() : { ok: false, error: 'host-only' };
        break;
      case 'action':
        res = match.action(role, msg.action);
        break;
      case 'holds':
        res = Array.isArray(msg.holds)
          ? match.holds(role, msg.holds)
          : { ok: false, error: 'bad-holds' };
        break;
      case 'ready':
        res = match.ready(role, Array.isArray(msg.holds) ? msg.holds : undefined);
        break;
      case 'leave': {
        // Graceful leave = detach. The seat stays claimable (reconnect with the
        // same code) and the forfeit alarm covers a live match.
        const changed = match.detach(role);
        res = { ok: true, changed };
        break;
      }
      default:
        res = { ok: false, error: 'unknown-message' };
    }
    if (!res.ok) {
      if (res.error) {
        this.send(ws, { t: 'error', code: res.error, message: res.error });
      }
      return;
    }
    if (res.changed === false) return;

    await this.save(match);
    // The actor included: they need the post-action view too.
    this.broadcast(match);
    if (msg.t === 'leave') {
      this.notifyOpponent(role, { t: 'opp', status: 'left' });
      const phase = match.state.phase;
      if (phase === 'playing' || phase === 'settling') {
        await this.ctx.storage.setAlarm(Date.now() + FORFEIT_AFTER_MS);
      }
    }
  }

  async webSocketClose(
    ws: WebSocket,
    _code: number,
    _reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    const att = this.attOf(ws);
    if (!att || att.role === undefined) return;
    const role = att.role;
    // If a live replacement socket already holds this seat, this close is stale.
    const replaced = this.ctx.getWebSockets().some((o) => {
      if (o === ws) return false;
      if (o.readyState !== WebSocket.OPEN) return false;
      return this.attOf(o)?.role === role;
    });
    if (replaced) return;
    const match = await this.ensureMatch();
    if (!match) return;
    if (!match.detach(role)) return;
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
    const match = await this.ensureMatch();
    if (!match) return;
    const res = match.forfeit();
    if (!res.ok) return;
    await this.save(match);
    this.broadcast(match);
  }

  // --- internals -----------------------------------------------------------------

  private async handleHello(ws: WebSocket, room: string, msg: HelloMsg): Promise<void> {
    const role: 0 | 1 = msg.role === 'host' ? 0 : 1;
    let match = await this.ensureMatch();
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
    // If this seat is marked connected in storage but no other live OPEN socket
    // holds it (e.g. a quick refresh before webSocketClose fired, or a dropped
    // socket after eviction), free the seat before attaching.
    if (match.state.players[role].connected) {
      const hasLiveHolder = this.ctx.getWebSockets().some((other) => {
        if (other === ws) return false;
        if (other.readyState !== WebSocket.OPEN) return false;
        return this.attOf(other)?.role === role;
      });
      if (!hasLiveHolder) match.detach(role);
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
    const next: Attachment = { room, role };
    ws.serializeAttachment(next);
    this.atts.set(ws, next);
    // Clean up any stale socket still attached to this seat.
    for (const other of this.ctx.getWebSockets()) {
      if (other === ws) continue;
      if (this.attOf(other)?.role === role) {
        try {
          other.close(4000, 'replaced');
        } catch {
          /* ignore */
        }
      }
    }
    await this.save(match);
    // Forfeit alarms are only ever armed during live phases.
    if (match.state.phase === 'playing' || match.state.phase === 'settling') {
      await this.ctx.storage.deleteAlarm();
    }
    this.send(ws, { t: 'welcome', view: match.view(role) });
    this.notifyOpponent(role, {
      t: 'opp',
      status: 'joined',
      name: match.state.players[role].name,
    });
    this.broadcast(match, ws);
  }

  /** Lazily load the match — one row read per DO wake period. */
  private async ensureMatch(): Promise<Match | null> {
    if (this.match) return this.match;
    const stored = await this.ctx.storage.get<MatchState>(STORAGE_KEY);
    this.match = stored ? Match.restore(stored) : null;
    return this.match;
  }

  private async save(match: Match): Promise<void> {
    this.match = match;
    await this.ctx.storage.put(STORAGE_KEY, match.state);
  }

  /** Per-socket token bucket. Returns false (zero storage ops) when throttled. */
  private checkRateLimit(ws: WebSocket): boolean {
    const now = Date.now();
    let b = this.buckets.get(ws);
    if (!b) {
      b = { tokens: MSG_BURST, at: now, violations: 0, warnedAt: 0 };
      this.buckets.set(ws, b);
    }
    b.tokens = Math.min(MSG_BURST, b.tokens + ((now - b.at) / 1000) * MSG_SUSTAINED_PER_SEC);
    b.at = now;
    if (b.tokens >= 1) {
      b.tokens -= 1;
      b.violations = 0;
      return true;
    }
    b.violations += 1;
    if (b.violations >= MAX_RATE_VIOLATIONS) {
      try {
        ws.close(1008, 'rate-limited');
      } catch {
        /* already gone */
      }
      return false;
    }
    if (now - b.warnedAt >= RATE_WARN_COOLDOWN_MS) {
      b.warnedAt = now;
      this.send(ws, { t: 'error', code: 'rate-limited', message: 'Slow down — too many messages.' });
    }
    return false;
  }

  private attOf(ws: WebSocket): Attachment | null {
    const cached = this.atts.get(ws);
    if (cached) return cached;
    const att = ws.deserializeAttachment() as Attachment | null;
    if (att) this.atts.set(ws, att);
    return att;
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
      const att = this.attOf(ws);
      if (!att || att.role === undefined) continue;
      if (ws === except) continue;
      if (ws.readyState !== WebSocket.OPEN) continue;
      this.send(ws, { t: 'state', view: match.view(att.role) });
    }
  }

  private notifyOpponent(role: 0 | 1, msg: ServerMsg): void {
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.attOf(ws);
      if (att?.role === (1 - role) && ws.readyState === WebSocket.OPEN) {
        this.send(ws, msg);
        return;
      }
    }
  }
}
