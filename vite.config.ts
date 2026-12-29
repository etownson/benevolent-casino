import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // Served from the root of https://benevolent-casino.lamest.games (GitHub Pages
  // custom domain) as well as local dev and the Worker asset fallback.
  base: '/',
  plugins: [react()],
  server: {
    // Tournament backend (wrangler dev, port 8787) — proxied so the client can
    // just use same-origin /ws and /api in development.
    proxy: {
      '/ws': { target: 'http://localhost:8787', ws: true },
      '/api': { target: 'http://localhost:8787' },
    },
  },
});