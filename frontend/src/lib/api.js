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

/** Service discovery: { totalSites, siteIdentifiers[{id,name,timezone,lat?,lon?,servers[]}],
 *  availableServers, availableCommands, commandCharts, serverCommands } */
export function discover() {
  return fetch(`${BASE}/`).then(r => {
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

/** Past runs: list manifests (newest first) and load one run. */
export function listRuns(limit = 50) {
  return fetch(`${BASE}/results${qs({ limit })}`).then(r => {
    if (!r.ok) throw new Error(`list runs failed: HTTP ${r.status}`);
    return r.json();
  });
}

export function getRun(id) {
  return fetch(`${BASE}/results/${encodeURIComponent(id)}`).then(r => {
    if (!r.ok) throw new Error(`run ${id} not found: HTTP ${r.status}`);
    return r.json(); // { success, manifest, results: [envelopes] }
  });
}