// @ts-check
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import { createProxyMiddleware } from 'http-proxy-middleware';

// Dashboard frontend (read-only). Static output; all live data is fetched
// client-side from the backend API through the /api proxy:
//   dev:    Vite dev-server middleware below proxies /api/* → BACKEND_URL
//           (NOTE: Astro 7 no longer supports `server.proxy`, so this is a
//            small Vite plugin instead of declarative config)
//   prod:   frontend/server.js (Express) proxies /api/* → BACKEND_URL
// The backend requires no CORS changes: the browser only ever talks to one
// origin (this frontend server) in both modes.
const backendUrl = process.env.BACKEND_URL || 'http://localhost:3000';

/** Vite plugin: mount an hpm proxy at /api for the dev (and preview) server. */
function apiDevProxy(target) {
  return {
    name: 'ssh-dashboard-api-proxy',
    configureServer(server) {
      const proxy = createProxyMiddleware({
        target,
        changeOrigin: true,
        // /api/sites?format=json → <target>/sites?format=json
        pathRewrite: { '^/api': '' }
      });
      // Register directly (pre-hook): runs before Astro's own middleware so
      // /api/* is intercepted instead of falling through to a 404. Strict
      // matcher guards against prefix collisions like /apixyz.
      server.middlewares.use((req, res, next) => {
        const u = req.url || '';
        if (u === '/api' || u.startsWith('/api/') || u.startsWith('/api?')) {
          proxy(req, res, next);
        } else {
          next();
        }
      });
    }
  };
}

export default defineConfig({
  integrations: [react()],
  output: 'static',
  vite: {
    plugins: [apiDevProxy(backendUrl)]
  }
});