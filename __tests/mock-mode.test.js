const path = require('path');
const fs = require('fs');
const http = require('http');

jest.setTimeout(30000);

const PROJECT_ROOT = path.join(__dirname, '..');
const serversJsonPath = path.join(PROJECT_ROOT, 'servers.json');

// ── Fixture loading ──────────────────────────────────────────────────────────
const ps1MockRaw = fs.readFileSync(
  path.join(PROJECT_ROOT, 'mock_data', 'ps1', 'get_server_stats.json'),
  'utf8'
);
const ps1Mock = JSON.parse(ps1MockRaw);

const bashMockRaw = fs.readFileSync(
  path.join(PROJECT_ROOT, 'mock_data', 'bash', 'get_server_stats.json'),
  'utf8'
);
const bashMock = JSON.parse(bashMockRaw);

// ── beforeAll / afterAll ─────────────────────────────────────────────────────
let savedMockMode, savedMockLatencyMs;
let serversJsonExists, serversJsonOriginalContent;
let httpServerInstance = null;

beforeAll(() => {
  savedMockMode = process.env.MOCK_MODE;
  savedMockLatencyMs = process.env.MOCK_LATENCY_MS;

  process.env.MOCK_MODE = '1';
  process.env.MOCK_LATENCY_MS = '0';

  // Backup existing servers.json and write test fixture (2 sites, 5 mock servers)
  serversJsonExists = fs.existsSync(serversJsonPath);
  if (serversJsonExists) {
    serversJsonOriginalContent = fs.readFileSync(serversJsonPath, 'utf8');
  }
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
  fs.writeFileSync(serversJsonPath, JSON.stringify(testTopology, null, 2), 'utf8');

  jest.resetModules();
  serverMod = require('../server.js');
});

afterAll(() => {
  // Close any http server opened by API-level tests
  if (httpServerInstance) {
    httpServerInstance.close();
    httpServerInstance = null;
  }

  // Restore servers.json: remove test fixture, restore original if it existed
  fs.unlinkSync(serversJsonPath);
  if (serversJsonExists && serversJsonOriginalContent !== undefined) {
    fs.writeFileSync(serversJsonPath, serversJsonOriginalContent, 'utf8');
  }

  // Restore env vars
  if (savedMockMode === undefined) {
    delete process.env.MOCK_MODE;
  } else {
    process.env.MOCK_MODE = savedMockMode;
  }
  if (savedMockLatencyMs === undefined) {
    delete process.env.MOCK_LATENCY_MS;
  } else {
    process.env.MOCK_LATENCY_MS = savedMockLatencyMs;
  }
});

let serverMod;

// ── Helpers ──────────────────────────────────────────────────────────────────
function captureWriter() {
  const chunks = [];
  const writeNDJSON = (result) => {
    const line = JSON.stringify(result) + '\n';
    chunks.push(line);
  };
  return { writeNDJSON, chunks };
}

function makeServer(overrides = {}) {
  return {
    name: 'T',
    host: '127.0.0.1',
    port: 22,
    user: 'u',
    password: 'p',
    platform: 'linux',
    siteName: 'S',
    siteId: 'X',
    ...overrides
  };
}

const commandEntry = {
  name: 'get_server_stats',
  windows: 'get_server_stats',
  linux: 'get_server_stats'
};
const commandList = ['get_server_stats'];

// ── Unit tests (connectAndExecute in mock mode) ──────────────────────────────
describe('connectAndExecute mock-mode unit tests', () => {
  beforeEach(() => {
    jest.resetModules();
    serverMod = require('../server.js');
  });

  test(
    'windows success mock',
    async () => {
      const writer = captureWriter();
      const server = makeServer({ platform: 'windows', name: 'WIN-T', host: '10.0.0.1' });
      await serverMod.connectAndExecute(
        server, commandEntry, writer.writeNDJSON,
        'get_server_stats', commandList
      );
      expect(writer.chunks.length).toBe(1);
      const chunk = JSON.parse(writer.chunks[0]);
      expect(chunk._ssh_status).toBe(true);
      expect(chunk._ssh_error).toBeNull();
      expect(chunk.json_response).toEqual(ps1Mock);
      // Envelope keys exactly the expected set, sorted for compare
      expect(Object.keys(chunk).sort()).toEqual(
        ['_ssh_error', '_ssh_status', 'commandName', 'command_list', 'json_response', 'server']
      );
      expect(chunk.server.name).toBe('WIN-T');
    },
    20000
  );

  test(
    'linux success mock',
    async () => {
      const writer = captureWriter();
      const server = makeServer({ platform: 'linux', name: 'LIN-T', host: '10.0.0.2' });
      await serverMod.connectAndExecute(
        server, commandEntry, writer.writeNDJSON,
        'get_server_stats', commandList
      );
      expect(writer.chunks.length).toBe(1);
      const chunk = JSON.parse(writer.chunks[0]);
      expect(chunk._ssh_status).toBe(true);
      expect(chunk._ssh_error).toBeNull();
      expect(chunk.json_response).toEqual(bashMock);
    },
    20000
  );

  test(
    'error mock: ps1 script failure',
    async () => {
      const id = 'ps1_get_server_stats_err';
      const writer = captureWriter();
      const server = makeServer({
        platform: 'windows',
        name: 'ERR-WIN',
        host: '10.0.0.3',
        mock_error: id
      });
      await serverMod.connectAndExecute(
        server, commandEntry, writer.writeNDJSON,
        'get_server_stats', commandList
      );
      expect(writer.chunks.length).toBe(1);
      const chunk = JSON.parse(writer.chunks[0]);
      expect(chunk._ssh_status).toBe(false);
      expect(chunk.json_response).toBeNull();
      const expectedStderr = serverMod.getMockErrors().find(e => e.id === id).stderr;
      expect(chunk._ssh_error).toBe(expectedStderr);
    },
    20000
  );

  test(
    'error mock: bash permission denied (exitCode 1)',
    async () => {
      const id = 'bash_get_server_stats_err';
      const writer = captureWriter();
      const server = makeServer({
        platform: 'linux',
        name: 'ERR-LIN-1',
        host: '10.0.0.4',
        mock_error: id
      });
      await serverMod.connectAndExecute(
        server, commandEntry, writer.writeNDJSON,
        'get_server_stats', commandList
      );
      expect(writer.chunks.length).toBe(1);
      const chunk = JSON.parse(writer.chunks[0]);
      expect(chunk._ssh_status).toBe(false);
      expect(chunk.json_response).toBeNull();
      const expectedStderr = serverMod.getMockErrors().find(e => e.id === id).stderr;
      expect(chunk._ssh_error).toBe(expectedStderr);
    },
    20000
  );

  test(
    'error mock: bash command not found (exitCode 127)',
    async () => {
      const id = 'bash_get_server_stats_err_127';
      const writer = captureWriter();
      const server = makeServer({
        platform: 'linux',
        name: 'ERR-LIN-2',
        host: '10.0.0.5',
        mock_error: id
      });
      await serverMod.connectAndExecute(
        server, commandEntry, writer.writeNDJSON,
        'get_server_stats', commandList
      );
      expect(writer.chunks.length).toBe(1);
      const chunk = JSON.parse(writer.chunks[0]);
      expect(chunk._ssh_status).toBe(false);
      expect(chunk.json_response).toBeNull();
      const expectedStderr = serverMod.getMockErrors().find(e => e.id === id).stderr;
      expect(chunk._ssh_error).toBe(expectedStderr);
    },
    20000
  );

  test(
    'unknown mock data → No output received',
    async () => {
      const writer = captureWriter();
      const server = makeServer({ platform: 'linux', name: 'UNK-SVR', host: '10.0.0.6' });
      const unknownCmd = { name: 'no_such_command', windows: 'echo 1', linux: 'echo 1' };
      await serverMod.connectAndExecute(
        server, unknownCmd, writer.writeNDJSON,
        'no_such_command', ['echo 1']
      );
      expect(writer.chunks.length).toBe(1);
      const chunk = JSON.parse(writer.chunks[0]);
      expect(chunk._ssh_error).toBe('No output received');
      expect(chunk._ssh_status).toBe(false);
    },
    20000
  );
});

// ── State / lifecycle ────────────────────────────────────────────────────────
describe('state and lifecycle', () => {
  test(
    'getState returns mockMode',
    () => {
      jest.resetModules();
      const mod = require('../server.js');
      expect(mod.getState().mockMode).toBe(true);
    },
    20000
  );

  test(
    'activeConnections returns to 0 after mock runs',
    async () => {
      jest.resetModules();
      const mod = require('../server.js');
      expect(mod.getState().mockMode).toBe(true);

      const writer = captureWriter();
      const server = makeServer({ platform: 'windows', name: 'LIFE-WIN', host: '10.0.0.7' });
      await mod.connectAndExecute(
        server, commandEntry, writer.writeNDJSON,
        'get_server_stats', commandList
      );

      // After resolution, activeConnections should be back to 0
      expect(mod.getState().activeConnections).toBe(0);
    },
    20000
  );
});

// ── API-level tests (built-in demo topology) ─────────────────────────────────
describe('API-level (test fixture topology)', () => {
  let testPort;

  beforeAll((done) => {
    // Fresh require — the serverMod from beforeAll is already loaded with mockMode,
    // but we need a fresh server instance for the HTTP test
    jest.resetModules();
    const mod = require('../server.js');
    httpServerInstance = http.createServer(mod.app);
    httpServerInstance.listen(0, '127.0.0.1', () => {
      testPort = httpServerInstance.address().port;
      done();
    });
  });

  afterAll(() => {
    // afterAll of the parent suite handles closing
  });

  test(
    'GET /sites?format=json streams all 5 mock servers',
    async () => {
      // Scoped to get_server_stats: the fixture servers' allowed_commands
      // don't include multi_cmd_demo, and commandName=all would add
      // per-server "not authorized" error chunks for it.
      const res = await fetch(`http://127.0.0.1:${testPort}/sites?format=json&commandName=get_server_stats`);
      expect(res.status).toBe(200);
      const raw = await res.text();
      const results = serverMod.parseNDJSONWire(raw);

      // Built-in demo topology has 5 servers
      expect(results.length).toBe(5);

      const successServers = results.filter(r => r._ssh_status === true);
      const failServers = results.filter(r => r._ssh_status === false);
      expect(successServers.length).toBe(2);
      expect(failServers.length).toBe(3);

      // Success servers: WIN-MOCK-01 (windows, ps1 mock) and LIN-MOCK-01 (linux, bash mock)
      expect(successServers.map(r => r.server.name).sort()).toEqual(['LIN-MOCK-01', 'WIN-MOCK-01']);

      // The 3 failed servers' _ssh_error set should match the 3 errors stderrs
      const failStderrs = new Set(failServers.map(r => r._ssh_error));
      const expectedStderrs = new Set(serverMod.getMockErrors().map(e => e.stderr));
      expect(failStderrs.size).toBe(3);
      for (const s of expectedStderrs) {
        expect(failStderrs.has(s)).toBe(true);
      }

      // Every chunk: commandName is the specific command, envelope keys intact
      for (const r of results) {
        expect(r.commandName).toBe('get_server_stats');
        expect(r.command_list).toEqual(['get_server_stats']);
        expect(Object.keys(r).sort()).toEqual(
          ['_ssh_error', '_ssh_status', 'commandName', 'command_list', 'json_response', 'server']
        );
      }
    },
    20000
  );

  test(
    'format rule still enforced in mock mode',
    async () => {
      const res = await fetch(`http://127.0.0.1:${testPort}/sites`);
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(body.message).toBeDefined();
    },
    20000
  );

  test(
    'reserved word still rejected',
    async () => {
      const res = await fetch(`http://127.0.0.1:${testPort}/sites?format=json&commandName=if`);
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(body.reason).toBe('reserved_word');
    },
    20000
  );
});

// ── /run selection (R4-b) over the mock fixture ─────────────────────────────
describe('/run selection endpoint (R4-b, mock mode)', () => {
  let mod;
  let runServer;
  let runPort;
  let savedResultsDir;

  beforeAll(async () => {
    savedResultsDir = process.env.RESULTS_DIR;
    process.env.RESULTS_DIR = path.join(PROJECT_ROOT, 'results-mockrun-tmp');
    if (fs.existsSync(process.env.RESULTS_DIR)) {
      fs.rmSync(process.env.RESULTS_DIR, { recursive: true, force: true });
    }
    jest.resetModules();
    mod = require('../server.js');
    runServer = http.createServer(mod.app);
    await new Promise(resolve => runServer.listen(0, '127.0.0.1', resolve));
    runPort = runServer.address().port;
  });

  afterAll(async () => {
    await new Promise(resolve => runServer.close(resolve));
    if (fs.existsSync(process.env.RESULTS_DIR)) {
      fs.rmSync(process.env.RESULTS_DIR, { recursive: true, force: true });
    }
    if (savedResultsDir === undefined) delete process.env.RESULTS_DIR;
    else process.env.RESULTS_DIR = savedResultsDir;
  });

  async function getRun(p) {
    const res = await fetch(`http://127.0.0.1:${runPort}${p}`);
    return { status: res.status, body: await res.text() };
  }

  test('multi-command run: one envelope per (server, command) pair — get_server_stats executes, multi_cmd_demo skips', async () => {
    const { status, body } = await getRun('/run?format=json&commands=get_server_stats,multi_cmd_demo');
    expect(status).toBe(200);
    const lines = mod.parseNDJSONWire(body);
    // 5 servers × 2 commands = 10 envelopes, server-major order
    expect(lines).toHaveLength(10);

    const gss = lines.filter(l => l.commandName === 'get_server_stats');
    const multi = lines.filter(l => l.commandName === 'multi_cmd_demo');
    expect(gss).toHaveLength(5);
    expect(multi).toHaveLength(5);

    // The fixture hierarchy allows only get_server_stats: every multi_cmd_demo
    // pair is a skip envelope (no SSH / no mock execution attempted for them).
    for (const l of multi) {
      expect(l._skipped).toBe(true);
      expect(l._skip_reason).toBe('not_allowed');
      expect(l._ssh_status).toBe(false);
      expect(l._ssh_error).toBe('Command not authorized on this server');
      expect(l.json_response).toBeNull();
      // additive markers only — the base envelope keeps its 6 pinned keys
      expect(Object.keys(l).sort()).toEqual([
        '_skip_reason', '_skipped', '_ssh_error', '_ssh_status',
        'commandName', 'command_list', 'json_response', 'server'
      ]);
    }
    // Executed pairs carry NO skip markers
    for (const l of gss) {
      expect(l._skipped).toBeUndefined();
      expect(l._skip_reason).toBeUndefined();
    }
    // 2 success mocks + 3 error mocks, per the fixture
    expect(gss.filter(l => l._ssh_status === true)).toHaveLength(2);
    expect(gss.filter(l => l._ssh_status === false)).toHaveLength(3);

    // Each server contributes exactly one gss envelope and one multi skip;
    // wire order follows the connection queue, so compare as a set.
    const triples = lines.map(l => `${l.server.name}|${l.commandName}|${l._skipped === true}`).sort();
    expect(triples).toEqual([
      'LIN-MOCK-01|get_server_stats|false', 'LIN-MOCK-01|multi_cmd_demo|true',
      'LIN-MOCK-02|get_server_stats|false', 'LIN-MOCK-02|multi_cmd_demo|true',
      'LIN-MOCK-03|get_server_stats|false', 'LIN-MOCK-03|multi_cmd_demo|true',
      'WIN-MOCK-01|get_server_stats|false', 'WIN-MOCK-01|multi_cmd_demo|true',
      'WIN-MOCK-02|get_server_stats|false', 'WIN-MOCK-02|multi_cmd_demo|true'
    ].sort());
  }, 20000);

  test('skipped pairs never open a connection: no leaked active clients after the run', () => {
    expect(mod.getState().activeConnections).toBe(0);
  });

  test('sites= selects every server of that site', async () => {
    const { status, body } = await getRun('/run?format=json&sites=MOCK-SITE-2&commands=get_server_stats');
    expect(status).toBe(200);
    const lines = mod.parseNDJSONWire(body);
    expect(lines.map(l => l.server.name)).toEqual(['WIN-MOCK-02', 'LIN-MOCK-02', 'LIN-MOCK-03']);
    expect(lines.every(l => l._skipped !== true)).toBe(true);
  }, 20000);
});
