/**
 * lib/share.js — Revocable public share links for recorded runs.
 * (Round 4, contract R4-c.)
 *
 * Token store: `results/share-tokens.json` (under the same RESULTS_DIR as run
 * storage — the directory is auto-created). Shape:
 *   { "<32-hex-token>": { runId, createdAt, revoked } }
 *
 * Tokens are 16 random bytes (128 bits of entropy) — the manifest run-id
 * suffix is only 4 chars and far too weak to expose in a public URL. The
 * token travels in the URL HASH (`/runs#/<token>`), so it never reaches
 * server access logs.
 *
 * Semantics:
 *   create(runId)  idempotent per run — an existing LIVE token is returned
 *                  unchanged; once a token is revoked, the next create mints
 *                  a fresh one (revoked entries stay in the store so old
 *                  links remain explicitly dead).
 *   get(token)     → runId, or null (unknown / revoked / bad shape)
 *   revoke(token)  → true when a live token was revoked
 *   revokeForRun(runId)  revokes every live token of the run
 *   lookup(runId)  → { token, revoked } for the run's newest entry
 *   sweep()        drops entries whose run directory no longer exists
 *                  (nice-to-have hygiene; called opportunistically on create)
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { RESULTS_DIR, RUN_ID_RE } = require('./results');

const SHARE_FILE = path.join(RESULTS_DIR, 'share-tokens.json');
const TOKEN_RE = /^[a-f0-9]{32}$/;

function loadStore() {
  let raw;
  try {
    raw = fs.readFileSync(SHARE_FILE, 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') return {};
    console.warn(`share: could not read ${SHARE_FILE} (${e.message}) — starting fresh`);
    return {};
  }
  try {
    const data = JSON.parse(raw);
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
    console.warn(`share: ${SHARE_FILE} is not a plain object — starting fresh`);
    return {};
  } catch (e) {
    console.warn(`share: ${SHARE_FILE} is corrupt (${e.message}) — starting fresh`);
    return {};
  }
}

function saveStore(store) {
  try {
    fs.mkdirSync(RESULTS_DIR, { recursive: true });
    const tmp = SHARE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, SHARE_FILE); // atomic on POSIX + Windows
  } catch (e) {
    console.warn(`share: could not persist ${SHARE_FILE}: ${e.message}`);
  }
}

/** Drop entries whose run directory has been pruned. @returns true when changed. */
function sweep(store) {
  let changed = false;
  for (const [token, entry] of Object.entries(store)) {
    const valid = entry && typeof entry.runId === 'string' && RUN_ID_RE.test(entry.runId);
    if (!valid || !fs.existsSync(path.join(RESULTS_DIR, entry.runId))) {
      delete store[token];
      changed = true;
    }
  }
  return changed;
}

function newToken() {
  return crypto.randomBytes(16).toString('hex');
}

/**
 * R7-a: validate/normalize a share default-chart pick —
 * { command, field } (the plot the public viewer lands on) or null (the
 * GENERAL PIE / summary donut — always the fallback default). Strings must
 * be non-empty, ≤200 chars, control-char-free; EXISTENCE against the run's
 * recorded rows is validated by the caller (server.js) — arbitrary strings
 * can therefore never persist unless they name real commands/fields.
 * @param {?} dc undefined (keep existing) | null (general pie) | object
 * @returns {{command: string, field: string}|null|undefined}
 * @throws when a provided value has the wrong shape
 */
function normalizeDefaultChart(dc) {
  if (dc === undefined) return undefined;
  if (dc === null) return null;
  if (typeof dc !== 'object' || Array.isArray(dc)) {
    throw new Error('share: defaultChart must be {command, field} or null');
  }
  const okStr = v => typeof v === 'string' && v.length > 0 && v.length <= 200 && !/[\u0000-\u001f]/.test(v);
  if (!okStr(dc.command) || !okStr(dc.field)) {
    throw new Error('share: defaultChart.command and defaultChart.field must be non-empty strings (≤200 chars, no control characters)');
  }
  return { command: dc.command, field: dc.field };
}

/**
 * Mint (or reuse) a share token for a run.
 * @param {string} runId
 * @param {{command: string, field: string}|null|undefined} [defaultChart]
 *   undefined → keep any existing pick (idempotent re-mint by an older UI);
 *   null → explicit general pie; object → the viewer's default plot. When a
 *   LIVE token exists the pick is updated IN PLACE (same token — the link
 *   never changes underneath a recipient).
 * @throws on invalid run ids (RUN_ID_RE) or malformed defaultChart
 */
function create(runId, defaultChart) {
  if (typeof runId !== 'string' || !RUN_ID_RE.test(runId)) {
    throw new Error(`share: invalid run id '${runId}'`);
  }
  const dc = normalizeDefaultChart(defaultChart);
  const store = loadStore();
  if (sweep(store)) saveStore(store);
  for (const [token, entry] of Object.entries(store)) {
    if (entry && entry.runId === runId && !entry.revoked) {
      if (dc !== undefined) { entry.defaultChart = dc ?? null; saveStore(store); }
      return token; // idempotent
    }
  }
  const token = newToken();
  store[token] = { runId, createdAt: new Date().toISOString(), revoked: false, defaultChart: dc ?? null };
  saveStore(store);
  return token;
}

/**
 * The token's stored record (live tokens only).
 * @returns {{runId: string, defaultChart: object|null}|null}
 */
function getEntry(token) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
  const entry = loadStore()[token];
  if (!entry || entry.revoked || typeof entry.runId !== 'string' || !RUN_ID_RE.test(entry.runId)) return null;
  return { runId: entry.runId, defaultChart: entry.defaultChart ?? null };
}

/** @returns {string|null} runId when the token is live, else null. */
function get(token) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
  const entry = loadStore()[token];
  if (!entry || entry.revoked || typeof entry.runId !== 'string' || !RUN_ID_RE.test(entry.runId)) {
    return null;
  }
  return entry.runId;
}

/** @returns {boolean} true when a live token was revoked. */
function revoke(token) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return false;
  const store = loadStore();
  const entry = store[token];
  if (!entry || entry.revoked) return false;
  entry.revoked = true;
  saveStore(store);
  return true;
}

/** Revoke every live token minted for a run. @returns count revoked. */
function revokeForRun(runId) {
  if (typeof runId !== 'string' || !RUN_ID_RE.test(runId)) return 0;
  const store = loadStore();
  let n = 0;
  for (const entry of Object.values(store)) {
    if (entry && entry.runId === runId && !entry.revoked) {
      entry.revoked = true;
      n++;
    }
  }
  if (n > 0) saveStore(store);
  return n;
}

/**
 * The run's newest share entry (any state).
 * @returns {{token: string|null, revoked: boolean}}
 *   token is the live token when one exists, else the newest revoked one
 *   (UI can offer "re-share" / show the revoked state); revoked mirrors it.
 */
function lookup(runId) {
  if (typeof runId !== 'string' || !RUN_ID_RE.test(runId)) return { token: null, revoked: false };
  let best = null;
  for (const [token, entry] of Object.entries(loadStore())) {
    if (!entry || entry.runId !== runId) continue;
    if (!best || String(entry.createdAt) >= String(best.createdAt)) best = { token, ...entry }; // later insertion wins on timestamp ties
  }
  if (!best) return { token: null, revoked: false, defaultChart: null };
  return { token: best.token, revoked: !!best.revoked, defaultChart: best.defaultChart ?? null };
}

module.exports = {
  SHARE_FILE,
  TOKEN_RE,
  normalizeDefaultChart,
  create,
  get,
  getEntry,
  revoke,
  revokeForRun,
  lookup,
  sweep
};
