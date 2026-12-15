const path = require('path');
const fs = require('fs');
const http = require('http');
const { Client } = require('ssh2');

// Top-level reference to the stateless parseNDJSONWire from the server module.
// This is identical across module instances, so we require once before resetModules.
const serverLibRef = require('../server.js');

const serversJsonPath = path.join(__dirname, '..', 'servers.json');

let preExistedServersJson = false;
let originalServersJsonContent = '';

let server;
let baseUrl;
let closeSpyCalls = [];
let originalClose;

beforeAll(async () => {
  // Remember whether servers.json already exists
  preExistedServersJson = fs.existsSync(serversJsonPath);
  if (preExistedServersJson) {
    originalServersJsonContent = fs.readFileSync(serversJsonPath, 'utf8');
  }

  // Write a temp servers.json with test data
  const tempServersData = JSON.stringify({
    "allowed_commands": ["get_server_stats"],
    "sites": [
      {
        "site": { "name": "Test Site", "id": "TEST001", "timezone": "America/New_York" },
        "allowed_commands": ["get_server_stats"],
        "servers": [
          { "name": "T1", "host": "127.0.0.1", "port": 1, "user": "x", "password": "y", "platform": "linux", "allowed_commands": ["get_server_stats"] }
        ]
      }
    ]
  }, null, 2);
  fs.writeFileSync(serversJsonPath, tempServersData, 'utf8');

  // Reset modules so server.js reads the temp servers.json
  jest.resetModules();
  const serverMod = require('../server.js');

  // Create HTTP server with the Express app
  server = http.createServer(serverMod.app);

  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;

  // Re-import Client AFTER resetModules so the spy sticks
  const { Client: FreshClient } = require('ssh2');
  originalClose = FreshClient.prototype.close;
  closeSpyCalls = [];
  FreshClient.prototype.close = function () {
    closeSpyCalls.push(true);
    if (originalClose) {
      return originalClose.apply(this, arguments);
    }
  };
});

afterAll(async () => {
  // Restore Client.prototype.close using the fresh Client ref
  const { Client: FreshClient } = require('ssh2');
  FreshClient.prototype.close = originalClose;

  // Close the HTTP server
  if (server) {
    await new Promise((resolve) => server.close(resolve));
    server = null;
  }

  // Clean up temp servers.json
  if (preExistedServersJson) {
    fs.writeFileSync(serversJsonPath, originalServersJsonContent, 'utf8');
  } else {
    if (fs.existsSync(serversJsonPath)) {
      fs.unlinkSync(serversJsonPath);
    }
  }
});

/**
 * HTTP GET helper that returns status and raw body.
 * Uses Node 26 global fetch when available, falls back to http.get.
 */
async function httpGet(url) {
  if (typeof global.fetch === 'function') {
    const resp = await global.fetch(url);
    const body = await resp.text();
    return { status: resp.status, body };
  }
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        resolve({ status: res.statusCode, body });
      });
      res.on('error', reject);
    }).on('error', reject);
  });
}

describe('API endpoints', () => {
  jest.setTimeout(30000);

  test('GET / returns 200 discovery JSON with availableCommands and serverCommands', async () => {
    const { status, body } = await httpGet(baseUrl + '/');
    expect(status).toBe(200);
    const json = JSON.parse(body);
    expect(json.success).toBe(true);
    expect(json.availableCommands).toBeDefined();
    expect(Array.isArray(json.availableCommands)).toBe(true);
    expect(json.serverCommands).toBeDefined();
    expect(typeof json.serverCommands).toBe('object');
  }, 20000);

  test('GET / exposes commandCharts in the frozen R4-a wire shape (per-field chart_type, no command-level chart_type)', async () => {
    const { status, body } = await httpGet(baseUrl + '/');
    expect(status).toBe(200);
    const json = JSON.parse(body);
    expect(json.commandCharts).toBeDefined();
    expect(typeof json.commandCharts).toBe('object');
    // R4-a: command-level chart_type is REMOVED; every fieldsDetailed entry
    // carries a valid per-field chart_type (silent 'barplot' default applies).
    // NOTE: pinned to the frozen shape now (Lane L2); goes green when Lane L1
    // lands its lib/schema.js changes — red in between is expected, not worked around.
    const VALID = new Set(['barplot', 'scatter', 'pie', 'calendar']);
    const bad = [];
    for (const [cmd, schema] of Object.entries(json.commandCharts)) {
      expect(typeof schema).toBe('object');
      expect(schema.chart_type).toBeUndefined();
      expect(typeof schema.fields).toBe('object');
      expect(typeof schema.fieldsDetailed).toBe('object');
      for (const [field, spec] of Object.entries(schema.fieldsDetailed)) {
        if (!VALID.has(spec.chart_type)) bad.push(`${cmd}.${field} = ${spec.chart_type}`);
      }
    }
    expect(bad).toEqual([]);
  }, 20000);

  test('GET /sites without format returns 400', async () => {
    const { status, body } = await httpGet(baseUrl + '/sites');
    expect(status).toBe(400);
    const json = JSON.parse(body);
    expect(json.success).toBe(false);
    expect(json.message).toContain('format=json');
  }, 20000);

  test('GET /sites?format=xml returns 400 with bad format message', async () => {
    const { status, body } = await httpGet(baseUrl + '/sites?format=xml');
    expect(status).toBe(400);
    const json = JSON.parse(body);
    expect(json.success).toBe(false);
    expect(json.message).toContain('xml');
  }, 20000);

  test('GET /sites?format=json returns 200 with NDJSON chunks (ECONNREFUSED)', async () => {
    const { status, body } = await httpGet(baseUrl + '/sites?format=json');
    expect(status).toBe(200);
    const chunks = serverLibRef.parseNDJSONWire(body);
    expect(chunks.length).toBeGreaterThan(0);
    for (const chunk of chunks) {
      expect(chunk._ssh_status).toBe(false);
      expect(typeof chunk._ssh_error).toBe('string');
      expect(chunk._ssh_error.length).toBeGreaterThan(0);
      expect(chunk.json_response).toBeNull();
      expect(chunk.server).toBeDefined();
      expect(chunk.server.name).toBe('T1');
      // In 'all' mode, commandName is set to the specific cmd.name per chunk
    }
  }, 20000);

  test('GET /sites?format=json&commandName=get_server_stats returns chunk with that commandName', async () => {
    const { status, body } = await httpGet(baseUrl + '/sites?format=json&commandName=get_server_stats');
    expect(status).toBe(200);
    const chunks = serverLibRef.parseNDJSONWire(body);
    expect(chunks.length).toBeGreaterThan(0);
    // Check at least one chunk has the expected commandName
    const found = chunks.some(c => c.commandName === 'get_server_stats');
    expect(found).toBe(true);
  }, 20000);

  test('GET /sites?format=json&commandName=if returns 500 reserved_word', async () => {
    const { status, body } = await httpGet(baseUrl + '/sites?format=json&commandName=if');
    expect(status).toBe(500);
    const json = JSON.parse(body);
    expect(json.success).toBe(false);
    expect(json.reason).toBe('reserved_word');
  }, 20000);

  test('GET /sites?format=json&commandName=;rm -rf / (URL-encoded) returns 500 invalid_characters', async () => {
    const url = baseUrl + '/sites?format=json&commandName=%3Brm%20-rf%20%2F';
    const { status, body } = await httpGet(url);
    expect(status).toBe(500);
    const json = JSON.parse(body);
    expect(json.success).toBe(false);
    expect(json.reason).toBe('invalid_characters');
  }, 20000);

  test('GET /sites?format=json&commandName=not_a_real_command returns 500 unknown_command', async () => {
    const url = baseUrl + '/sites?format=json&commandName=not_a_real_command';
    const { status, body } = await httpGet(url);
    expect(status).toBe(500);
    const json = JSON.parse(body);
    expect(json.success).toBe(false);
    expect(json.reason).toBe('unknown_command');
  }, 20000);

  test('GET /sites/site/TEST001?format=json returns 200 NDJSON flow', async () => {
    const { status, body } = await httpGet(baseUrl + '/sites/site/TEST001?format=json');
    expect(status).toBe(200);
    const chunks = serverLibRef.parseNDJSONWire(body);
    expect(chunks.length).toBeGreaterThan(0);
    for (const chunk of chunks) {
      expect(chunk._ssh_status).toBe(false);
      expect(chunk.server).toBeDefined();
    }
  }, 20000);

  test('GET /sites/site/0/servers?format=json returns 200 NDJSON flow', async () => {
    const { status, body } = await httpGet(baseUrl + '/sites/site/0/servers?format=json');
    expect(status).toBe(200);
    const chunks = serverLibRef.parseNDJSONWire(body);
    expect(chunks.length).toBeGreaterThan(0);
  }, 20000);

  test('GET /sites/site/TEST001/servers/T1?format=json&commandName=get_server_stats returns 200', async () => {
    const url = baseUrl + '/sites/site/TEST001/servers/T1?format=json&commandName=get_server_stats';
    const { status, body } = await httpGet(url);
    expect(status).toBe(200);
    const chunks = serverLibRef.parseNDJSONWire(body);
    expect(chunks.length).toBeGreaterThan(0);
  }, 20000);

  test('GET / exposes availableServersDetailed with additive siteId per server', async () => {
    const { status, body } = await httpGet(baseUrl + '/');
    expect(status).toBe(200);
    const json = JSON.parse(body);
    expect(json.availableServersDetailed).toEqual([
      expect.objectContaining({ name: 'T1', siteId: 'TEST001', site: 'Test Site', platform: 'linux' })
    ]);
  }, 20000);

  test('SSH connections are properly closed after a request', async () => {
    // A previous request (test 4) should have triggered at least one close call.
    // The spy captures close calls from all tests in the suite.
    expect(closeSpyCalls.length).toBeGreaterThan(0);
  }, 20000);
});

describe('run-selection /run endpoint (R4-b, failure paths — no mock, no SSH)', () => {
  // All of these fail at the planning stage, before any stream/SSH is opened.

  test('GET /run without format returns 400', async () => {
    const { status, body } = await httpGet(baseUrl + '/run');
    expect(status).toBe(400);
    const json = JSON.parse(body);
    expect(json.success).toBe(false);
    expect(json.message).toContain('format=json');
  }, 20000);

  test('GET /run?format=xml returns 400', async () => {
    const { status, body } = await httpGet(baseUrl + '/run?format=xml');
    expect(status).toBe(400);
    const json = JSON.parse(body);
    expect(json.success).toBe(false);
    expect(json.message).toContain('xml');
  }, 20000);

  test('GET /run?format=json&commands=nope returns 400 selection.unknown_command (legacy /sites* returns 500 for the same input)', async () => {
    const { status, body } = await httpGet(baseUrl + '/run?format=json&commands=nope');
    expect(status).toBe(400);
    const json = JSON.parse(body);
    expect(json.success).toBe(false);
    expect(json.reason).toBe('selection.unknown_command');
    expect(json.message).toContain('nope');

    // Pin the deliberate divergence: the legacy route 500s on the same input.
    const legacy = await httpGet(baseUrl + '/sites?format=json&commandName=nope');
    expect(legacy.status).toBe(500);
    expect(JSON.parse(legacy.body).reason).toBe('unknown_command');
  }, 20000);

  test('GET /run?format=json&servers=GHOST returns 400 selection.unknown_server', async () => {
    const { status, body } = await httpGet(baseUrl + '/run?format=json&servers=GHOST');
    expect(status).toBe(400);
    const json = JSON.parse(body);
    expect(json.reason).toBe('selection.unknown_server');
    expect(json.details.servers).toEqual(['GHOST']);
  }, 20000);

  test('GET /run?format=json&sites=NOPE returns 400 selection.unknown_site', async () => {
    const { status, body } = await httpGet(baseUrl + '/run?format=json&sites=NOPE');
    expect(status).toBe(400);
    const json = JSON.parse(body);
    expect(json.reason).toBe('selection.unknown_site');
    expect(json.details.sites).toEqual(['NOPE']);
  }, 20000);

  // R4-b-2 (Round-5) FLIP: the old pin asserted sites+servers →
  // 400 selection.mutually_exclusive. Containment SUPERSEDES exclusion —
  // this exact combo (T1 lives on TEST001) is now legitimately CONTAINED:
  // planning succeeds and the run streams 200 with one envelope for the
  // selected server (127.0.0.1:1 refused → error envelope, the same
  // sanctioned-loopback 200-stream pattern as the /sites* pins above).
  // WRITTEN-PENDING L8: red until lib/selection.js drops the exclusion
  // branch (the mirror still 400s mutually_exclusive on this combo).
  test('FLIP: GET /run?format=json&sites=TEST001&servers=T1 → 200 contained run (was selection.mutually_exclusive)', async () => {
    // commands pinned explicitly: with all commands the fixture server would
    // get one pair PER command (skips included) — this pin asserts the
    // CONTAINMENT shape (exactly the selected server), not the command count.
    const { status, body } = await httpGet(baseUrl + '/run?format=json&sites=TEST001&servers=T1&commands=get_server_stats');
    expect(status).toBe(200);
    const lines = serverLibRef.parseNDJSONWire(body);
    expect(lines).toHaveLength(1);
    expect(lines[0].server.name).toBe('T1');
    expect(lines[0]._ssh_status).toBe(false); // 127.0.0.1:1 refuses — loopback only, no real fleet
  }, 20000);

  test('GET /run?format=json&commandName=if returns 400 selection.unknown_command (reserved words never execute — fail closed)', async () => {
    const { status, body } = await httpGet(baseUrl + '/run?format=json&commandName=if');
    expect(status).toBe(400);
    const json = JSON.parse(body);
    expect(json.reason).toBe('selection.unknown_command');
  }, 20000);

  test('GET /run with a URL longer than maxParamBytes returns 400 selection.too_large', async () => {
    const long = 'x'.repeat(4500);
    const { status, body } = await httpGet(`${baseUrl}/run?format=json&commands=${long}`);
    expect(status).toBe(400);
    const json = JSON.parse(body);
    expect(json.reason).toBe('selection.too_large');
  }, 20000);
});

describe('run-selection /run endpoint (R4-b, happy paths — mock mode, 2-site fixture)', () => {
  let mod;
  let runServer;
  let runPort;
  let savedEnv;
  let prevServersJsonContent;

  // 2-site fixture on loopback only. get_server_stats is allowed everywhere;
  // multi_cmd_demo only on site RUN-A / server WA; get_pw_expiry_dates
  // nowhere → those pairs stream skip envelopes, no SSH attempted.
  const runTopology = {
    allowed_commands: ['get_server_stats', 'multi_cmd_demo'],
    sites: [
      {
        site: { name: 'Run Site A', id: 'RUN-A', timezone: 'UTC' },
        allowed_commands: ['get_server_stats', 'multi_cmd_demo'],
        servers: [
          { name: 'WA', host: '127.0.0.1', port: 22, user: 'm', password: 'm', platform: 'windows', allowed_commands: ['get_server_stats', 'multi_cmd_demo'] },
          { name: 'LA', host: '127.0.0.1', port: 22, user: 'm', password: 'm', platform: 'linux', allowed_commands: ['get_server_stats'] }
        ]
      },
      {
        site: { name: 'Run Site B', id: 'RUN-B', timezone: 'UTC' },
        allowed_commands: ['get_server_stats'],
        servers: [
          { name: 'WB', host: '127.0.0.1', port: 22, user: 'm', password: 'm', platform: 'windows', allowed_commands: ['get_server_stats'] }
        ]
      }
    ]
  };

  async function getRun(p) {
    const res = await fetch(`http://127.0.0.1:${runPort}${p}`);
    return { status: res.status, headers: res.headers, body: await res.text() };
  }

  beforeAll(async () => {
    savedEnv = {
      MOCK_MODE: process.env.MOCK_MODE,
      MOCK_LATENCY_MS: process.env.MOCK_LATENCY_MS,
      RESULTS_DIR: process.env.RESULTS_DIR
    };
    process.env.MOCK_MODE = '1';
    process.env.MOCK_LATENCY_MS = '0';
    process.env.RESULTS_DIR = path.join(__dirname, '..', 'results-run-tmp');
    if (fs.existsSync(process.env.RESULTS_DIR)) fs.rmSync(process.env.RESULTS_DIR, { recursive: true, force: true });

    // Back up whatever servers.json currently holds (the outer suite's fixture)
    prevServersJsonContent = fs.existsSync(serversJsonPath)
      ? fs.readFileSync(serversJsonPath, 'utf8') : null;
    fs.writeFileSync(serversJsonPath, JSON.stringify(runTopology, null, 2), 'utf8');

    jest.resetModules();
    mod = require('../server.js');
    runServer = http.createServer(mod.app);
    await new Promise(resolve => runServer.listen(0, '127.0.0.1', resolve));
    runPort = runServer.address().port;
  });

  afterAll(async () => {
    await new Promise(resolve => runServer.close(resolve));
    if (prevServersJsonContent !== null) fs.writeFileSync(serversJsonPath, prevServersJsonContent, 'utf8');
    if (fs.existsSync(process.env.RESULTS_DIR)) fs.rmSync(process.env.RESULTS_DIR, { recursive: true, force: true });
    if (savedEnv.MOCK_MODE === undefined) delete process.env.MOCK_MODE; else process.env.MOCK_MODE = savedEnv.MOCK_MODE;
    if (savedEnv.MOCK_LATENCY_MS === undefined) delete process.env.MOCK_LATENCY_MS; else process.env.MOCK_LATENCY_MS = savedEnv.MOCK_LATENCY_MS;
    if (savedEnv.RESULTS_DIR === undefined) delete process.env.RESULTS_DIR; else process.env.RESULTS_DIR = savedEnv.RESULTS_DIR;
  });

  test('happy path: empty selection = 3 servers × 3 configured commands → one NDJSON line per pair', async () => {
    const { status, headers, body } = await getRun('/run?format=json');
    expect(status).toBe(200);
    expect(headers.get('content-type')).toBe('application/json; charset=utf-8');
    const lines = serverLibRef.parseNDJSONWire(body);
    expect(lines).toHaveLength(9); // 3 servers × 3 commands
    const skipped = lines.filter(l => l._skipped === true);
    const executed = lines.filter(l => l._skipped !== true);
    // get_pw_expiry_dates is allowed nowhere (3 skips); multi_cmd_demo is
    // allowed only on WA (2 more skips) → 4 executed, 5 skipped
    expect(executed).toHaveLength(4);
    expect(skipped).toHaveLength(5);
    for (const l of skipped) {
      expect(l._ssh_status).toBe(false);
      expect(l._skip_reason).toBe('not_allowed');
      expect(l._ssh_error).toBe('Command not authorized on this server');
      expect(l.json_response).toBeNull();
    }
    // server-major plan: each server contributes one pair per command; the
    // wire order follows completion (connection queue), so compare as a set.
    const triples = lines.map(l => `${l.server.name}|${l.commandName}|${l._skipped === true}`).sort();
    expect(triples).toEqual([
      'LA|get_pw_expiry_dates|true', 'LA|multi_cmd_demo|true', 'LA|get_server_stats|false',
      'WA|get_pw_expiry_dates|true', 'WA|multi_cmd_demo|false', 'WA|get_server_stats|false',
      'WB|get_pw_expiry_dates|true', 'WB|multi_cmd_demo|true', 'WB|get_server_stats|false'
    ].sort());
  }, 20000);

  test('commands=single → exactly one line per selected server, none skipped', async () => {
    const { status, body } = await getRun('/run?format=json&commands=get_server_stats');
    expect(status).toBe(200);
    const lines = serverLibRef.parseNDJSONWire(body);
    expect(lines).toHaveLength(3); // 1 line per server
    expect(lines.every(l => l.commandName === 'get_server_stats')).toBe(true);
    expect(lines.every(l => l._skipped !== true)).toBe(true);
    expect(lines.map(l => l.server.name).sort()).toEqual(['LA', 'WA', 'WB']);
  }, 20000);

  test('sites=X selects the whole site; mixed allowed/skipped pairs stream in plan order', async () => {
    const { status, body } = await getRun('/run?format=json&sites=RUN-A&commands=get_server_stats,multi_cmd_demo');
    expect(status).toBe(200);
    const lines = serverLibRef.parseNDJSONWire(body);
    expect(lines).toHaveLength(4);
    // completion-ordered wire → compare as a set: LA loses multi_cmd_demo
    const triples = lines.map(l => `${l.server.name}|${l.commandName}|${l._skipped === true}`).sort();
    expect(triples).toEqual([
      'LA|get_server_stats|false',
      'LA|multi_cmd_demo|true',
      'WA|get_server_stats|false',
      'WA|multi_cmd_demo|false'
    ].sort());
  }, 20000);

  test('numeric site index is tolerated as a legacy alias (sites=0 → RUN-A)', async () => {
    const { status, body } = await getRun('/run?format=json&sites=0&commands=get_server_stats');
    expect(status).toBe(200);
    const lines = serverLibRef.parseNDJSONWire(body);
    expect(lines.map(l => l.server.name).sort()).toEqual(['LA', 'WA']);
  }, 20000);

  test('POST /run with a JSON body mirrors the GET happy path', async () => {
    const res = await fetch(`http://127.0.0.1:${runPort}/run?format=json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ commands: ['get_server_stats'] })
    });
    expect(res.status).toBe(200);
    const lines = serverLibRef.parseNDJSONWire(await res.text());
    expect(lines).toHaveLength(3);
    expect(lines.every(l => l.commandName === 'get_server_stats')).toBe(true);
  }, 20000);

  test('POST /run accepts array facets and mirrors the sites+commands combo', async () => {
    const res = await fetch(`http://127.0.0.1:${runPort}/run?format=json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sites: ['RUN-A'], commands: ['get_server_stats', 'multi_cmd_demo'] })
    });
    expect(res.status).toBe(200);
    const lines = serverLibRef.parseNDJSONWire(await res.text());
    expect(lines).toHaveLength(4);
    expect(lines.filter(l => l._skipped === true)).toHaveLength(1);
  }, 20000);

  test('POST /run without ?format=json returns 400 like GET', async () => {
    const res = await fetch(`http://127.0.0.1:${runPort}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ commands: ['get_server_stats'] })
    });
    expect(res.status).toBe(400);
    expect((await res.json()).success).toBe(false);
  }, 20000);

  // ── R4-b-2 (Round-5) containment pins — 2-site topology ─────────────────
  // The old `sites+servers → 400 mutually_exclusive` pin FLIPPED (see the
  // failure-paths describe above). It moved HERE because the non-contained
  // case needs a second site: RUN-B/WB ∉ sites=[RUN-A] → fails at PLANNING
  // with the frozen sites_not_covering contract (no SSH, no stream — mock
  // mode regardless). The old combo is contained, so the success-side pin
  // below locks the flip from the other direction.
  test('FLIP-400: sites=RUN-A&servers=WB → 400 selection.sites_not_covering (WB lives on RUN-B)', async () => {
    const { status, body } = await getRun('/run?format=json&sites=RUN-A&servers=WB');
    expect(status).toBe(400);
    const json = JSON.parse(body);
    expect(json.success).toBe(false);
    expect(json.reason).toBe('selection.sites_not_covering');
    expect(json.message).toBe(
      "Server(s) not on a selected site: WB — servers must be a subset of the selected sites' servers"
    );
    // Frozen details shape: uncovered specs + selected sites + resolved-ok pairs (none here).
    expect(json.details).toEqual({ servers: ['WB'], sites: ['RUN-A'], covered: [] });
  }, 20000);

  test('FLIP-400 (qualified spec): sites=RUN-A&servers=RUN-B/WB → 400, qualifying form preserved in message/details', async () => {
    const { status, body } = await getRun('/run?format=json&sites=RUN-A&servers=RUN-B/WB');
    expect(status).toBe(400);
    const json = JSON.parse(body);
    expect(json.reason).toBe('selection.sites_not_covering');
    expect(json.message).toBe(
      "Server(s) not on a selected site: RUN-B/WB — servers must be a subset of the selected sites' servers"
    );
    expect(json.details).toEqual({ servers: ['RUN-B/WB'], sites: ['RUN-A'], covered: [] });
  }, 20000);

  test('FLIP-400 (mixed): sites=RUN-A&servers=WA,WB → 400; covered carries the resolved-ok pair, servers the uncovered specs', async () => {
    const { status, body } = await getRun('/run?format=json&sites=RUN-A&servers=WA,WB');
    expect(status).toBe(400);
    const json = JSON.parse(body);
    expect(json.reason).toBe('selection.sites_not_covering');
    expect(json.message).toBe(
      "Server(s) not on a selected site: WB — servers must be a subset of the selected sites' servers"
    );
    expect(json.details).toEqual({ servers: ['WB'], sites: ['RUN-A'], covered: [['RUN-A', 'WA']] });
  }, 20000);

  test('CONTAINED combo plans + streams: sites=RUN-A&servers=WA → 200, exactly the intersection executes', async () => {
    const { status, body } = await getRun('/run?format=json&sites=RUN-A&servers=WA&commands=get_server_stats');
    expect(status).toBe(200);
    const lines = serverLibRef.parseNDJSONWire(body);
    // sites=RUN-A ∩ servers=WA = {WA} × 1 command → one envelope, WA only (LA excluded).
    expect(lines).toHaveLength(1);
    expect(lines[0].server.name).toBe('WA');
    expect(lines[0]._skipped).not.toBe(true);
  }, 20000);
});
