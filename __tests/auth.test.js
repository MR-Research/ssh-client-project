/**
 * __tests/auth.test.js — R4-c auth + public sharing (backend).
 *
 * Safety: the server is always required with an ephemeral listener on
 * 127.0.0.1:0; MOCK_MODE=1 means zero real SSH connections; every topology
 * fixture written by this suite uses 127.0.0.1 hosts only (the sanctioned
 * servers.test.json — 10.0.0.x — is the one exception, and only as a
 * read-only SERVERS_FILE pointer, never connected to). All users/share
 * fixtures live under os.tmpdir(); the repo's users.json is NEVER written.
 * The full process.env is snapshot/restored around every describe so the
 * --runInBand siblings (which predate auth and expect open-legacy mode)
 * are unaffected.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

jest.setTimeout(30000);

const PROJECT_ROOT = path.join(__dirname, '..');

// Fixed 32-char secret for every HTTP describe — module load-time env.
const SECRET = 'f4e9c1a7b3d8e5f206491ab7c3d8e5f2';

function makeTmpDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `auth-test-${name}-`));
}

function makeUser(username, password, { displayName, role } = {}) {
  // Re-resolve lib/auth fresh so hashPassword uses THIS describe's env.
  const authLib = require('../lib/auth');
  return {
    username,
    displayName: displayName !== undefined ? displayName : `${username} Display`,
    role: role || 'user',
    password: authLib.hashPassword(password)
  };
}

/**
 * Full env snapshot/restore (results.test.js pattern) — the auth module and
 * server.js cache env at require time, so each describe sets env, then
 * jest.resetModules() + re-requires.
 */
function snapshotEnv() { return { ...process.env }; }
function restoreEnv(saved) {
  for (const k of Object.keys(process.env)) delete process.env[k];
  Object.assign(process.env, saved);
}

function startApp(env, { writeServersFixture } = {}) {
  const saved = snapshotEnv();
  let serversTmp = null;
  for (const k of Object.keys(process.env)) delete process.env[k];
  Object.assign(process.env, env);
  if (writeServersFixture) {
    // M3 hygiene: NEVER overwrite the repo's servers.json (gitignored, and a
    // crash mid-run would leave it replaced). Write an ephemeral fixture and
    // point SERVERS_FILE at it — the supported override (server.js:66-68).
    serversTmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'r4-auth-')), 'servers.json');
    fs.writeFileSync(serversTmp, JSON.stringify(writeServersFixture, null, 2), 'utf8');
    process.env.SERVERS_FILE = serversTmp;
  }
  jest.resetModules();
  const serverMod = require('../server.js');
  const httpServer = http.createServer(serverMod.app);
  return new Promise(resolve => {
    httpServer.listen(0, '127.0.0.1', () => {
      resolve({
        serverMod, httpServer,
        baseUrl: `http://127.0.0.1:${httpServer.address().port}`,
        teardown: async () => {
          await new Promise(r => httpServer.close(r));
          if (serversTmp) fs.rmSync(path.dirname(serversTmp), { recursive: true, force: true });
          restoreEnv(saved);
        }
      });
    });
  });
}

// Loopback-only topology (mock mode → no connection is ever attempted).
const LOOPBACK_TOPOLOGY = {
  allowed_commands: ['get_server_stats'],
  sites: [
    {
      site: { name: 'Auth Lab', id: 'AUTH-LAB', timezone: 'UTC' },
      allowed_commands: ['get_server_stats'],
      servers: [
        { name: 'AUTH-L1', host: '127.0.0.1', port: 22, user: 'mock', password: 'mock', platform: 'linux', allowed_commands: ['get_server_stats'] },
        { name: 'AUTH-W1', host: '127.0.0.1', port: 22, user: 'mock', password: 'mock', platform: 'windows', allowed_commands: ['get_server_stats'] }
      ]
    }
  ]
};

function makeReq(baseUrl) {
  return function request(pathname, { method = 'GET', headers = {}, body } = {}) {
    const port = Number(new URL(baseUrl).port);
    return new Promise((resolve, reject) => {
      const r = http.request({ hostname: '127.0.0.1', port, path: pathname, method, headers }, res => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data, json: () => JSON.parse(data) }));
      });
      r.on('error', reject);
      if (body !== undefined) r.write(body);
      r.end();
    });
  };
}

// ── (a) fail-closed 503 when the users file is missing ────────────────────
describe('R4-c (a): fail-closed when users.json is missing (server still boots)', () => {
  let httpServer, request, teardown;
  const dir = makeTmpDir('unconfigured');

  beforeAll(async () => {
    const ctx = await startApp({
      PORT: '0',
      MOCK_MODE: '1',
      MOCK_LATENCY_MS: '0',
      // Explicitly engaged (AUTH_SECRET set) but the users file is absent.
      USERS_FILE: path.join(dir, 'users-missing.json'),
      AUTH_SECRET: SECRET,
      SERVERS_FILE: path.join(PROJECT_ROOT, 'servers.test.json'), // sanctioned topology, read-only, mock mode never connects
      RESULTS_DIR: path.join(dir, 'results')
    });
    httpServer = ctx.httpServer;
    request = makeReq(ctx.baseUrl);
    teardown = ctx.teardown;
  });

  afterAll(async () => {
    await teardown();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('a protected route (GET /) fails closed with 503 auth_not_configured', async () => {
    const res = await request('/?format=json');
    expect(res.status).toBe(503);
    expect(res.json()).toEqual({
      success: false,
      code: 'auth_not_configured',
      message: 'users-missing.json not found — run: npm run add-user <username>'
    });
  });

  test('GET /results?format=json also 503s (fail-closed)', async () => {
    const res = await request('/results?format=json');
    expect(res.status).toBe(503);
    expect(res.json().code).toBe('auth_not_configured');
  });

  test('GET /auth/status?format=json → 503 auth_not_configured (route exempt from the guard, but reports unconfigured)', async () => {
    const res = await request('/auth/status?format=json');
    expect(res.status).toBe(503);
    expect(res.json().code).toBe('auth_not_configured');
  });

  test('POST /auth/login → 503 auth_not_configured (no user store to check against)', async () => {
    const res = await request('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'right-pass' })
    });
    expect(res.status).toBe(503);
    expect(res.json().code).toBe('auth_not_configured');
  });

  test('/public/* is exempt from the guard (not 503 — the token IS the access)', async () => {
    const res = await request('/public/results/' + 'ab'.repeat(16));
    expect(res.status).not.toBe(503);
    expect(res.status).toBe(404); // unknown token
    expect(res.json().message).toBe('Run not found or share link revoked');
  });
});

// ── (b)-(f,h) login / guard / status / logout against a configured store ──
describe('R4-c (b)-(f,h): configured auth — login, guard, status, tamper/expiry, logout', () => {
  let httpServer, request, teardown, serverMod;
  const dir = makeTmpDir('configured');
  const usersFile = path.join(dir, 'users.json');
  const validCookie = { token: null };

  beforeAll(async () => {
    const ctx = await startApp({
      PORT: '0',
      MOCK_MODE: '1',
      MOCK_LATENCY_MS: '0',
      USERS_FILE: usersFile,
      AUTH_SECRET: SECRET,
      AUTH_SESSION_TTL_HOURS: '12',
      SERVERS_FILE: path.join(PROJECT_ROOT, 'servers.test.json'),
      RESULTS_DIR: path.join(dir, 'results')
    });
    httpServer = ctx.httpServer;
    request = makeReq(ctx.baseUrl);
    teardown = ctx.teardown;
    serverMod = ctx.serverMod;
  });

  afterAll(async () => {
    await teardown();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('(b) wrong password → 401 invalid_credentials; unknown user → IDENTICAL body', async () => {
    // Create the store through the same upsert path add-user uses (unit i
    // covers the round-trip; here we just need live credentials).
    const adder = require('../scripts/add-user');
    adder.upsertUser(usersFile, { username: 'alice', displayName: 'Alice Operator', role: 'admin', password: 'correct-horse-bat' });
    // Mtime revalidation picks up the new store on the next request.

    const wrong = await request('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'definitely-wrong' })
    });
    expect(wrong.status).toBe(401);
    const unknown = await request('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'no-such-user', password: 'whatever123' })
    });
    expect(unknown.status).toBe(401);
    expect(unknown.json()).toEqual(wrong.json()); // identical anti-enumeration body
    expect(wrong.json()).toEqual({ success: false, code: 'invalid_credentials', message: 'Invalid username or password' });
  });

  test('(c) login success → 200 user object + Set-Cookie ssh_ops_session (HttpOnly, SameSite=Lax)', async () => {
    const res = await request('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'correct-horse-bat' })
    });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ success: true, user: { username: 'alice', displayName: 'Alice Operator', role: 'admin' } });
    const setCookie = res.headers['set-cookie'];
    const cookie = Array.isArray(setCookie) ? setCookie.find(c => c.startsWith('ssh_ops_session=')) : setCookie;
    expect(cookie).toBeDefined();
    // Exact emitted shape (AUTH_COOKIE_SECURE unset → no Secure attr):
    //   ssh_ops_session=<b64url>.<b64url>; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200
    expect(cookie).toMatch(/^ssh_ops_session=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=43200$/);
    validCookie.token = cookie.split(';')[0].split('=').slice(1).join('=');
    expect(validCookie.token.split('.')).toHaveLength(2);
  });

  test('(d) protected route: 401 without cookie, 200 with the replayed cookie', async () => {
    const anon = await request('/results?format=json');
    expect(anon.status).toBe(401);
    expect(anon.json()).toEqual({ success: false, code: 'unauthorized', message: 'Authentication required' });

    const authed = await request('/results?format=json', { headers: { Cookie: `ssh_ops_session=${validCookie.token}` } });
    expect(authed.status).toBe(200);
    expect(authed.json().success).toBe(true);
    expect(Array.isArray(authed.json().runs)).toBe(true);
  });

  test('(d2) GET / discovery also gated: 401 anon, 200 with cookie', async () => {
    const anon = await request('/');
    expect(anon.status).toBe(401);
    const authed = await request('/', { headers: { Cookie: `ssh_ops_session=${validCookie.token}` } });
    expect(authed.status).toBe(200);
    expect(authed.json().success).toBe(true);
  });

  test('(e) /auth/status: 200 authenticated=false without cookie; true + user with cookie', async () => {
    const anon = await request('/auth/status?format=json');
    expect(anon.status).toBe(200);
    expect(anon.json()).toEqual({ success: true, authenticated: false, user: null });

    const authed = await request('/auth/status?format=json', { headers: { Cookie: `ssh_ops_session=${validCookie.token}` } });
    expect(authed.status).toBe(200);
    expect(authed.json()).toEqual({ success: true, authenticated: true, user: { username: 'alice', displayName: 'Alice Operator', role: 'admin' } });
  });

  test('(f) tampered signature → 401; expired token (same secret) → 401', async () => {
    const [payloadPart, sig] = validCookie.token.split('.');
    const flipped = sig.slice(0, -2) + (sig.endsWith('A') ? 'BB' : 'A' + sig.slice(-1));
    const tampered = await request('/results?format=json', { headers: { Cookie: `ssh_ops_session=${payloadPart}.${flipped}` } });
    expect(tampered.status).toBe(401);
    expect(tampered.json().code).toBe('unauthorized');

    // Craft an expired token signed with the SAME secret (verify must reject on exp).
    const expiredPayload = Buffer.from(JSON.stringify({ u: 'alice', r: 'admin', iat: 1000, exp: 2000 })).toString('base64url');
    const expiredSig = crypto.createHmac('sha256', SECRET).update(expiredPayload).digest('base64url');
    const expired = await request('/results?format=json', { headers: { Cookie: `ssh_ops_session=${expiredPayload}.${expiredSig}` } });
    expect(expired.status).toBe(401);
    expect(expired.json().code).toBe('unauthorized');

    // Garbage cookie → 401 as well.
    const garbage = await request('/results?format=json', { headers: { Cookie: 'ssh_ops_session=garbage' } });
    expect(garbage.status).toBe(401);
  });

  test('(h) logout clears the cookie unconditionally (200 even with an invalid cookie) and guarded routes then 401', async () => {
    // Tolerant path: even a bogus cookie gets a clean 200 + clearing cookie.
    const bogus = await request('/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: 'ssh_ops_session=not-a-real-token' },
      body: '{}'
    });
    expect(bogus.status).toBe(200);
    expect(bogus.json()).toEqual({ success: true });
    const clear = Array.isArray(bogus.headers['set-cookie']) ? bogus.headers['set-cookie'][0] : bogus.headers['set-cookie'];
    expect(clear).toMatch(/^ssh_ops_session=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT$/);

    // Real cookie → cleared the same way; replaying it afterwards 401s the
    // moment the client honors the empty cookie (simulated: no Cookie header).
    const real = await request('/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `ssh_ops_session=${validCookie.token}` },
      body: '{}'
    });
    expect(real.status).toBe(200);
    expect(real.json()).toEqual({ success: true });
    const after = await request('/results?format=json'); // cookie cleared client-side
    expect(after.status).toBe(401);
  });
});

// ── (g) share lifecycle ───────────────────────────────────────────────────
describe('R4-c (g): share lifecycle (idempotent mint, public view, revoke)', () => {
  let httpServer, request, teardown;
  const dir = makeTmpDir('share');
  const usersFile = path.join(dir, 'users.json');
  const resultsDir = path.join(dir, 'results');
  let cookie;
  let runId;

  beforeAll(async () => {
    const adder = require('../scripts/add-user');
    adder.upsertUser(usersFile, { username: 'bob', displayName: 'Bob Sharer', role: 'user', password: 'share-secret-9' });
    const ctx = await startApp({
      PORT: '0',
      MOCK_MODE: '1', // mock mode → zero real SSH connections
      MOCK_LATENCY_MS: '0',
      USERS_FILE: usersFile,
      AUTH_SECRET: SECRET,
      // no SERVERS_FILE override: the server reads the (backed up, restored)
      // repo servers.json, which startApp replaced with the loopback fixture
      RESULTS_DIR: resultsDir
    }, { writeServersFixture: LOOPBACK_TOPOLOGY });
    httpServer = ctx.httpServer;
    request = makeReq(ctx.baseUrl);
    teardown = ctx.teardown;

    // Log in, then execute one fully-mocked run (loopback topology, MOCK_MODE
    // → no real connection; results land in the tmp RESULTS_DIR).
    const login = await request('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob', password: 'share-secret-9' })
    });
    expect(login.status).toBe(200);
    cookie = `ssh_ops_session=${(Array.isArray(login.headers['set-cookie']) ? login.headers['set-cookie'][0] : login.headers['set-cookie']).split(';')[0].split('=').slice(1).join('=')}`;

    const run = await request('/run?format=json&commands=get_server_stats', { headers: { Cookie: cookie } });
    expect(run.status).toBe(200);
    await new Promise(r => setTimeout(r, 200)); // let the finish hook finalize
    const list = await request('/results?format=json', { headers: { Cookie: cookie } });
    expect(list.json().runs.length).toBe(1);
    runId = list.json().runs[0].id;
  });

  afterAll(async () => {
    await teardown();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('POST /results/:id/share mints a 32-hex token with sharePath; repeat returns the SAME token (idempotent)', async () => {
    const first = await request(`/results/${runId}/share?format=json`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: '{}' });
    expect(first.status).toBe(200);
    const { token, sharePath } = first.json();
    expect(first.json().success).toBe(true);
    expect(token).toMatch(/^[a-f0-9]{32}$/);
    expect(sharePath).toBe(`/runs#${token}`);

    const second = await request(`/results/${runId}/share?format=json`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: '{}' });
    expect(second.status).toBe(200);
    expect(second.json().token).toBe(token); // same live token

    // GET view: live token, not revoked.
    const view = await request(`/results/${runId}/share?format=json`, { headers: { Cookie: cookie } });
    expect(view.status).toBe(200);
    expect(view.json()).toEqual({ success: true, token, revoked: false, defaultChart: null }); // R7-a: defaultChart rides the view

    // Unknown run id → 404.
    const ghost = await request('/results/1970-01-01T00-00-00-000Z-aaaa/share?format=json', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: '{}' });
    expect(ghost.status).toBe(404);

    // Public view: NO cookie, full payload with server-resolved commandCharts.
    const pub = await request(`/public/results/${token}`);
    expect(pub.status).toBe(200);
    const pubJson = pub.json();
    expect(pubJson.success).toBe(true);
    expect(pubJson.manifest.id).toBe(runId);
    expect(Array.isArray(pubJson.results)).toBe(true);
    expect(pubJson.results.length).toBeGreaterThan(0);
    expect(pubJson.commandCharts).toHaveProperty('get_server_stats');
    // R4-a wire shape: per-field chart_type present, no command-level key.
    expect(pubJson.commandCharts.get_server_stats.chart_type).toBeUndefined();
    expect(typeof pubJson.commandCharts.get_server_stats.fieldsDetailed).toBe('object');

    // Unknown token → 404 with the frozen message.
    const unknown = await request('/public/results/' + 'ab'.repeat(16));
    expect(unknown.status).toBe(404);
    expect(unknown.json()).toEqual({ success: false, message: 'Run not found or share link revoked' });

    // Direct run access stays auth-gated (token access is public-route only).
    const directAnon = await request(`/results/${runId}?format=json`);
    expect(directAnon.status).toBe(401);
    const shareAnon = await request(`/results/${runId}/share?format=json`);
    expect(shareAnon.status).toBe(401);

    // DELETE revokes → 200 {success:true}; public view 404s; GET shows revoked.
    const del = await request(`/results/${runId}/share?format=json`, { method: 'DELETE', headers: { Cookie: cookie } });
    expect(del.status).toBe(200);
    expect(del.json()).toEqual({ success: true });

    const pubAfter = await request(`/public/results/${token}`);
    expect(pubAfter.status).toBe(404);
    expect(pubAfter.json().message).toBe('Run not found or share link revoked');

    const viewAfter = await request(`/results/${runId}/share?format=json`, { headers: { Cookie: cookie } });
    expect(viewAfter.json()).toEqual({ success: true, token, revoked: true, defaultChart: null }); // R7-a key

    // Re-share after revocation mints a FRESH token (old one stays dead).
    const remint = await request(`/results/${runId}/share?format=json`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: '{}' });
    expect(remint.status).toBe(200);
    expect(remint.json().token).toMatch(/^[a-f0-9]{32}$/);
    expect(remint.json().token).not.toBe(token);
    const pubNew = await request(`/public/results/${remint.json().token}`);
    expect(pubNew.status).toBe(200);
    const pubOldAgain = await request(`/public/results/${token}`);
    expect(pubOldAgain.status).toBe(404);
  }, 20000);
});

// ── misconfigured store: users file present, AUTH_SECRET missing ──────────
describe('R4-c: users file present but AUTH_SECRET missing → fail-fast / 503', () => {
  let httpServer, request, teardown, authLib;
  const dir = makeTmpDir('nosecret');
  const usersFile = path.join(dir, 'users.json');

  beforeAll(async () => {
    jest.resetModules();
    // Build the fixture via the add-user upsert (fresh module env: no secret).
    for (const k of ['USERS_FILE', 'AUTH_SECRET']) delete process.env[k];
    const adder = require('../scripts/add-user');
    adder.upsertUser(usersFile, { username: 'carol', password: 'nosecret-77' });

    const saved = snapshotEnv();
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, {
      PORT: '0',
      MOCK_MODE: '1',
      MOCK_LATENCY_MS: '0',
      USERS_FILE: usersFile, // present — but no AUTH_SECRET
      SERVERS_FILE: path.join(PROJECT_ROOT, 'servers.test.json'),
      RESULTS_DIR: path.join(dir, 'results')
    });
    jest.resetModules();
    authLib = require('../lib/auth');
    const serverMod = require('../server.js');
    httpServer = http.createServer(serverMod.app);
    await new Promise(r => httpServer.listen(0, '127.0.0.1', r));
    request = makeReq(`http://127.0.0.1:${httpServer.address().port}`);
    teardown = async () => {
      await new Promise(r => httpServer.close(r));
      restoreEnv(saved);
      fs.rmSync(dir, { recursive: true, force: true });
    };
  }, 20000);

  afterAll(async () => { await teardown(); });

  test('boot gate fails fast: checkBootConfig() throws naming AUTH_SECRET', () => {
    expect(() => authLib.checkBootConfig()).toThrow(/AUTH_SECRET/);
  });

  test('request-time guard answers 503 auth_misconfigured (not 401, not a crash)', async () => {
    const res = await request('/results?format=json');
    expect(res.status).toBe(503);
    expect(res.json().code).toBe('auth_misconfigured');
    expect(res.json().message).toMatch(/AUTH_SECRET/);
    const status = await request('/auth/status?format=json');
    expect(status.status).toBe(503);
    expect(status.json().code).toBe('auth_misconfigured');
  });
});

// ── (i) unit: loader hard-rejection + add-user hash round-trip ────────────
describe('R4-c (i) units: loader rejection, add-user round-trip, token/cookie builders', () => {
  let dir;
  let saved;

  beforeEach(() => {
    saved = snapshotEnv();
    dir = makeTmpDir('unit');
  });

  afterEach(() => {
    restoreEnv(saved);
    jest.resetModules();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('loadUsers rejects a plaintext password at load time', () => {
    const file = path.join(dir, 'users.json');
    fs.writeFileSync(file, JSON.stringify({ users: [{ username: 'mallory', displayName: 'M', role: 'user', password: 'x' }] }));
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, { USERS_FILE: file, AUTH_SECRET: SECRET });
    jest.resetModules();
    const authLib = require('../lib/auth');
    expect(() => authLib.loadUsers()).toThrow(/plaintext password detected.*run npm run add-user mallory/);
  });

  test('loadUsers rejects a malformed entry, naming the offending username', () => {
    const file = path.join(dir, 'users.json');
    fs.writeFileSync(file, JSON.stringify({ users: [{ username: 'broken', role: 'user' }] })); // password block missing
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, { USERS_FILE: file, AUTH_SECRET: SECRET });
    jest.resetModules();
    const authLib = require('../lib/auth');
    expect(() => authLib.loadUsers()).toThrow(/broken/);
  });

  test('add-user upsert → verifyCredentials round-trip (and no plaintext on disk)', () => {
    const file = path.join(dir, 'users.json');
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, { USERS_FILE: file, AUTH_SECRET: SECRET });
    jest.resetModules();
    const adder = require('../scripts/add-user');
    adder.upsertUser(file, { username: 'dave', displayName: 'Dave Dev', role: 'admin', password: 'round-trip-42' });

    const authLib = require('../lib/auth');
    expect(authLib.verifyCredentials('dave', 'round-trip-42')).toBe(true);
    expect(authLib.verifyCredentials('dave', 'wrong-password')).toBe(false);
    expect(authLib.verifyCredentials('ghost', 'round-trip-42')).toBe(false); // unknown → dummy round, false

    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(onDisk.users).toHaveLength(1);
    expect(onDisk.users[0].username).toBe('dave');
    expect(onDisk.users[0].role).toBe('admin');
    expect(onDisk.users[0].password.algo).toBe('scrypt');
    expect(typeof onDisk.users[0].password).not.toBe('string'); // never plaintext
    expect(fs.readFileSync(file, 'utf8')).not.toContain('round-trip-42');
    // and the loader accepts the produced store
    expect(authLib.loadUsers().map(u => u.username)).toEqual(['dave']);
  });

  test('upsert refuses to rewrite a store that contains a plaintext password', () => {
    const file = path.join(dir, 'users.json');
    fs.writeFileSync(file, JSON.stringify({ users: [{ username: 'legacy', password: 'plaintext-1' }] }));
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, { USERS_FILE: file, AUTH_SECRET: SECRET });
    jest.resetModules();
    const adder = require('../scripts/add-user');
    expect(() => adder.upsertUser(file, { username: 'dave', password: 'round-trip-42' })).toThrow(/plaintext password detected/);
    // store untouched
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).users[0].password).toBe('plaintext-1');
  });

  test('tokens: issue→verify round-trip, whitelist-only payload, expired rejected', () => {
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, { USERS_FILE: path.join(dir, 'never.json'), AUTH_SECRET: SECRET, AUTH_SESSION_TTL_HOURS: '12' });
    jest.resetModules();
    const authLib = require('../lib/auth');

    const token = authLib.issueToken({ u: 'dave', r: 'admin' });
    expect(token.split('.')).toHaveLength(2);
    const payload = authLib.verifyToken(token);
    expect(payload.u).toBe('dave');
    expect(payload.r).toBe('admin');
    expect(payload.exp - payload.iat).toBe(12 * 3600);

    // Extra fields embedded in the payload are whitelisted out.
    const now = Math.floor(Date.now() / 1000);
    const extra = Buffer.from(JSON.stringify({ u: 'dave', r: 'admin', iat: now, exp: now + 3600, isAdmin: true, x: 1 })).toString('base64url');
    const extraSig = crypto.createHmac('sha256', SECRET).update(extra).digest('base64url');
    const checked = authLib.verifyToken(`${extra}.${extraSig}`);
    expect(checked).toEqual({ u: 'dave', r: 'admin', iat: now, exp: now + 3600 });
    expect(checked.isAdmin).toBeUndefined();

    // Signature computed with a different secret → null.
    const badSig = crypto.createHmac('sha256', 'a'.repeat(32)).update(extra).digest('base64url');
    expect(authLib.verifyToken(`${extra}.${badSig}`)).toBeNull();

    // Expired (same secret) → null.
    const expired = Buffer.from(JSON.stringify({ u: 'dave', r: 'admin', iat: 1000, exp: 2000 })).toString('base64url');
    const expiredSig = crypto.createHmac('sha256', SECRET).update(expired).digest('base64url');
    expect(authLib.verifyToken(`${expired}.${expiredSig}`)).toBeNull();
  });

  test('cookie builders: exact attrs (and Secure when AUTH_COOKIE_SECURE=1)', () => {
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, { USERS_FILE: path.join(dir, 'never.json'), AUTH_SECRET: SECRET });
    jest.resetModules();
    const authLib = require('../lib/auth');
    expect(authLib.cookieValue('tok.en', 3600)).toBe('ssh_ops_session=tok.en; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600');
    expect(authLib.clearCookie()).toBe('ssh_ops_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT');

    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, { USERS_FILE: path.join(dir, 'never.json'), AUTH_SECRET: SECRET, AUTH_COOKIE_SECURE: '1' });
    jest.resetModules();
    const secureLib = require('../lib/auth');
    expect(secureLib.cookieValue('tok.en', 3600)).toBe('ssh_ops_session=tok.en; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600; Secure');
  });

  test('open-legacy state: no users file, no AUTH_SECRET → authConfigured() false (baseline suites stay green)', () => {
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, { USERS_FILE: path.join(dir, 'never.json') });
    jest.resetModules();
    const authLib = require('../lib/auth');
    expect(authLib.authState().state).toBe('disabled');
    expect(authLib.authConfigured()).toBe(false);
    // and the guard passes open traffic through
    const mw = authLib.requireAuth();
    let nexted = false;
    mw({ path: '/results', headers: {} }, {}, () => { nexted = true; });
    expect(nexted).toBe(true);
  });

  test('share lib units: idempotent create, revoke kills, re-create mints fresh, sweep drops pruned runs', () => {
    const resultsDir = path.join(dir, 'results');
    fs.mkdirSync(resultsDir, { recursive: true });
    const runId = '2026-01-02T03-04-05-678Z-abcd';
    fs.mkdirSync(path.join(resultsDir, runId), { recursive: true });
    fs.writeFileSync(path.join(resultsDir, runId, 'run-manifest.json'), JSON.stringify({ id: runId, startedAt: '2026-01-02T03:04:05.678Z' }));

    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, { RESULTS_DIR: resultsDir });
    jest.resetModules();
    const share = require('../lib/share');

    const t1 = share.create(runId);
    expect(t1).toMatch(/^[a-f0-9]{32}$/);
    expect(share.create(runId)).toBe(t1); // idempotent
    expect(share.get(t1)).toBe(runId);

    expect(share.revoke(t1)).toBe(true);
    expect(share.get(t1)).toBeNull(); // revoked → dead
    expect(share.lookup(runId).revoked).toBe(true);

    const t2 = share.create(runId); // re-mint after revocation
    expect(t2).not.toBe(t1);
    expect(share.get(t2)).toBe(runId);
    expect(share.lookup(runId)).toEqual({ token: t2, revoked: false, defaultChart: null }); // newest entry wins (R7-a: defaultChart included)

    // Sweep drops entries whose run dir vanished: next create prunes the
    // stale entries (revoked t1 AND live t2) and mints a fresh token.
    fs.rmSync(path.join(resultsDir, runId), { recursive: true, force: true });
    const t3 = share.create(runId);
    expect(t3).not.toBe(t2);
    expect(share.get(t2)).toBeNull(); // swept — old link is dead
    const store = JSON.parse(fs.readFileSync(share.SHARE_FILE, 'utf8'));
    expect(Object.keys(store)).toEqual([t3]);
  }, 20000);
});

// ── R7-a: share default-chart pick ────────────────────────────────────────
// POST /results/:id/share accepts { defaultChart: {command, field} | null }
// (the plot the PUBLIC viewer lands on; absent/null → the general pie). The
// pick validates against the run's recorded rows, rides the token store, and
// is served through GET /results/:id/share + /public/results/:token. A live
// token is UPDATED IN PLACE — the link never changes underneath a recipient.
describe('R7-a: share default-chart pick', () => {
  let httpServer, request, teardown;
  const dir = makeTmpDir('share-dc');
  const usersFile = path.join(dir, 'users.json');
  const resultsDir = path.join(dir, 'results');
  let cookie;
  let runId;

  beforeAll(async () => {
    const adder = require('../scripts/add-user');
    adder.upsertUser(usersFile, { username: 'carol', displayName: 'Carol Chooser', role: 'user', password: 'dc-secret-9' });
    const ctx = await startApp({
      PORT: '0',
      MOCK_MODE: '1',
      MOCK_LATENCY_MS: '0',
      USERS_FILE: usersFile,
      AUTH_SECRET: SECRET,
      RESULTS_DIR: resultsDir
    }, { writeServersFixture: LOOPBACK_TOPOLOGY });
    httpServer = ctx.httpServer;
    request = makeReq(ctx.baseUrl);
    teardown = ctx.teardown;

    const login = await request('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'carol', password: 'dc-secret-9' })
    });
    expect(login.status).toBe(200);
    cookie = `ssh_ops_session=${(Array.isArray(login.headers['set-cookie']) ? login.headers['set-cookie'][0] : login.headers['set-cookie']).split(';')[0].split('=').slice(1).join('=')}`;

    const run = await request('/run?format=json&commands=get_server_stats', { headers: { Cookie: cookie } });
    expect(run.status).toBe(200);
    await new Promise(r => setTimeout(r, 200));
    const list = await request('/results?format=json', { headers: { Cookie: cookie } });
    expect(list.json().runs.length).toBe(1);
    runId = list.json().runs[0].id;
  });

  afterAll(async () => {
    await teardown();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const post = (body, token) => request(`/results/${runId}/share?format=json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });

  test('valid pick persists: GET view + public payload carry defaultChart; token round-trips', async () => {
    const dc = { command: 'get_server_stats', field: 'CPU Usage (%)' };
    const first = await post({ defaultChart: dc });
    expect(first.status).toBe(200);
    const { token } = first.json();
    expect(token).toMatch(/^[a-f0-9]{32}$/);

    const view = await request(`/results/${runId}/share?format=json`, { headers: { Cookie: cookie } });
    expect(view.status).toBe(200);
    expect(view.json().defaultChart).toEqual(dc);

    const pub = await request(`/public/results/${token}`);
    expect(pub.status).toBe(200);
    expect(pub.json().defaultChart).toEqual(dc); // viewer lands on this field's chart
  });

  test('re-POST with a DIFFERENT field updates the SAME live token in place', async () => {
    const before = (await post({})).json().token; // no defaultChart key → keep existing
    expect(before).toMatch(/^[a-f0-9]{32}$/);
    const second = await post({ defaultChart: { command: 'get_server_stats', field: 'RAM Total (GB)' } });
    expect(second.status).toBe(200);
    expect(second.json().token).toBe(before); // link unchanged for recipients
    const pub = await request(`/public/results/${before}`);
    expect(pub.json().defaultChart).toEqual({ command: 'get_server_stats', field: 'RAM Total (GB)' });
  });

  test('POST without the key KEEPS the pick; explicit null resets to the general pie', async () => {
    await post({ defaultChart: { command: 'get_server_stats', field: 'RAM Used (GB)' } });
    const kept = await post({}); // older UI shape — must NOT clear
    const viewKept = await request(`/results/${runId}/share?format=json`, { headers: { Cookie: cookie } });
    expect(viewKept.json().defaultChart).toEqual({ command: 'get_server_stats', field: 'RAM Used (GB)' });

    const nullified = await post({ defaultChart: null });
    expect(nullified.status).toBe(200);
    const viewNull = await request(`/results/${runId}/share?format=json`, { headers: { Cookie: cookie } });
    expect(viewNull.json().defaultChart).toBeNull();
    expect(nullified.json().token).toMatch(/^[a-f0-9]{32}$/); // same live token
  });

  test('invalid picks fail closed: 400 invalid_default_chart (unknown command / field / shape)', async () => {
    const badCommand = await post({ defaultChart: { command: 'no_such_cmd', field: 'CPU Usage (%)' } });
    expect(badCommand.status).toBe(400);
    expect(badCommand.json()).toMatchObject({ success: false, reason: 'invalid_default_chart' });

    const badField = await post({ defaultChart: { command: 'get_server_stats', field: 'no_such_field' } });
    expect(badField.status).toBe(400);
    expect(badField.json()).toMatchObject({ success: false, reason: 'invalid_default_chart' });

    const badShape = await post({ defaultChart: ['get_server_stats'] });
    expect(badShape.status).toBe(400);
    expect(badShape.json()).toMatchObject({ success: false, reason: 'invalid_default_chart' });

    const emptyField = await post({ defaultChart: { command: 'get_server_stats', field: '' } });
    expect(emptyField.status).toBe(400);
    expect(emptyField.json()).toMatchObject({ success: false, reason: 'invalid_default_chart' });

    // the pick from the previous test survived all of these (fail-closed)
    const view = await request(`/results/${runId}/share?format=json`, { headers: { Cookie: cookie } });
    expect(view.json().defaultChart).toBeNull(); // ...the last VALID state (null reset)
  });

  test('lib unit: normalizeDefaultChart semantics (undefined/null passthrough, strict shapes)', () => {
    const saved = snapshotEnv();
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, { RESULTS_DIR: resultsDir });
    jest.resetModules();
    const share = require('../lib/share');
    expect(share.normalizeDefaultChart(undefined)).toBeUndefined();
    expect(share.normalizeDefaultChart(null)).toBeNull();
    expect(share.normalizeDefaultChart({ command: 'c', field: 'f' })).toEqual({ command: 'c', field: 'f' });
    expect(() => share.normalizeDefaultChart('c')).toThrow();
    expect(() => share.normalizeDefaultChart({ command: '', field: 'f' })).toThrow();
    expect(() => share.normalizeDefaultChart({ command: 'c'.repeat(201), field: 'f' })).toThrow();
    expect(() => share.normalizeDefaultChart({ command: 'c', field: 'f\u0000' })).toThrow();
    restoreEnv(saved);
    jest.resetModules();
  });
});
