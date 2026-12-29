/**
 * Tournament WebSocket client — the browser side of src/net/protocol.ts.
 *
 * Owns exactly one socket to the Worker's /ws endpoint:
 *  - hosts connect with no room param (the Worker mints a fresh code),
 *  - guests connect with ?room=CODE.
 * The first message on every (re)connection is a `hello` re-attaching the seat,
 * so a dropped connection transparently resumes the same match. Reconnects are
 * retried with a short backoff; the caller drives everything off onMsg/onStatus.
 */
import { ClientMsg, CreateMatch, ServerMsg } from './protocol';

export type ConnStatus = 'idle' | 'connecting' | 'open' | 'closed';

export interface ConnectOpts {
  role: 'host' | 'guest';
  name: string;
  /** Host-only match settings, applied when the room is first created. */
  create?: CreateMatch;
  /** Room code (guests). Omit for a brand-new host room. */
  room?: string;
}

export interface ClientEvents {
  onMsg: (msg: ServerMsg) => void;
  onStatus: (status: ConnStatus) => void;
}

const MAX_RETRIES = 6;

export class TournamentClient {
  private ev: ClientEvents;
  private opts: ConnectOpts | null = null;
  private ws: WebSocket | null = null;
  private url = '';
  private retries = 0;
  private stopped = false;
  private retryTimer: number | null = null;

  constructor(ev: ClientEvents) {
    this.ev = ev;
  }

  connect(opts: ConnectOpts): void {
    this.opts = opts;
    this.stopped = false;
    this.retries = 0;
    this.url = this.wsUrl(opts.room);
    this.open();
  }

  private wsUrl(room?: string): string {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const qs = room ? `?room=${encodeURIComponent(room)}` : '';
    return `${proto}//${location.host}/ws${qs}`;
  }

  /** Tear the socket down for good (leaving the room / unmounting). */
  disconnect(): void {
    this.stopped = true;
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.close(1000, 'bye');
      } catch {
        /* already gone */
      }
    }
    this.ev.onStatus('closed');
  }

  send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private open(): void {
    this.ev.onStatus('connecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.ev.onStatus('closed');
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      if (this.stopped || this.ws !== ws) return;
      this.retries = 0;
      this.ev.onStatus('open');
      // Re-announce the seat on every (re)connection.
      const o = this.opts!;
      this.send({
        t: 'hello',
        role: o.role,
        name: o.name,
        create: o.create,
      });
    };

    ws.onmessage = (e: MessageEvent) => {
      if (typeof e.data !== 'string') return;
      let msg: ServerMsg;
      try {
        msg = JSON.parse(e.data) as ServerMsg;
      } catch {
        return;
      }
      // Pin the resolved room code (hosts connect without ?room=) so any
      // subsequent reconnect rejoins the same room instead of minting a new one.
      if (msg.t === 'welcome' && msg.view?.roomId && this.opts && this.opts.room !== msg.view.roomId) {
        this.opts = { ...this.opts, room: msg.view.roomId };
        this.url = this.wsUrl(msg.view.roomId);
      }
      this.ev.onMsg(msg);
    };

    ws.onclose = (e: CloseEvent) => {
      if (this.ws === ws) this.ws = null;
      if (this.stopped) return;
      // Do not retry if the server explicitly replaced or rate-limited this socket.
      if (e.code === 4000 || e.code === 1008) {
        this.stopped = true;
        this.ev.onStatus('closed');
        return;
      }
      if (this.retries >= MAX_RETRIES) {
        this.ev.onStatus('closed');
        return;
      }
      this.retries += 1;
      this.ev.onStatus('connecting');
      this.retryTimer = window.setTimeout(() => {
        this.retryTimer = null;
        if (!this.stopped) this.open();
      }, 400 * this.retries);
    };

    ws.onerror = () => {
      // onclose always follows; nothing to do here.
    };
  }
}