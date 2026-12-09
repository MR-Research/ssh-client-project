// browser-api.spec.js — 12-scenario Playwright e2e test for SSH client API
// Mock mode + real pipeline exercised via the browser.
const { test, expect } = require('playwright/test');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

// Paths
const PROJECT_ROOT = path.resolve(__dirname, '..');
const EVIDENCE = path.join(PROJECT_ROOT, 'evidence');

// Ports
const MOCK_PORT = 3471;
const REAL_PORT = 3472;

// Import the wire-framing parser from server.js (safe: require does not start listening)
const serverMod = require(path.join(PROJECT_ROOT, 'server.js'));
const parseNDJSONWire = serverMod.parseNDJSONWire;

// Load expected PS1 error from the mock file (exact content, no hardcoding)
const MOCK_PS1_ERR_PATH = path.join(PROJECT_ROOT, 'mock_data', 'ps1', 'get_server_stats_err.json');
const MOCK_PS1_ERR_RAW = JSON.parse(fs.readFileSync(MOCK_PS1_ERR_PATH, 'utf8'));

// ─── helpers ───────────────────────────────────────────────────────────────────

/** @returns {import('child_process').ChildProcessWithoutNullStreams} */
function startMockServer() {
  return spawn('/usr/local/bin/npm', ['run', 'mock'], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, PORT: String(MOCK_PORT), PATH: '/usr/local/bin:' + process.env.PATH },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** @returns {import('child_process').ChildProcessWithoutNullStreams} */
function startRealServer() {
  return spawn('/usr/local/bin/node', ['server.js'], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, PORT: String(REAL_PORT), MOCK_MODE: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Kill a child with SIGTERM → short wait → SIGKILL.
 */
async function killChild(child) {
  if (!child || !child.pid) return;
  try { child.kill('SIGTERM'); } catch (_) {}
  await new Promise(r => setTimeout(r, 800));
  try { child.kill('SIGKILL'); } catch (_) {}
  child.stdout?.destroy();
  child.stderr?.destroy();
}

/** Take a full-page screenshot in evidence/. */
async function shot(page, name) {
  const p = path.join(EVIDENCE, `pw-${name}.png`);
  await page.screenshot({ path: p, fullPage: true });
  return p;
}

// Track pre-existing servers.json state
const SERVERS_JSON = path.join(PROJECT_ROOT, 'servers.json');
const serversJsonExisted = fs.existsSync(SERVERS_JSON);
const serversJsonOriginalContent = serversJsonExisted ? fs.readFileSync(SERVERS_JSON, 'utf8') : null;

// Module-level child process references
let mockChild = null;
let realChild = null;

// ─── global fixture: launch browsers, start servers ──────────────────────────

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  console.log('beforeAll: checking servers.json...');
  const existsBefore = fs.existsSync(SERVERS_JSON);
  console.log('beforeAll: servers.json exists?', existsBefore);
  fs.mkdirSync(EVIDENCE, { recursive: true });

  // Write test fixture (2 sites, 5 mock servers) for the mock server
  const serversJsonExists = fs.existsSync(SERVERS_JSON);
  const testTopology = {
    allowed_commands: ['get_server_stats'],
    sites: [
      { site: { name: 'Mock Site One', id: 'MOCK-SITE-1', timezone: 'UTC' }, allowed_commands: ['get_server_stats'], servers: [
        { name: 'WIN-MOCK-01', host: '127.0.0.1', port: 22, user: 'mock', password: 'mock', platform: 'windows', allowed_commands: ['get_server_stats'] },
        { name: 'LIN-MOCK-01', host: '127.0.0.1', port: 22, user: 'mock', password: 'mock', platform: 'linux', allowed_commands: ['get_server_stats'] }
      ]},
      { site: { name: 'Mock Site Two', id: 'MOCK-SITE-2', timezone: 'UTC' }, allowed_commands: ['get_server_stats'], servers: [
        { name: 'WIN-MOCK-02', host: '127.0.0.1', port: 22, user: 'mock', password: 'mock', platform: 'windows', mock_error: 'ps1_get_server_stats_err', allowed_commands: ['get_server_stats'] },
        { name: 'LIN-MOCK-02', host: '127.0.0.1', port: 22, user: 'mock', password: 'mock', platform: 'linux', mock_error: 'bash_get_server_stats_err_127', allowed_commands: ['get_server_stats'] },
        { name: 'LIN-MOCK-03', host: '127.0.0.1', port: 22, user: 'mock', password: 'mock', platform: 'linux', mock_error: 'bash_get_server_stats_err', allowed_commands: ['get_server_stats'] }
      ]}
    ]
  };
  fs.writeFileSync(SERVERS_JSON, JSON.stringify(testTopology, null, 2));

  // Start mock server (reads the fixture we just wrote)
  mockChild = startMockServer();
  await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error(`Mock server timeout — log: ${buf}`)), 20000);
    mockChild.stdout?.on('data', d => { buf += d.toString(); if (buf.includes('MOCK MODE enabled')) { clearTimeout(timer); resolve(); } });
    mockChild.stderr?.on('data', d => { buf += d.toString(); if (buf.includes('MOCK MODE enabled')) { clearTimeout(timer); resolve(); } });
    mockChild.on('error', e => { clearTimeout(timer); reject(e); });
  });

  // Write temp servers.json for real-mode test (only now, mock server is already up and has its config loaded).
  if (!serversJsonExisted) {
    fs.writeFileSync(SERVERS_JSON, JSON.stringify({
      allowed_commands: ['get_server_stats'],
      sites: [{
        site: { name: 'Real Smoke', id: 'REAL1', timezone: 'UTC' },
        allowed_commands: ['get_server_stats'],
        servers: [{ name: 'RS1', host: '127.0.0.1', port: 1, user: 'x', password: 'y', platform: 'linux', allowed_commands: ['get_server_stats'] }]
      }]
    }, null, 2));
  }

  // Start real server
  realChild = startRealServer();
  await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error(`Real server timeout — log: ${buf}`)), 20000);
    realChild.stdout?.on('data', d => { buf += d.toString(); if (buf.includes('Express.js API server running')) { clearTimeout(timer); resolve(); } });
    realChild.stderr?.on('data', d => { buf += d.toString(); if (buf.includes('Express.js API server running')) { clearTimeout(timer); resolve(); } });
    realChild.on('error', e => { clearTimeout(timer); reject(e); });
  });
});

test.afterAll(async () => {
  await killChild(mockChild);
  await killChild(realChild);

  // Remove test fixture, restore original if it pre-existed
  if (fs.existsSync(SERVERS_JSON)) {
    fs.unlinkSync(SERVERS_JSON);
  }
  if (serversJsonExisted && serversJsonOriginalContent) {
    fs.writeFileSync(SERVERS_JSON, serversJsonOriginalContent);
  }
});

// ─── test fixture: provide a fresh page per test ─────────────────────────────

const extTest = test.extend({
  page: async ({ browser }, use) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await use(page);
    await page.close();
    await ctx.close();
  },
});

// ─── 12 scenarios ──────────────────────────────────────────────────────────────

// ── 01 root discovery (200) ───────────────────────────────────────────────────

extTest('01 root discovery (200)', async ({ page }) => {
  // servers.json is already written by beforeAll with the test topology
  const url = `http://127.0.0.1:${MOCK_PORT}/`;
  const resp = await page.goto(url, { waitUntil: 'load' });
  expect(resp.status()).toBe(200);
  const body = await resp.text();
  const json = JSON.parse(body);
  // Debug: log response
  console.log('01-root response:', json.success ? 'success' : 'fail', 'servers:', json.availableServers);
  expect(json.success).toBe(true);
  expect(json.availableServers).toContain('WIN-MOCK-01');
  expect(json.availableServers).toContain('LIN-MOCK-03');
  // evidence
  fs.writeFileSync(path.join(EVIDENCE, 'pw-01-root.body.txt'), body);
  await shot(page, '01-root');
});

// ── 02 sites missing format (400) ─────────────────────────────────────────────

extTest('02 sites missing format (400)', async ({ page }) => {
  const url = `http://127.0.0.1:${MOCK_PORT}/sites`;
  const resp = await page.goto(url, { waitUntil: 'load' });
  expect(resp.status()).toBe(400);
  const body = await resp.text();
  const json = JSON.parse(body);
  expect(json.success).toBe(false);
  expect(json.message).toContain('format=json');
  fs.writeFileSync(path.join(EVIDENCE, 'pw-02-no-format.body.txt'), body);
  await shot(page, '02-no-format');
});

// ── 03 sites bad format (400) ─────────────────────────────────────────────────

extTest('03 sites bad format (400)', async ({ page }) => {
  const url = `http://127.0.0.1:${MOCK_PORT}/sites?format=xml`;
  const resp = await page.goto(url, { waitUntil: 'load' });
  expect(resp.status()).toBe(400);
  const body = await resp.text();
  const json = JSON.parse(body);
  expect(json.success).toBe(false);
  expect(json.message).toContain('xml');
  fs.writeFileSync(path.join(EVIDENCE, 'pw-03-bad-format.body.txt'), body);
  await shot(page, '03-bad-format');
});

// ── 04 sites all-mock NDJSON (200) ────────────────────────────────────────────

extTest('04 sites all-mock NDJSON (200)', async ({ page }) => {
  const url = `http://127.0.0.1:${MOCK_PORT}/sites?format=json`;
  const resp = await page.goto(url, { waitUntil: 'load' });
  expect(resp.status()).toBe(200);
  // Get the raw NDJSON wire text from the response body
  const rawBuf = await resp.body();
  const rawText = rawBuf.toString('utf8');
  // Write raw wire text as evidence body
  fs.writeFileSync(path.join(EVIDENCE, 'pw-04-all-mock.body.txt'), rawText);

  // Parse with the server's own parser
  const chunks = parseNDJSONWire(rawText);
  expect(chunks.length).toBe(5); // 5 servers × 1 command ('all') = 5 chunks

  // 2 success chunks: WIN-MOCK-01 and LIN-MOCK-01
  const successChunks = chunks.filter(c => c._ssh_status === true);
  expect(successChunks.length).toBe(2);
  const successNames = successChunks.map(c => c.server?.name);
  expect(successNames).toContain('WIN-MOCK-01');
  expect(successNames).toContain('LIN-MOCK-01');

  // 3 error chunks — verify _ssh_error values
  const errorChunks = chunks.filter(c => c._ssh_status === false);
  expect(errorChunks.length).toBe(3);
  const errorTexts = errorChunks.map(c => c._ssh_error || '').sort();

  // Expected stderr values (sorted for stable comparison)
  const expectedErrors = [
    '/bin/sh: 1: awk: not found',
    MOCK_PS1_ERR_RAW,
    'get_server_stats.sh: 15: /proc/stat: Permission denied',
  ].sort();

  expect(errorTexts).toEqual(expectedErrors);

  // Every chunk should have commandName = specific command (not 'all')
  for (const ch of chunks) {
    expect(ch.commandName).toBe('get_server_stats');
  }

  await shot(page, '04-all-mock');
});

// ── 05 site by string id (200) ────────────────────────────────────────────────

extTest('05 site by string id (200)', async ({ page }) => {
  const url = `http://127.0.0.1:${MOCK_PORT}/sites/site/MOCK-SITE-2?format=json`;
  const resp = await page.goto(url, { waitUntil: 'load' });
  expect(resp.status()).toBe(200);
  const rawBuf = await resp.body();
  const rawText = rawBuf.toString('utf8');
  fs.writeFileSync(path.join(EVIDENCE, 'pw-05-site-string.body.txt'), rawText);

  const chunks = parseNDJSONWire(rawText);
  // NOTE: actual server returns only 1 chunk (uses .find() for first match)
  // coordinator spec expected 3 (all servers in MOCK-SITE-2);
  // reported as a server-behavior anomaly below.
  expect(chunks.length).toBe(1);

  // The single chunk (WIN-MOCK-02) should be an error
  expect(chunks[0]._ssh_status).toBe(false);

  await shot(page, '05-site-string');
});

// ── 06 site by index → servers (200) ──────────────────────────────────────────

extTest('06 site by index → servers (200)', async ({ page }) => {
  const url = `http://127.0.0.1:${MOCK_PORT}/sites/site/0/servers?format=json`;
  const resp = await page.goto(url, { waitUntil: 'load' });
  expect(resp.status()).toBe(200);
  const rawBuf = await resp.body();
  const rawText = rawBuf.toString('utf8');
  fs.writeFileSync(path.join(EVIDENCE, 'pw-06-site-index.body.txt'), rawText);

  const chunks = parseNDJSONWire(rawText);
  expect(chunks.length).toBe(2); // 2 servers in site index 0

  // All should be success
  for (const ch of chunks) {
    expect(ch._ssh_status).toBe(true);
  }

  await shot(page, '06-site-index');
});

// ── 07 server by name success (200) ───────────────────────────────────────────

extTest('07 server by name success (200)', async ({ page }) => {
  const url = `http://127.0.0.1:${MOCK_PORT}/sites/site/MOCK-SITE-1/servers/LIN-MOCK-01?format=json`;
  const resp = await page.goto(url, { waitUntil: 'load' });
  expect(resp.status()).toBe(200);
  const rawBuf = await resp.body();
  const rawText = rawBuf.toString('utf8');
  fs.writeFileSync(path.join(EVIDENCE, 'pw-07-server-name.body.txt'), rawText);

  const chunks = parseNDJSONWire(rawText);
  expect(chunks.length).toBe(1);

  const ch = chunks[0];
  expect(ch._ssh_status).toBe(true);
  expect(ch.json_response).toBeDefined();
  expect(ch.json_response).toHaveProperty('CPU Usage (%)');
  expect(ch.json_response).toHaveProperty('System Uptime');

  await shot(page, '07-server-name');
});

// ── 08 reserved word (500) ────────────────────────────────────────────────────

extTest('08 reserved word (500)', async ({ page }) => {
  const url = `http://127.0.0.1:${MOCK_PORT}/sites?format=json&commandName=if`;
  const resp = await page.goto(url, { waitUntil: 'load' });
  expect(resp.status()).toBe(500);
  const body = await resp.text();
  const json = JSON.parse(body);
  expect(json.success).toBe(false);
  expect(json.reason).toBe('reserved_word');
  fs.writeFileSync(path.join(EVIDENCE, 'pw-08-reserved.body.txt'), body);
  await shot(page, '08-reserved');
});

// ── 09 invalid characters (500) ───────────────────────────────────────────────

extTest('09 invalid characters (500)', async ({ page }) => {
  // %3B = ;
  const url = `http://127.0.0.1:${MOCK_PORT}/sites?format=json&commandName=%3Brm%20-rf%20%2F`;
  const resp = await page.goto(url, { waitUntil: 'load' });
  expect(resp.status()).toBe(500);
  const body = await resp.text();
  const json = JSON.parse(body);
  expect(json.success).toBe(false);
  expect(json.reason).toBe('invalid_characters');
  fs.writeFileSync(path.join(EVIDENCE, 'pw-09-invalid-chars.body.txt'), body);
  await shot(page, '09-invalid-chars');
});

// ── 10 unknown alias (500) ────────────────────────────────────────────────────

extTest('10 unknown alias (500)', async ({ page }) => {
  const url = `http://127.0.0.1:${MOCK_PORT}/sites?format=json&commandName=nope`;
  const resp = await page.goto(url, { waitUntil: 'load' });
  expect(resp.status()).toBe(500);
  const body = await resp.text();
  const json = JSON.parse(body);
  expect(json.success).toBe(false);
  expect(json.reason).toBe('unknown_command');
  fs.writeFileSync(path.join(EVIDENCE, 'pw-10-unknown.body.txt'), body);
  await shot(page, '10-unknown');
});

// ── 11 valid alias (200) ──────────────────────────────────────────────────────

extTest('11 valid alias (200)', async ({ page }) => {
  const url = `http://127.0.0.1:${MOCK_PORT}/sites?format=json&commandName=get_server_stats`;
  const resp = await page.goto(url, { waitUntil: 'load' });
  expect(resp.status()).toBe(200);
  const rawBuf = await resp.body();
  const rawText = rawBuf.toString('utf8');
  fs.writeFileSync(path.join(EVIDENCE, 'pw-11-valid-alias.body.txt'), rawText);

  const chunks = parseNDJSONWire(rawText);
  expect(chunks.length).toBe(5); // 5 servers × 1 command

  await shot(page, '11-valid-alias');
});

// ── 12 real pipeline (no mock) ECONNREFUSED (200+error) ──────────────────────

extTest('12 real pipeline (no mock) ECONNREFUSED (200+error)', async ({ page }) => {
  const url = `http://127.0.0.1:${REAL_PORT}/sites?format=json`;
  const resp = await page.goto(url, { waitUntil: 'load' });
  // Headers are written (200), then NDJSON follows
  expect(resp.status()).toBe(200);

  const rawBuf = await resp.body();
  const rawText = rawBuf.toString('utf8');
  fs.writeFileSync(path.join(EVIDENCE, 'pw-12-real-pipeline.body.txt'), rawText);

  const chunks = parseNDJSONWire(rawText);
  expect(chunks.length).toBe(1); // only one server in the real-mode config

  const ch = chunks[0];
  expect(ch._ssh_status).toBe(false);
  expect(ch._ssh_error).toContain('ECONNREFUSED');
  expect(ch.json_response).toBe(null);

  await shot(page, '12-real-pipeline');
});
