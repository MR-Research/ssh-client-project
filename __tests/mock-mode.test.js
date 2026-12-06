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

const errorsJson = JSON.parse(
  fs.readFileSync(path.join(PROJECT_ROOT, 'mock_data', 'errors.json'), 'utf8')
);

// Build lookup by id
const errorsById = {};
errorsJson.forEach(e => { errorsById[e.id] = e; });

// ── beforeAll / afterAll ─────────────────────────────────────────────────────
let savedMockMode, savedMockLatencyMs;
let serversJsonExists, serversJsonOriginalContent;
let httpServerInstance = null;

beforeAll(() => {
  savedMockMode = process.env.MOCK_MODE;
  savedMockLatencyMs = process.env.MOCK_LATENCY_MS;

  process.env.MOCK_MODE = '1';
  process.env.MOCK_LATENCY_MS = '0';

  // Backup servers.json so the built-in demo topology is used
  serversJsonExists = fs.existsSync(serversJsonPath);
  if (serversJsonExists) {
    serversJsonOriginalContent = fs.readFileSync(serversJsonPath, 'utf8');
    fs.unlinkSync(serversJsonPath);
  }

  jest.resetModules();
  serverMod = require('../server.js');
});

afterAll(() => {
  // Close any http server opened by API-level tests
  if (httpServerInstance) {
    httpServerInstance.close();
    httpServerInstance = null;
  }

  // Restore servers.json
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

/**
 * Parse hex-framed NDJSON from the wire (or plain JSON lines from captureWriter).
 * Each frame: <hexlen>\r\n<json>\r\n
 */
function parseNDJSONWire(raw) {
  const results = [];
  const lines = raw.split('\n');
  let pendingContent = null;
  for (const line of lines) {
    if (line.includes('\r\n')) {
      // Handle cases where content came on the same line as hex header
      const parts = line.split('\r\n');
      for (const part of parts) {
        if (part.match(/^[0-9a-fA-F]+$/)) {
          // hex length — next line is content (or pendingContent already captured)
          continue;
        }
        if (part.trim()) {
          try { results.push(JSON.parse(part)); } catch (_) { /* skip */ }
        }
      }
    } else if (pendingContent !== null && line.trim()) {
      // This is the content line after a hex header
      try { results.push(JSON.parse(line)); } catch (_) { /* skip */ }
      pendingContent = null;
    } else if (line.trim().match(/^[0-9a-fA-F]+$/)) {
      // This is a standalone hex header line
      pendingContent = true;
    } else if (line.trim()) {
      // Plain JSON line (from captureWriter or trailing content)
      try { results.push(JSON.parse(line)); } catch (_) { /* skip */ }
    }
  }
  return results;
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
      const writer = captureWriter();
      const server = makeServer({
        platform: 'windows',
        name: 'ERR-WIN',
        host: '10.0.0.3',
        mock_error: 'err_ps1_get_server_stats_script_failure'
      });
      await serverMod.connectAndExecute(
        server, commandEntry, writer.writeNDJSON,
        'get_server_stats', commandList
      );
      expect(writer.chunks.length).toBe(1);
      const chunk = JSON.parse(writer.chunks[0]);
      expect(chunk._ssh_status).toBe(false);
      expect(chunk.json_response).toBeNull();
      expect(chunk._ssh_error).toBe(errorsById['err_ps1_get_server_stats_script_failure'].stderr);
    },
    20000
  );

  test(
    'error mock: bash command not found (127)',
    async () => {
      const writer = captureWriter();
      const server = makeServer({
        platform: 'linux',
        name: 'ERR-LIN-1',
        host: '10.0.0.4',
        mock_error: 'err_bash_get_server_stats_command_not_found'
      });
      await serverMod.connectAndExecute(
        server, commandEntry, writer.writeNDJSON,
        'get_server_stats', commandList
      );
      expect(writer.chunks.length).toBe(1);
      const chunk = JSON.parse(writer.chunks[0]);
      expect(chunk._ssh_status).toBe(false);
      expect(chunk.json_response).toBeNull();
      expect(chunk._ssh_error).toBe(errorsById['err_bash_get_server_stats_command_not_found'].stderr);
    },
    20000
  );

  test(
    'error mock: bash permission denied',
    async () => {
      const writer = captureWriter();
      const server = makeServer({
        platform: 'linux',
        name: 'ERR-LIN-2',
        host: '10.0.0.5',
        mock_error: 'err_bash_get_server_stats_permission_denied'
      });
      await serverMod.connectAndExecute(
        server, commandEntry, writer.writeNDJSON,
        'get_server_stats', commandList
      );
      expect(writer.chunks.length).toBe(1);
      const chunk = JSON.parse(writer.chunks[0]);
      expect(chunk._ssh_status).toBe(false);
      expect(chunk.json_response).toBeNull();
      expect(chunk._ssh_error).toBe(errorsById['err_bash_get_server_stats_permission_denied'].stderr);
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
describe('API-level (built-in demo topology)', () => {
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
      const res = await fetch(`http://127.0.0.1:${testPort}/sites?format=json`);
      expect(res.status).toBe(200);
      const raw = await res.text();
      const results = parseNDJSONWire(raw);

      // Built-in demo topology has 5 servers
      expect(results.length).toBe(5);

      const successServers = results.filter(r => r._ssh_status === true);
      const failServers = results.filter(r => r._ssh_status === false);
      expect(successServers.length).toBe(2);
      expect(failServers.length).toBe(3);

      // Success servers: WIN-MOCK-01 (windows, ps1 mock) and LIN-MOCK-01 (linux, bash mock)
      expect(successServers.map(r => r.server.name).sort()).toEqual(['LIN-MOCK-01', 'WIN-MOCK-01']);

      // The 3 failed servers' _ssh_error set should match the 3 errors.json stderrs
      const failStderrs = new Set(failServers.map(r => r._ssh_error));
      const expectedStderrs = new Set(errorsJson.map(e => e.stderr));
      expect(failStderrs.size).toBe(3);
      for (const s of expectedStderrs) {
        expect(failStderrs.has(s)).toBe(true);
      }

      // Every chunk: commandName === 'all', envelope keys intact
      for (const r of results) {
        expect(r.commandName).toBe('all');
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
