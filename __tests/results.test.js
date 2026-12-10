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

  resultsDirExisted = fs.existsSync(RESULTS_DIR);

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
});