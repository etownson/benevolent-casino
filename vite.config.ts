import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // GitHub Pages serves project sites from /<repo-name>/. The Worker build
  // overrides this with `vite build --base=/` (see "build:worker").
  base: '/benevolent-casino/',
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