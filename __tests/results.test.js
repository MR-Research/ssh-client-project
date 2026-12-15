const path = require('path');
const fs = require('fs');
const http = require('http');

jest.setTimeout(30000);

const PROJECT_ROOT = path.join(__dirname, '..');
const serversJsonPath = path.join(PROJECT_ROOT, 'servers.json');
const RESULTS_DIR = path.join(PROJECT_ROOT, 'results-test-tmp');

let serverMod = null;
let httpServerInstance = null;
let baseUrl = '';

function get(pathname) {
  return new Promise((resolve, reject) => {
    http.get(baseUrl + pathname, res => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', reject);
  });
}

let saved = {};
let serversJsonExists, serversJsonOriginalContent;
let resultsDirExisted;

beforeAll(async () => {
  saved = { ...process.env };

  process.env.MOCK_MODE = '1';
  process.env.MOCK_LATENCY_MS = '0';
  process.env.RESULTS_DIR = RESULTS_DIR;

  // Backup servers.json and write a fixture topology with GPS coords
  serversJsonExists = fs.existsSync(serversJsonPath);
  if (serversJsonExists) {
    serversJsonOriginalContent = fs.readFileSync(serversJsonPath, 'utf8');
  }
  const topology = {
    allowed_commands: ['get_server_stats'],
    sites: [
      {
        site: { name: 'Site Alpha', id: 'SITE-ALPHA', timezone: 'UTC', lat: 40.7, lon: -74.0 },
        allowed_commands: ['get_server_stats'],
        servers: [
          { name: 'WIN-R-01', host: '127.0.0.1', port: 22, user: 'mock', password: 'mock', platform: 'windows', allowed_commands: ['get_server_stats'] },
          { name: 'LIN-R-01', host: '127.0.0.2', port: 22, user: 'mock', password: 'mock', platform: 'linux', allowed_commands: ['get_server_stats'] }
        ]
      }
    ]
  };
  fs.writeFileSync(serversJsonPath, JSON.stringify(topology), 'utf8');

  // Always start from a clean shared results dir — a crashed/force-exited run
  // may leave stale run folders behind, and the first test asserts emptiness.
  if (fs.existsSync(RESULTS_DIR)) fs.rmSync(RESULTS_DIR, { recursive: true, force: true });
  resultsDirExisted = false;

  jest.resetModules();
  serverMod = require('../server.js');
  const resultsLib = require('../lib/results.js');

  await new Promise(resolve => {
    httpServerInstance = serverMod.app.listen(0, () => {
      const port = httpServerInstance.address().port;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise(resolve => { if (httpServerInstance) httpServerInstance.close(resolve); else resolve(); });

  // Restore environment + files
  if (serversJsonExists) fs.writeFileSync(serversJsonPath, serversJsonOriginalContent, 'utf8');
  else if (fs.existsSync(serversJsonPath)) fs.unlinkSync(serversJsonPath);
  if (!resultsDirExisted && fs.existsSync(RESULTS_DIR)) {
    fs.rmSync(RESULTS_DIR, { recursive: true, force: true });
  }
  for (const k of Object.keys(process.env)) delete process.env[k];
  Object.assign(process.env, saved);
});

describe('run recording during execution', () => {
  test('GET /results is empty before any run', async () => {
    const res = await get('/results');
    expect(res.status).toBe(200);
    const data = JSON.parse(res.body);
    expect(data.success).toBe(true);
    expect(data.runs).toEqual([]);
  });

  test('a mock run on /sites records all envelopes to the shared results dir', async () => {
    const res = await get('/sites?format=json&commandName=get_server_stats');
    expect(res.status).toBe(200);
    // 2 NDJSON lines for 2 servers
    const lines = res.body.split('\n').filter(l => l.trim());
    expect(lines.length).toBe(2);

    // Give the finish hook a tick
    await new Promise(r => setTimeout(r, 200));

    const list = JSON.parse((await get('/results')).body);
    expect(list.runs.length).toBe(1);
    const run = list.runs[0];
    expect(run.endpoint).toBe('/sites');
    expect(run.status).toBe('completed');
    expect(run.finishedAt).toBeTruthy();
    expect(run.expected).toBe(2);
    expect(run.received).toBe(2);
    expect(run.succeeded).toBe(2);
    expect(run.failed).toBe(0);
    expect(run.query.commandName).toBe('get_server_stats');
  });

  test('GET /results/:id returns manifest + parsed envelopes', async () => {
    const list = JSON.parse((await get('/results')).body);
    const id = list.runs[0].id;
    const res = await get(`/results/${id}`);
    expect(res.status).toBe(200);
    const data = JSON.parse(res.body);
    expect(data.success).toBe(true);
    expect(data.manifest.id).toBe(id);
    expect(data.results.length).toBe(2);
    data.results.forEach(env => {
      expect(env).toHaveProperty('_ssh_status');
      expect(env).toHaveProperty('server');
      expect(env.server).toHaveProperty('platform');
    });
    // raw file exists alongside manifest
    const dir = path.join(RESULTS_DIR, id);
    expect(fs.existsSync(path.join(dir, 'run-manifest.json'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'results.ndjson'))).toBe(true);
  });

  test('failed executions are recorded with failed counters', async () => {
    // mutate topology: make one server error in mock mode
    const topo = JSON.parse(fs.readFileSync(serversJsonPath, 'utf8'));
    topo.sites[0].servers[1].mock_error = 'bash_get_server_stats_err';
    fs.writeFileSync(serversJsonPath, JSON.stringify(topo), 'utf8');

    jest.resetModules();
    delete require.cache[require.resolve('../server.js')];
    serverMod = require('../server.js');

    await new Promise(resolve => {
      httpServerInstance = serverMod.app.listen(0, () => {
        baseUrl = `http://127.0.0.1:${httpServerInstance.address().port}`;
        resolve();
      });
    });

    const res = await get('/sites?format=json&commandName=get_server_stats');
    expect(res.status).toBe(200);
    await new Promise(r => setTimeout(r, 200));

    const list = JSON.parse((await get('/results')).body);
    expect(list.runs.length).toBe(2);
    const newest = list.runs[0]; // sorted newest first
    expect(newest.succeeded).toBe(1);
    expect(newest.failed).toBe(1);
  });
});

describe('read-only /results safety', () => {
  test('GET /results/:id with unknown id → 404 JSON', async () => {
    const res = await get('/results/2025-01-01T00-00-00-000Z-zzzz');
    expect(res.status).toBe(404);
    expect(JSON.parse(res.body).success).toBe(false);
  });

  test('path traversal in run id is rejected', async () => {
    const res = await get('/results/..' + encodeURIComponent('-') + '..-..');
    expect(res.status).toBe(404);
    expect(JSON.parse(res.body).success).toBe(false);
  });

  test('/results does not require ?format=json (read-only, like root)', async () => {
    const res = await get('/results');
    expect(res.status).toBe(200);
  });
});

describe('lib/results.js unit behavior', () => {
  test('RUN_ID_RE validates ids and rejects traversal', () => {
    const r = require('../lib/results.js');
    expect(r.RUN_ID_RE.test('2025-06-11T14-30-05-123Z-a3f2')).toBe(true);
    expect(r.RUN_ID_RE.test('../../etc')).toBe(false);
    expect(r.RUN_ID_RE.test('2025-06-11T14:30:05.123Z-a3f2')).toBe(false);
  });

  test('loadRun rejects invalid ids', () => {
    const r = require('../lib/results.js');
    expect(r.loadRun('../secret')).toBe(null);
    expect(r.loadRun('not-an-id')).toBe(null);
  });

  test('trackRun accepts an optional 5th meta param (selection/commandNames) without breaking the 4-arg form', () => {
    const r = require('../lib/results.js');
    const rec = r.startRun({
      endpoint: '/run',
      query: { format: 'json' },
      meta: {
        selection: { sites: ['S1'], servers: [], commands: ['stats'], commandsAreExplicit: true },
        commandNames: ['stats'],
        commandName: 'stats'
      }
    });
    rec.setExpected(2);
    rec.addSkipped({ server: 'X', siteId: 'S1', command: 'disk', reason: 'not_allowed' });
    rec.record({ _ssh_status: false, _ssh_error: 'Command not authorized on this server' });
    rec.record({ _ssh_status: true });
    rec.finish({ status: 'completed' });
    const loaded = r.loadRun(rec.id);
    expect(loaded.manifest.selection).toEqual({ sites: ['S1'], servers: [], commands: ['stats'], commandsAreExplicit: true });
    expect(loaded.manifest.query.commandNames).toEqual(['stats']);
    expect(loaded.manifest.query.commandName).toBe('stats');
    expect(loaded.manifest.expected).toBe(2);
    expect(loaded.manifest.received).toBe(2);
    expect(loaded.manifest.succeeded).toBe(1);
    expect(loaded.manifest.failed).toBe(1);
    expect(loaded.manifest.skipped).toBe(1);
    expect(loaded.manifest.skippedPairs).toEqual([{ server: 'X', siteId: 'S1', command: 'disk', reason: 'not_allowed' }]);
    expect(loaded.manifest.skippedPairsTruncated).toBe(false);
  });
});

describe('/run manifest selection + skipped counters (R4-b)', () => {
  test('a /run selection run records manifest.selection, query.commandNames and zeroed skipped counters', async () => {
    const res = await get('/run?format=json&sites=SITE-ALPHA&commands=get_server_stats');
    expect(res.status).toBe(200);
    const lines = res.body.split('\n').filter(l => l.trim());
    expect(lines.length).toBe(2); // both servers allow get_server_stats → no skips

    await new Promise(r => setTimeout(r, 200));
    const list = JSON.parse((await get('/results')).body);
    const run = list.runs[0]; // newest = this run
    expect(run.endpoint).toBe('/run');
    expect(run.status).toBe('completed');
    expect(run.expected).toBe(2);
    expect(run.received).toBe(2);
    expect(run.query.commandName).toBe('get_server_stats');
    expect(run.query.commandNames).toEqual(['get_server_stats']);
    expect(run.selection).toEqual({
      sites: ['SITE-ALPHA'],
      servers: [],
      commands: ['get_server_stats'],
      commandsAreExplicit: true
    });
    expect(run.skipped).toBe(0);
    expect(run.skippedPairs).toEqual([]);
    expect(run.skippedPairsTruncated).toBe(false);
  });
});

describe('/run skipped-pairs cap (60 servers, every pair not allowed)', () => {
  let mod;
  let runServer;
  let runBaseUrl;
  let backup;

  const getRun = (pathname) => new Promise((resolve, reject) => {
    http.get(runBaseUrl + pathname, res => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });

  beforeAll(async () => {
    // Swap in a 60-server fixture whose hierarchy allows ONLY multi_cmd_demo,
    // so a /run with commands=get_server_stats produces 60 skipped pairs
    // (> SKIPPED_PAIRS_CAP = 50) and zero real/mock executions.
    backup = fs.existsSync(serversJsonPath) ? fs.readFileSync(serversJsonPath, 'utf8') : null;
    const servers = [];
    for (let i = 0; i < 60; i++) {
      servers.push({
        name: `S${String(i).padStart(2, '0')}`,
        host: '127.0.0.1', port: 22, user: 'mock', password: 'mock',
        platform: i % 2 === 0 ? 'windows' : 'linux',
        allowed_commands: ['multi_cmd_demo']
      });
    }
    const topology = {
      allowed_commands: ['multi_cmd_demo'],
      sites: [{
        site: { name: 'Big Site', id: 'SITE-BIG', timezone: 'UTC' },
        allowed_commands: ['multi_cmd_demo'],
        servers
      }]
    };
    fs.writeFileSync(serversJsonPath, JSON.stringify(topology), 'utf8');

    jest.resetModules();
    mod = require('../server.js');
    await new Promise(resolve => {
      runServer = mod.app.listen(0, () => {
        runBaseUrl = `http://127.0.0.1:${runServer.address().port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise(resolve => { if (runServer) runServer.close(resolve); else resolve(); });
    if (backup !== null) fs.writeFileSync(serversJsonPath, backup, 'utf8');
    else if (fs.existsSync(serversJsonPath)) fs.unlinkSync(serversJsonPath);
  });

  test('manifest.skipped counts all 60 pairs; skippedPairs caps at 50 with truncated flag', async () => {
    const res = await getRun('/run?format=json&commands=get_server_stats');
    expect(res.status).toBe(200);
    const lines = res.body.split('\n').filter(l => l.trim()).map(JSON.parse);
    expect(lines).toHaveLength(60);
    // every envelope is a skip envelope (no SSH/mock execution attempted)
    expect(lines.every(l => l._skipped === true && l._skip_reason === 'not_allowed' && l.json_response === null)).toBe(true);

    await new Promise(r => setTimeout(r, 300));
    const list = JSON.parse((await get('/results')).body);
    const run = list.runs[0]; // newest = this run
    expect(run.endpoint).toBe('/run');
    expect(run.status).toBe('completed');
    expect(run.expected).toBe(60);
    expect(run.received).toBe(60);
    // KPI compat: skips count as failed too
    expect(run.succeeded).toBe(0);
    expect(run.failed).toBe(60);
    expect(run.skipped).toBe(60);
    expect(run.skippedPairs).toHaveLength(50); // capped
    expect(run.skippedPairsTruncated).toBe(true);
    expect(run.skippedPairs.every(p => p.reason === 'not_allowed' && p.command === 'get_server_stats')).toBe(true);
  }, 20000);
});

describe('/run abort mid-stream', () => {
  let mod;
  let runServer;
  let runPort;
  let backup;
  let savedLatency;

  const getRunResults = () => new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${runPort}/results`, res => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => resolve(JSON.parse(body)));
    }).on('error', reject);
  });

  beforeAll(async () => {
    savedLatency = process.env.MOCK_LATENCY_MS;
    // Slow the mock so the stream is still open when the client disconnects
    process.env.MOCK_LATENCY_MS = '400';
    backup = fs.existsSync(serversJsonPath) ? fs.readFileSync(serversJsonPath, 'utf8') : null;
    const servers = [];
    for (let i = 0; i < 12; i++) {
      servers.push({
        name: `ABRT${String(i).padStart(2, '0')}`,
        host: '127.0.0.1', port: 22, user: 'mock', password: 'mock',
        platform: i % 2 === 0 ? 'windows' : 'linux',
        allowed_commands: ['get_server_stats']
      });
    }
    const topology = {
      allowed_commands: ['get_server_stats'],
      sites: [{
        site: { name: 'Abort Site', id: 'SITE-ABRT', timezone: 'UTC' },
        allowed_commands: ['get_server_stats'],
        servers
      }]
    };
    fs.writeFileSync(serversJsonPath, JSON.stringify(topology), 'utf8');

    jest.resetModules();
    mod = require('../server.js');
    await new Promise(resolve => {
      runServer = mod.app.listen(0, () => {
        runPort = runServer.address().port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise(resolve => { if (runServer) runServer.close(resolve); else resolve(); });
    if (backup !== null) fs.writeFileSync(serversJsonPath, backup, 'utf8');
    else if (fs.existsSync(serversJsonPath)) fs.unlinkSync(serversJsonPath);
    if (savedLatency === undefined) delete process.env.MOCK_LATENCY_MS;
    else process.env.MOCK_LATENCY_MS = savedLatency;
  });

  test('client disconnect mid-stream finalizes the run with status "aborted"', async () => {
    const req = http.request({ host: '127.0.0.1', port: runPort, path: '/run?format=json' }, res => {
      // Destroy the client connection as soon as the first envelope lands —
      // the server must observe close-without-finish and finalize 'aborted'.
      res.once('data', () => {
        req.destroy();
        res.destroy();
      });
      res.on('data', () => {});
    });
    req.end();

    let run = null;
    for (let i = 0; i < 60; i++) {
      await new Promise(r => setTimeout(r, 100));
      const list = await getRunResults();
      const newest = list.runs[0];
      if (newest && newest.endpoint === '/run' && newest.status !== 'running') { run = newest; break; }
    }
    expect(run).not.toBeNull();
    expect(run.status).toBe('aborted');
    expect(run.finishedAt).toBeTruthy();
    expect(run.received).toBeLessThan(run.expected); // stopped mid-stream
  }, 20000);
});