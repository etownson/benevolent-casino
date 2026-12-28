/**
 * Benevolent Casino — tournament Worker.
 *
 * Routes:
 *   /ws[?room=CODE]  → tournament Durable Object (WebSocket Hibernation API).
 *                      No room param = the host is creating a new room; a
 *                      fresh code is generated and forwarded to the DO.
 *   everything else  → static assets (the built SPA, base '/').
 *
 * The solo game on GitHub Pages is untouched; this Worker serves the
 * multiplayer tournament plus its own copy of the SPA so both players are on
 * the same origin as the server.
 */
import { randomRoomCode } from '../src/net/protocol';
import { TournamentRoom } from './tournament/room';

// Wrangler requires Durable Object classes to be exported from the entrypoint.
export { TournamentRoom };

export interface Env {
  TOURNAMENT_ROOM: DurableObjectNamespace<TournamentRoom>;
  ASSETS: Fetcher;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      return handleWs(request, url, env);
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

async function handleWs(request: Request, url: URL, env: Env): Promise<Response> {
  const raw = url.searchParams.get('room');
  let room: string;
  if (raw === null || raw === '') {
    // Host creating a brand-new room.
    room = randomRoomCode();
  } else {
    room = raw.toUpperCase().replace(/[^A-Z2-9]/g, '');
    if (room.length !== 5) {
      return new Response('Invalid room code', { status: 400 });
    }
  }
  const id = env.TOURNAMENT_ROOM.idFromName(`room-${room}`);
  const stub = env.TOURNAMENT_ROOM.get(id);
  // Forward the upgrade (headers included) to the DO with the resolved code.
  const fwd = new URL(request.url);
  fwd.searchParams.set('room', room);
  return stub.fetch(new Request(fwd.toString(), request));
}
