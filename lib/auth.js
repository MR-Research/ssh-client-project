/**
 * lib/auth.js — Cookie-session authentication for the dashboard API.
 * (Round 4, contract R4-c — backend half.)
 *
 * Users live in `users.json` (gitignored; documented shape in
 * users.json.example) or at the `USERS_FILE` override:
 *   { users: [ { username, displayName, role,
 *               password: { algo: 'scrypt', params: {N, r, p},
 *                           salt: <hex>, hash: <hex, 64-byte keylen> } } ] }
 *
 * The loader HARD-REJECTS plaintext passwords and malformed entries — it
 * throws at load time rather than silently serving a broken user store:
 *   - `password` is a string  → "plaintext password detected; run npm run add-user <u>"
 *   - malformed entry         → throws naming the offending username
 *
 * Sessions are stateless: cookie `ssh_ops_session`
 *   HttpOnly; SameSite=Lax; Path=/  (+ Secure when AUTH_COOKIE_SECURE=1)
 * value = base64url(JSON {u, r, iat, exp}) + '.' + base64url(HMAC-SHA256)
 * Verify is timing-safe; an unknown username still runs a dummy scrypt
 * check first so user enumeration is not possible by timing.
 *
 * Env (read at module load — re-require with jest.resetModules after
 * changing them):
 *   USERS_FILE              users file path (default: <repoRoot>/users.json)
 *   AUTH_SECRET             HMAC secret; required once the users file exists
 *                           (fail-fast, min 32 chars). Generate with:
 *                           node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
 *   AUTH_SESSION_TTL_HOURS  session lifetime (default 12)
 *   AUTH_COOKIE_SECURE      '1' → add the Secure cookie attribute
 *
 * Auth states (authState().state):
 *   'disabled'        users file absent AND no AUTH_SECRET → legacy OPEN mode
 *                     (one startup warning). This is what fresh checkouts and
 *                     the jest baseline see, so pre-auth tests keep passing.
 *   'not_configured'  auth explicitly engaged (AUTH_SECRET set) but the users
 *                     file is missing → fail-closed: protected routes 503
 *                     `auth_not_configured` (server still boots).
 *   'misconfigured'   users file exists but AUTH_SECRET is missing/short, or
 *                     the file fails validation (plaintext / malformed) →
 *                     fail-fast: checkBootConfig() throws at boot; the guard
 *                     answers 503 `auth_misconfigured` at request time.
 *   'ok'              fully configured; protected routes need a valid cookie.
 *
 * Rotation: tokens are HMAC-signed with AUTH_SECRET — rotating the secret
 * immediately invalidates every issued session.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const USERS_FILE = process.env.USERS_FILE
  ? path.resolve(process.env.USERS_FILE)
  : path.join(__dirname, '..', 'users.json');
const SECRET = process.env.AUTH_SECRET || '';
const TTL_HOURS = Math.max(1, parseInt(process.env.AUTH_SESSION_TTL_HOURS, 10) || 12);
const COOKIE_SECURE = process.env.AUTH_COOKIE_SECURE === '1';
const COOKIE_NAME = 'ssh_ops_session';

const SCRYPT_KEYLEN = 64;
const SCRYPT_DEFAULTS = { N: 16384, r: 8, p: 1 };
// Fixed dummy credentials used to burn one scrypt round when the username is
// unknown — equalises response timing between "unknown user" and "wrong
// password" (anti-enumeration).
const DUMMY_SALT = '00'.repeat(16);
const DUMMY_HASH = '00'.repeat(SCRYPT_KEYLEN);

function secretValid() {
  return typeof SECRET === 'string' && SECRET.length >= 32;
}

/**
 * Derive a scrypt password record (the only password representation this
 * module accepts). Used by scripts/add-user.js.
 */
function hashPassword(password, params = SCRYPT_DEFAULTS) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN, {
    N: params.N || SCRYPT_DEFAULTS.N,
    r: params.r || SCRYPT_DEFAULTS.r,
    p: params.p || SCRYPT_DEFAULTS.p
  });
  return {
    algo: 'scrypt',
    params: { N: params.N || SCRYPT_DEFAULTS.N, r: params.r || SCRYPT_DEFAULTS.r, p: params.p || SCRYPT_DEFAULTS.p },
    salt: salt.toString('hex'),
    hash: hash.toString('hex')
  };
}

function validateUserEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error(`users file ${path.basename(USERS_FILE)}: malformed user entry (expected {username, displayName, role, password:{algo:'scrypt',params,salt,hash}})`);
  }
  const name = typeof entry.username === 'string' && entry.username.trim() ? entry.username.trim() : '<missing username>';
  if (typeof entry.username !== 'string' || !entry.username.trim()) {
    throw new Error(`users file ${path.basename(USERS_FILE)}: malformed entry — missing username`);
  }
  if (entry.password === undefined) {
    throw new Error(`users file ${path.basename(USERS_FILE)}: malformed entry for user '${name}' — missing password block (re-run: npm run add-user ${name})`);
  }
  if (typeof entry.password === 'string') {
    throw new Error(`users file ${path.basename(USERS_FILE)}: plaintext password detected for user '${name}'; run npm run add-user ${name}`);
  }
  const pw = entry.password;
  const hexRe = /^[0-9a-fA-F]+$/;
  if (!pw || typeof pw !== 'object' ||
      pw.algo !== 'scrypt' ||
      typeof pw.salt !== 'string' || !hexRe.test(pw.salt) || pw.salt.length < 16 ||
      typeof pw.hash !== 'string' || !hexRe.test(pw.hash) || pw.hash.length !== SCRYPT_KEYLEN * 2 ||
      !pw.params || typeof pw.params !== 'object' ||
      !Number.isInteger(pw.params.N) || !Number.isInteger(pw.params.r) || !Number.isInteger(pw.params.p)) {
    throw new Error(`users file ${path.basename(USERS_FILE)}: malformed entry for user '${name}' — password must be {algo:'scrypt', params:{N,r,p}, salt:<hex>, hash:<64-byte hex>}; run npm run add-user ${name}`);
  }
}

function usersFileExists() {
  try { return fs.statSync(USERS_FILE).isFile(); } catch (e) { return false; }
}

/**
 * Load + validate the users file, cached with mtime revalidation (an edited
 * users.json is picked up on the next request without a restart).
 * @throws plaintext-password / malformed-entry / unreadable-file errors
 */
let _cache = null;
let _cacheMtimeMs = null;

function loadUsers() {
  const stat = fs.statSync(USERS_FILE); // throws ENOENT when absent
  if (_cache && stat.mtimeMs === _cacheMtimeMs) return _cache;
  let data;
  try {
    data = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
  } catch (e) {
    throw new Error(`users file ${path.basename(USERS_FILE)} is not valid JSON: ${e.message}`);
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.users)) {
    throw new Error(`users file ${path.basename(USERS_FILE)} must have the shape {users:[...]}`);
  }
  data.users.forEach(validateUserEntry);
  _cache = data.users;
  _cacheMtimeMs = stat.mtimeMs;
  return _cache;
}

function scryptCheck(password, saltHex, params, expectedHex) {
  const p = params && Number.isInteger(params.N)
    ? { N: params.N, r: params.r || SCRYPT_DEFAULTS.r, p: params.p || SCRYPT_DEFAULTS.p }
    : SCRYPT_DEFAULTS;
  let derived;
  try {
    derived = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), SCRYPT_KEYLEN, p);
  } catch (e) {
    return false;
  }
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

/**
 * Check one credential pair. Unknown usernames run a dummy scrypt round
 * first (constant-ish response time — anti-enumeration).
 * @returns {boolean}
 */
function verifyCredentials(username, password) {
  let users;
  try { users = loadUsers(); } catch (e) {
    dummyScrypt();
    return false;
  }
  const user = users.find(u => u.username === username);
  if (!user) {
    dummyScrypt();
    return false;
  }
  return scryptCheck(password, user.password.salt, user.password.params, user.password.hash);
}

function dummyScrypt() {
  scryptCheck('dummy-anti-enumeration', DUMMY_SALT, SCRYPT_DEFAULTS, DUMMY_HASH);
}

/**
 * Issue a stateless session token for a user entry.
 * payload = { u: username, r: role, iat: <unix s>, exp: <unix s> }
 * (iat/exp are filled from the session TTL when omitted.)
 * @returns {string} base64url(payload) + '.' + base64url(HMAC-SHA256)
 */
function issueToken({ u, r, iat, exp } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    u: typeof u === 'string' ? u : undefined,
    r: typeof r === 'string' && r ? r : 'user',
    iat: Number.isInteger(iat) ? iat : now,
    exp: Number.isInteger(exp) ? exp : now + TTL_HOURS * 3600
  };
  const part = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return part + '.' + signPart(part);
}

function signPart(payloadPart) {
  return crypto.createHmac('sha256', SECRET).update(payloadPart).digest('base64url');
}

/**
 * Verify a session token. Timing-safe signature check, expiry check, and a
 * strict field whitelist: the returned payload contains ONLY
 * { u, r, iat, exp } — anything else embedded in the token is dropped.
 * @returns {object|null} whitelisted payload, or null
 */
function verifyToken(token) {
  if (typeof token !== 'string' || token.length === 0 || token.length > 4096) return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0 || dot === token.length - 1) return null;
  const payloadPart = token.slice(0, dot);
  const sigPart = token.slice(dot + 1);
  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch (e) { return null; }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const expected = Buffer.from(signPart(payloadPart));
  const given = Buffer.from(sigPart);
  if (given.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(given, expected)) return null;
  if (typeof payload.u !== 'string' || payload.u === '') return null;
  if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) return null;
  return {
    u: payload.u,
    r: typeof payload.r === 'string' && payload.r ? payload.r : 'user',
    iat: Number.isInteger(payload.iat) ? payload.iat : null,
    exp: Number.isInteger(payload.exp) ? payload.exp : null
  };
}

/** Set-Cookie value installing a session (HttpOnly; SameSite=Lax; Path=/). */
function cookieValue(token, maxAgeSeconds) {
  const maxAge = Math.max(1, Math.floor(Number(maxAgeSeconds) || 0));
  let v = `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
  if (COOKIE_SECURE) v += '; Secure';
  return v;
}

/** Set-Cookie value expiring a session immediately. */
function clearCookie() {
  let v = `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  if (COOKIE_SECURE) v += '; Secure';
  return v;
}

function cookieFromRequest(req) {
  const raw = req && req.headers && req.headers.cookie;
  if (typeof raw !== 'string' || raw === '') return null;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === COOKIE_NAME) return part.slice(eq + 1).trim();
  }
  return null;
}

/**
 * Current auth state (evaluated per call — users file mtime-revalidated):
 *   { state: 'disabled' | 'not_configured' | 'misconfigured' | 'ok',
 *     error?: string, users?: object[] }
 */
function authState() {
  if (!usersFileExists()) {
    // AUTH_SECRET present but users file missing: auth was explicitly
    // engaged → fail closed. Neither present → legacy open mode.
    return SECRET && SECRET.length > 0
      ? { state: 'not_configured' }
      : { state: 'disabled' };
  }
  if (!secretValid()) {
    return {
      state: 'misconfigured',
      error: `${path.basename(USERS_FILE)} exists but AUTH_SECRET is missing or shorter than 32 chars — set it in .env: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
    };
  }
  try {
    return { state: 'ok', users: loadUsers() };
  } catch (e) {
    return { state: 'misconfigured', error: e.message };
  }
}

/** True when auth is fully active (users file present, valid, secret set). */
function authConfigured() {
  return authState().state === 'ok';
}

/**
 * Fail-fast boot gate (called from server startup). Throws when the users
 * file exists but AUTH_SECRET is missing/short, or when the file fails
 * validation — a misconfigured auth deployment must never serve traffic.
 * Logs the fail-closed / open-mode states instead of throwing.
 */
function checkBootConfig() {
  const st = authState();
  if (st.state === 'misconfigured') {
    throw new Error(`auth: refusing to start — ${st.error}`);
  }
  if (st.state === 'not_configured') {
    console.error(`auth: AUTH_SECRET is set but ${path.basename(USERS_FILE)} not found — protected routes will return 503 until you run: npm run add-user <username>`);
  } else if (st.state === 'disabled') {
    console.warn(`auth: no users file at ${USERS_FILE} and no AUTH_SECRET — running in OPEN mode (no authentication). Enable with: npm run add-user <username>`);
  } else {
    console.log(`auth: ${st.users.length} user(s) loaded from ${USERS_FILE} (session TTL ${TTL_HOURS}h, cookie ${COOKIE_NAME})`);
  }
  return st;
}

/**
 * Express middleware factory (the only express-aware surface in this module).
 *   (a) /public/*                 → next()  (token-based, cookieless by design)
 *   (b) exempt paths              → next()  (/auth/login, /auth/status)
 *   (c) valid cookie              → req.user = {username, displayName, role}; next()
 *   (d) auth not configured       → 503 {success:false, code:'auth_not_configured'}
 *   (e) otherwise                 → 401 {success:false, code:'unauthorized'}
 * Tolerant paths (default: /auth/logout) always reach their handler so a
 * stale/invalid cookie can still be cleared; req.user is null there.
 * 'disabled' (open legacy mode) passes everything through.
 */
function requireAuth(opts = {}) {
  const exemptPaths = new Set(opts.exemptPaths || ['/auth/login', '/auth/status']);
  const tolerantPaths = new Set(opts.tolerantPaths || ['/auth/logout']);
  let warnedOpen = false;
  return function authGuard(req, res, next) {
    // (a) public surface — token-based access, never cookie-gated
    if (req.path.startsWith('/public/')) return next();
    const st = authState();
    // (c) verify the session cookie whenever auth is fully configured — this
    // also runs for exempt paths (login/status) so handlers may inspect
    // req.user; exempt/tolerant paths simply never 401/503 in the guard.
    if (st.state === 'ok') {
      const payload = verifyToken(cookieFromRequest(req));
      if (payload) {
        const entry = st.users.find(u => u.username === payload.u);
        req.user = {
          username: payload.u,
          displayName: entry && entry.displayName !== undefined ? entry.displayName : null,
          role: payload.r
        };
      }
    }
    // (b) login + status always reach their handlers
    if (exemptPaths.has(req.path)) return next();
    if (st.state === 'disabled') {
      if (!warnedOpen) {
        warnedOpen = true;
        console.warn(`auth: ${path.basename(USERS_FILE)} not found and AUTH_SECRET not set — all routes are OPEN (legacy mode). Run: npm run add-user <username>`);
      }
      return next();
    }
    if (st.state === 'not_configured') {
      // (d) fail-closed
      return res.status(503).json({
        success: false,
        code: 'auth_not_configured',
        message: `${path.basename(USERS_FILE)} not found — run: npm run add-user <username>`
      });
    }
    if (st.state === 'misconfigured') {
      return res.status(503).json({
        success: false,
        code: 'auth_misconfigured',
        message: `Authentication is misconfigured — ${st.error}`
      });
    }
    if (req.user) return next();
    if (tolerantPaths.has(req.path)) {
      req.user = null; // logout is tolerant: handler clears the cookie anyway
      return next();
    }
    // (e)
    return res.status(401).json({
      success: false,
      code: 'unauthorized',
      message: 'Authentication required'
    });
  };
}

module.exports = {
  USERS_FILE,
  COOKIE_NAME,
  COOKIE_SECURE,
  TTL_HOURS,
  SCRYPT_KEYLEN,
  SCRYPT_DEFAULTS,
  hashPassword,
  loadUsers,
  usersFileExists,
  verifyCredentials,
  issueToken,
  verifyToken,
  cookieValue,
  clearCookie,
  cookieFromRequest,
  authState,
  authConfigured,
  checkBootConfig,
  requireAuth
};
