---
name: local-tournament-server
description: >-
  Start, stop, and restart the local Benevolent Casino two-player tournament
  test server (Cloudflare Worker + Durable Object via Wrangler on port 8787,
  serving the built SPA from dist-worker/). Use when the user asks to start,
  stop, restart, or rebuild the local tournament server or test multiplayer
  tournaments locally.
---

# Local Tournament Test Server

The tournament test server runs `wrangler dev` (`npm run dev:server`) on
`http://localhost:8787`. It hosts the `TournamentRoom` Durable Object at `/ws`
and serves the static SPA from `dist-worker/` via the `ASSETS` binding.

> **Environment note:** In non-login shells, `node` and `npm` may not be on the
> default `PATH`. Prefix commands with `PATH=/usr/local/bin:$PATH`.

## Start

1. **Ensure `dist-worker/` is built and up to date** (skip if just built and no
   `src/` files changed):
   ```sh
   PATH=/usr/local/bin:$PATH npm run build:worker
   ```
   This runs inside the sandbox (`BypassSandbox: false`).
2. **Start Wrangler as a background daemon:**
   ```sh
   PATH=/usr/local/bin:$PATH npm run dev:server
   ```
   - Set `IsDaemon: true`.
   - `wrangler dev` writes to `~/Library/Preferences/.wrangler/` and binds
     `localhost:8787`, so if sandboxed execution fails with `EPERM`, retry with
     `BypassSandbox: true`.
3. **Verify startup:** Confirm the output or task log contains:
   `[wrangler:info] Ready on http://localhost:8787`
   and local bindings for `env.TOURNAMENT_ROOM` and `env.ASSETS`.

## Stop

1. **If started in this conversation:**
   - Call `manage_task` with `Action: "list"` to find the `dev:server` task ID.
   - Call `manage_task` with `Action: "kill"` on that task ID.
2. **If an external/previous process is still holding port 8787:**
   - Check with `lsof -ti :8787` and stop with `kill <pid>` (use
     `BypassSandbox: true` if sandboxed `lsof` cannot inspect host listeners).

## Restart

1. **Stop** the running server using the Stop steps above.
2. **Rebuild static assets** if any frontend files under `src/` changed:
   ```sh
   PATH=/usr/local/bin:$PATH npm run build:worker
   ```
   *(Server-only changes under `server/` are picked up automatically by
   `wrangler dev`, though restarting is still useful to clear stuck sessions or
   re-bind port 8787.)*
3. **Start** the server again and verify `Ready on http://localhost:8787`.

## Optional: Vite HMR Mode

If the user wants live frontend hot-reload instead of rebuilding `dist-worker/`
on every edit, keep `npm run dev:server` running on `:8787` and also start
`PATH=/usr/local/bin:$PATH npm run dev` (`vite` proxies `/ws` and `/api` to
`http://localhost:8787` per `vite.config.ts`).
