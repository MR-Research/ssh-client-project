#!/usr/bin/env node
/**
 * frontend/server.js — production server for the built dashboard.
 *
 * Serves frontend/dist (static Astro output) and proxies /api/* to the
 * backend API, so the browser only ever talks to one origin (no CORS).
 *
 *   npm run frontend:build && npm run frontend      # build + serve
 *   node frontend/server.js                         # serve an existing build
 *
 * Env:
 *   FRONTEND_PORT   listen port            (default 8080)
 *   BACKEND_URL     API upstream           (default http://localhost:3000)
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = parseInt(process.env.FRONTEND_PORT, 10) || 8080;
const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:3000';
const DIST = path.join(__dirname, 'dist');

const app = express();

// /api/* → backend root (strip the /api prefix)
app.use('/api', createProxyMiddleware({
  target: BACKEND_URL,
  changeOrigin: true,
  pathRewrite: { '^/api': '' }
}));

// Static dashboard build
app.use(express.static(DIST));

// SPA-style fallback: extensionless unknown paths get the dashboard shell
// (hash routing lives under such paths); asset-suffixed misses (e.g. a typo'd
// /_astro/*.js) correctly fall through to a 404 instead of serving HTML.
app.get(/^(?!\/api\/).*/, (req, res, next) => {
  if (path.extname(req.path)) return next();
  res.sendFile(path.join(DIST, 'index.html'), (err) => { if (err) next(); });
});

app.listen(PORT, () => {
  console.log(`Dashboard frontend on http://localhost:${PORT} (API proxy → ${BACKEND_URL})`);
});