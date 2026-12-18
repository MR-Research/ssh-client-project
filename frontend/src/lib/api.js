/**
 * src/lib/api.js — the single place that knows the backend API contract.
 *
 * All calls go through the same-origin /api proxy (dev: astro dev server,
 * prod: frontend/server.js) → no CORS, identical island behavior everywhere.
 */

import { selectionLabel, selectionQuery } from './selection';

const BASE = (import.meta.env && import.meta.env.PUBLIC_API_BASE) || '/api';

const qs = (params) => {
  const entries = Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null && v !== '');
  if (!entries.length) return '';
  return '?' + entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
};

/**
 * R4-c — auth-aware fetch wrapper for the cookie-protected API surface.
 * Sends cookies same-origin; on a 401 (auth engaged, session missing or
 * expired) the user is bounced to /login remembering where they were
 * (location.replace — the login page never lands in history). EXCEPTION:
 * while a public share token is in the URL hash (#/<token>, mode 'share')
 * NO redirect happens — an anonymous share viewer must never be pulled into
 * the login flow; the 401 surfaces as a plain error instead (e.g. the map's
 * "discovery unavailable" note). Callers that should hide rather than
 * redirect on 401 (ShareButton) use raw fetch, not this wrapper.
 */
const SHARE_HASH_RE = /^#\/?[a-f0-9]{32}$/;
export function guardedFetch(url, init) {
  return fetch(url, { credentials: 'same-origin', ...init }).then(r => {
    if (r.status === 401) {
      let shareMode = false;
      try { shareMode = SHARE_HASH_RE.test(window.location.hash); } catch (e) { /* non-browser */ }
      if (!shareMode) {
        window.location.replace('/login?next=' + encodeURIComponent(window.location.pathname + window.location.search + window.location.hash));
      }
      throw new Error(shareMode ? 'authentication required (public share view)' : 'authentication required — redirecting to /login');
    }
    return r;
  });
}

/** R4-c: auth status — 200 {success, authenticated, user|null} when engaged;
 *  503 {code:'auth_not_configured'|'auth_misconfigured'} otherwise. Never
 *  401s (exempt path), so a plain fetch is correct here. */
export function authStatus() {
  return fetch(`${BASE}/auth/status?format=json`, { credentials: 'same-origin' })
    .then(r => r.json().catch(() => ({ success: false, httpStatus: r.status })));
}

/** R4-c: POST /auth/login — resolves { status, success, user?, code?, message? }.
 *  200 sets the ssh_ops_session cookie (same-origin, HttpOnly). */
export function login(username, password) {
  return fetch(`${BASE}/auth/login?format=json`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  }).then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
}

/** R4-c: POST /auth/logout — tolerant on the backend (200 always, clears the
 *  cookie); never throws. */
export function logout() {
  return fetch(`${BASE}/auth/logout`, { method: 'POST', credentials: 'same-origin' })
    .then(r => r.json().catch(() => ({ success: true })))
    .catch(() => ({ success: false }));
}

/** Service discovery: { totalSites, siteIdentifiers[{id,name,timezone,lat?,lon?,servers[]}],
 *  availableServers, availableCommands, commandCharts, serverCommands }.
 *  R4-c: guarded — a 401 (engaged auth, no session) redirects to /login. */
export function discover() {
  return guardedFetch(`${BASE}/`).then(r => {
    if (!r.ok) throw new Error(`discovery failed: HTTP ${r.status}`);
    return r.json();
  });
}

/**
 * Build an execution-stream URL for a scope.
 * scope is one of:
 *   { type: 'all' }                          → /sites
 *   { type: 'siteFirst', id }                → /sites/site/:id           (API quirk: FIRST server of the site only)
 *   { type: 'site', id }                     → /sites/site/:id/servers   (all servers in site)
 *   { type: 'server', id, name }             → /sites/site/:id/servers/:name
 * Options: { commandName ('all' default), summarize (boolean), signal }
 * Returns { url, label } — label is UI-facing and states the quirk explicitly.
 *
 * ⚠ DEPRECATED SURFACE (R6-12 residual risk): `summarize` DEFAULTS TO true
 * here — any future caller that omits it silently re-activates the
 * server-side summarize endpoint the dashboard stopped using in Round 6.
 * Zero call sites exist today; pass { summarize: false } explicitly if this
 * export is ever wired up again (or flip the default when convenient).
 */
export function runUrl(scope, { commandName = 'all', summarize = true } = {}) {
  let path;
  let label;
  if (scope.type === 'siteFirst') {
    path = `${BASE}/sites/site/${encodeURIComponent(scope.id)}`;
    label = `First server of site ${scope.id} (API /sites/site/:id runs one server)`;
  } else if (scope.type === 'site') {
    path = `${BASE}/sites/site/${encodeURIComponent(scope.id)}/servers`;
    label = `All servers in site ${scope.id}`;
  } else if (scope.type === 'server') {
    path = `${BASE}/sites/site/${encodeURIComponent(scope.id)}/servers/${encodeURIComponent(scope.name)}`;
    label = `Server ${scope.name} in site ${scope.id}`;
  } else {
    path = `${BASE}/sites`;
    label = 'All servers, all sites';
  }
  const query = qs({ format: 'json', commandName, summarize: summarize ? 'true' : undefined });
  return { url: path + query, label };
}

/**
 * Round-4 (item 12, contract R4-b): build a `/run` URL for a selection
 * object { commands: [], sites: [], servers: [] } from the frontend mirror
 * of lib/selection.js. Facet CSV rules follow selectionQuery (empty facets
 * omitted; empty selection = "run everything"); `summarize` is added on top
 * (selectionQuery is facet-only by design). Label via selectionLabel.
 * Returns { url, label }.
 */
export function runSelectionUrl(selection, { summarize = true } = {}) {
  const sel = selection || { commands: [], sites: [], servers: [] };
  const facetQuery = selectionQuery(sel); // '' when every facet is empty
  const query = facetQuery
    ? facetQuery.slice(1) + (summarize ? '&summarize=true' : '')
    : 'format=json' + (summarize ? '&summarize=true' : '');
  return { url: `${BASE}/run?${query}`, label: selectionLabel(sel) };
}

/** Client-side commandName pre-validation mirroring the backend (avoids 500s).
 *  Returns { valid, reason? } — 'all' and known commands are valid; chars and
 *  reserved words rejected exactly like lib/scripts.js on the backend. */
const RESERVED = new Set(['begin','break','case','catch','class','continue','defined','desktop','do','done','dynamicparam','else','elif','end','exit','filter','finally','for','foreach','fi','from','function','if','in','param','process','return','select','switch','then','throw','time','trap','try','while','workflow']);
export function validateCommandName(value, availableCommands) {
  if (value === 'all' || value === undefined || value === '') return { valid: true };
  if (typeof value !== 'string' || !/^[A-Za-z0-9_]+$/.test(value)) return { valid: false, reason: 'invalid_characters' };
  if (RESERVED.has(value.toLowerCase())) return { valid: false, reason: 'reserved_word' };
  if (availableCommands && availableCommands.length && !availableCommands.includes(value)) {
    return { valid: false, reason: 'unknown_command' };
  }
  return { valid: true };
}

/** Past runs: list manifests (newest first) and load one run.
 *  R4-c: both guarded — a mid-session 401 redirects to /login. */
export function listRuns(limit = 50) {
  return guardedFetch(`${BASE}/results${qs({ limit })}`).then(r => {
    if (!r.ok) throw new Error(`list runs failed: HTTP ${r.status}`);
    return r.json();
  });
}

export function getRun(id) {
  return guardedFetch(`${BASE}/results/${encodeURIComponent(id)}`).then(r => {
    if (!r.ok) throw new Error(`run ${id} not found: HTTP ${r.status}`);
    return r.json(); // { success, manifest, results: [envelopes] }
  });
}

// ── R4-c: run sharing (auth-gated) + public share view ───────────────────

/** GET /results/:id/share → { success, token|null, revoked } (null token =
 *  never shared or revoked). Guarded: 401 → /login redirect. */
export function getShare(id) {
  return guardedFetch(`${BASE}/results/${encodeURIComponent(id)}/share?format=json`)
    .then(r => r.json().catch(() => null));
}

/** POST /results/:id/share → { success, token, sharePath } (idempotent mint;
 *  re-mints a fresh token after a revocation). Guarded. */
export function createShare(id) {
  return guardedFetch(`${BASE}/results/${encodeURIComponent(id)}/share?format=json`, { method: 'POST' })
    .then(r => r.json().catch(() => null));
}

/** DELETE /results/:id/share → { success } (revokes every live token of the
 *  run — old links die). Guarded. */
export function revokeShare(id) {
  return guardedFetch(`${BASE}/results/${encodeURIComponent(id)}/share?format=json`, { method: 'DELETE' })
    .then(r => r.json().catch(() => null));
}

/**
 * GET /public/results/:token — the token IS the access: NO cookie, NO guard
 * (an anonymous viewer on a share URL must never be redirected to /login).
 * 200 → { success, manifest, results, commandCharts } — commandCharts is
 * resolved server-side so the public view renders tables/charts/calendar
 * identically to the authenticated view.
 * 404 → throws with the backend message ('Run not found or share link
 * revoked').
 */
export function getPublicRun(token) {
  return fetch(`${BASE}/public/results/${encodeURIComponent(token)}?format=json`)
    .then(async r => {
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || j.success === false) {
        throw new Error((j && j.message) || `public run not available: HTTP ${r.status}`);
      }
      return j; // { success, manifest, results, commandCharts }
    });
}