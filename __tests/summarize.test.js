'use strict';

/**
 * Tests for the ?summarize={true|false} feature.
 *
 * summarize=true: results are aggregated into a grouped structure
 *   { [commandName]: { [platform]: { json_response: { [host]: { name, json_response, _ssh_status, _ssh_error } } } } }
 * and emitted as INCREMENTAL snapshots (each NDJSON line = full aggregate so far),
 * batched by a configurable time window (SUMMARIZE_WINDOW_MS).
 *
 * summarize=false (default): unchanged — one NDJSON line per server result.
 */

const fs = require('fs');
const path = require('path');
const http = require('http');

const PROJECT_ROOT = path.join(__dirname, '..');
const SERVERS_JSON = path.join(PROJECT_ROOT, 'servers.json');

// ── Unit tests: createSummarizeWriter timing + grouping ─────────────────────

describe('createSummarizeWriter (unit)', () => {
  let serverMod;
  let savedEnv;

  function makeRes() {
    const writes = [];
    let ended = false;
    return {
      writes,
      get ended() { return ended; },
      write(s) { writes.push(s); },
      end() { ended = true; },
    };
  }

  function mkResult(name, host, platform, ok = true) {
    return {
      _ssh_status: ok,
      _ssh_error: ok ? null : 'boom',
      server: { host, port: 22, user: 'u', name, platform, site: 'TestSite' },
      command_list: ['get_server_stats'],
      json_response: ok ? { metric: name } : null,
      commandName: 'get_server_stats',
    };
  }

  beforeAll(() => {
    savedEnv = { MODE: process.env.MOCK_MODE, WIN: process.env.SUMMARIZE_WINDOW_MS };
    process.env.MOCK_MODE = '0';
    jest.resetModules();
    serverMod = require(path.join(PROJECT_ROOT, 'server.js'));
    jest.useFakeTimers();
  });

  afterAll(() => {
    jest.useRealTimers();
    if (savedEnv.MODE === undefined) delete process.env.MOCK_MODE; else process.env.MOCK_MODE = savedEnv.MODE;
    if (savedEnv.WIN === undefined) delete process.env.SUMMARIZE_WINDOW_MS; else process.env.SUMMARIZE_WINDOW_MS = savedEnv.WIN;
  });

  test('results within the window are batched into a single snapshot', () => {
    const res = makeRes();
    // totalExpected=3 so feeding only 2 does NOT trigger the immediate final flush;
    // the two results must instead be held until the 100ms window elapses.
    const writer = serverMod.createSummarizeWriter(res, 100, 3);
    writer(mkResult('A', '10.0.0.1', 'linux'));
    writer(mkResult('B', '10.0.0.2', 'linux'));
    // window not elapsed yet → nothing emitted
    expect(res.writes.length).toBe(0);
    jest.advanceTimersByTime(100);
    // one snapshot containing both (the 3rd is still pending)
    expect(res.writes.length).toBe(1);
    const agg = JSON.parse(res.writes[0]);
    // command → platform → host; 'metric' is the key inside json_response
    expect(Object.keys(agg)).toEqual(['get_server_stats']);
    expect(Object.keys(agg.get_server_stats)).toEqual(['linux']);
    expect(Object.keys(agg.get_server_stats.linux).sort()).toEqual(['10.0.0.1', '10.0.0.2']);
    expect(agg.get_server_stats.linux['10.0.0.1'].json_response).toEqual({ metric: 'A' });
    expect(agg.get_server_stats.linux['10.0.0.2'].json_response).toEqual({ metric: 'B' });
    expect(res.ended).toBe(false); // writer must not end the response
  });

  test('results in separate windows produce cumulative (incremental) snapshots', () => {
    const res = makeRes();
    const writer = serverMod.createSummarizeWriter(res, 50, 3);
    writer(mkResult('A', '10.0.0.1', 'linux'));
    jest.advanceTimersByTime(50); // flush window 1
    writer(mkResult('B', '10.0.0.2', 'linux'));
    jest.advanceTimersByTime(50); // flush window 2
    writer(mkResult('C', '10.0.0.3', 'linux')); // 3rd = total → immediate final flush
    expect(res.writes.length).toBe(3);
    // each snapshot is cumulative (count hosts under linux)
    const counts = res.writes.map(w => {
      const agg = JSON.parse(w);
      return Object.keys(agg.get_server_stats.linux).length;
    });
    expect(counts).toEqual([1, 2, 3]);
    // final snapshot has everything
    const final = JSON.parse(res.writes[2]);
    expect(Object.keys(final.get_server_stats.linux).sort()).toEqual(['10.0.0.1', '10.0.0.2', '10.0.0.3']);
  });

  test('grouping structure: command → platform → host → {site, _ssh_status, _ssh_error, json_response: {metric: value}}', () => {
    const res = makeRes();
    const writer = serverMod.createSummarizeWriter(res, 100, 1);
    writer(mkResult('WINX', '10.0.0.30', 'windows'));
    jest.advanceTimersByTime(100);
    const agg = JSON.parse(res.writes[0]);
    expect(Object.keys(agg)).toEqual(['get_server_stats']);
    expect(agg.get_server_stats.windows['10.0.0.30']).toEqual({
      site: 'TestSite',
      _ssh_status: true,
      _ssh_error: null,
      json_response: { metric: 'WINX' },
    });
  });

  test('error results are captured with _ssh_error', () => {
    const res = makeRes();
    const writer = serverMod.createSummarizeWriter(res, 100, 1);
    writer(mkResult('LINX', '10.0.0.9', 'linux', false));
    jest.advanceTimersByTime(100);
    const agg = JSON.parse(res.writes[0]);
    // no usable metrics → '_error' metric key holds the reason under the host
    const lin = agg.get_server_stats.linux['10.0.0.9'];
    expect(lin).toBeDefined();
    expect(lin._ssh_error).toBe('boom');
    expect(lin.json_response._error).toBe('boom');
  });

  test('the final result flushes synchronously (no leftover window wait)', () => {
    const res = makeRes();
    const writer = serverMod.createSummarizeWriter(res, 1000, 2);
    writer(mkResult('A', '10.0.0.1', 'linux'));
    // window is 1000ms; second result is the final one → should flush immediately
    writer(mkResult('B', '10.0.0.2', 'linux'));
    expect(res.writes.length).toBe(1); // flushed without waiting 1000ms
    const agg = JSON.parse(res.writes[0]);
    expect(Object.keys(agg.get_server_stats.linux)).toHaveLength(2);
    expect(agg.get_server_stats.linux['10.0.0.1'].json_response).toEqual({ metric: 'A' });
  });
});

// ── Integration tests: endpoints honor ?summarize ───────────────────────────

describe('endpoints with ?summarize (integration, mock mode)', () => {
  let serverMod;
  let server;
  let port;
  let savedEnv;
  let serversJsonExisted, serversJsonOriginal;

  const topology = {
    allowed_commands: ['get_server_stats', 'multi_cmd_demo'],
    sites: [{
      site: { name: 'Sum Site', id: 'SUM-1', timezone: 'UTC' },
      allowed_commands: ['get_server_stats', 'multi_cmd_demo'],
      servers: [
        { name: 'WIN-A', host: '10.0.0.20', port: 22, user: 'm', password: 'm', platform: 'windows', allowed_commands: ['get_server_stats', 'multi_cmd_demo'] },
        { name: 'LIN-B', host: '10.0.0.21', port: 22, user: 'm', password: 'm', platform: 'linux', allowed_commands: ['get_server_stats', 'multi_cmd_demo'] },
      ],
    }],
  };

  function get(p) {
    return new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: p }, (r) => {
        let data = '';
        r.on('data', (c) => (data += c));
        r.on('end', () => resolve({ status: r.statusCode, body: data }));
      }).on('error', reject);
    });
  }

  beforeAll((done) => {
    savedEnv = { MODE: process.env.MOCK_MODE, LAT: process.env.MOCK_LATENCY_MS, WIN: process.env.SUMMARIZE_WINDOW_MS };
    process.env.MOCK_MODE = '1';
    process.env.MOCK_LATENCY_MS = '0';
    process.env.SUMMARIZE_WINDOW_MS = '30';

    serversJsonExisted = fs.existsSync(SERVERS_JSON);
    if (serversJsonExisted) serversJsonOriginal = fs.readFileSync(SERVERS_JSON, 'utf8');
    fs.writeFileSync(SERVERS_JSON, JSON.stringify(topology, null, 2));

    jest.resetModules();
    serverMod = require(path.join(PROJECT_ROOT, 'server.js'));
    server = http.createServer(serverMod.app);
    server.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      done();
    });
  });

  afterAll((done) => {
    server.close(() => {
      fs.unlinkSync(SERVERS_JSON);
      if (serversJsonExisted) fs.writeFileSync(SERVERS_JSON, serversJsonOriginal);
      if (savedEnv.MODE === undefined) delete process.env.MOCK_MODE; else process.env.MOCK_MODE = savedEnv.MODE;
      if (savedEnv.LAT === undefined) delete process.env.MOCK_LATENCY_MS; else process.env.MOCK_LATENCY_MS = savedEnv.LAT;
      if (savedEnv.WIN === undefined) delete process.env.SUMMARIZE_WINDOW_MS; else process.env.SUMMARIZE_WINDOW_MS = savedEnv.WIN;
      done();
    });
  });

  test('summarize=false → one NDJSON line per server (unchanged behavior)', async () => {
    const { status, body } = await get('/sites?format=json&commandName=get_server_stats&summarize=false');
    expect(status).toBe(200);
    const lines = body.split('\n').filter(Boolean);
    expect(lines).toHaveLength(2); // 2 servers, one line each
    const objs = lines.map(JSON.parse);
    // per-server shape (not aggregated): each has a top-level server field
    expect(objs.every((o) => o.server && o.commandName === 'get_server_stats')).toBe(true);
    expect(objs.map((o) => o.server.name).sort()).toEqual(['LIN-B', 'WIN-A']);
  });

  test('summarize=true → aggregated, grouped by command→platform→host', async () => {
    const { status, body } = await get('/sites?format=json&commandName=get_server_stats&summarize=true');
    expect(status).toBe(200);
    const lines = body.split('\n').filter(Boolean);
    expect(lines.length).toBeGreaterThanOrEqual(1);
    const final = JSON.parse(lines[lines.length - 1]); // last = complete aggregate

    // outer key is the command (get_server_stats), NOT a metric
    expect(Object.keys(final)).toEqual(['get_server_stats']);
    const cmd = final.get_server_stats;
    // platforms present
    expect(Object.keys(cmd).sort()).toEqual(['linux', 'windows']);

    // nested: platform → host → { site, _ssh_status, _ssh_error, json_response }
    const win = cmd.windows['10.0.0.20'];
    expect(win).toEqual({
      site: expect.any(String),
      _ssh_status: true,
      _ssh_error: null,
      json_response: expect.any(Object)
    });
    expect(win.json_response).toHaveProperty('CPU Usage (%)');

    const lin = cmd.linux['10.0.0.21'];
    expect(lin._ssh_status).toBe(true);
    expect(lin.json_response).toHaveProperty('CPU Usage (%)');

    // leaves carry a site string + usable metrics + a platform-specific host group
    for (const platform of Object.keys(cmd)) {
      for (const host of Object.keys(cmd[platform])) {
        const leaf = cmd[platform][host];
        expect(typeof leaf.site).toBe('string');
        expect(leaf._ssh_status).toBe(true);
        expect(leaf.json_response).toHaveProperty('CPU Usage (%)');
      }
    }
  });

  test('summarize omitted (default) behaves like summarize=false', async () => {
    const { body } = await get('/sites?format=json&commandName=get_server_stats');
    const lines = body.split('\n').filter(Boolean);
    expect(lines).toHaveLength(2);
    expect(lines.map(JSON.parse).every((o) => o.server)).toBe(true); // per-server, not aggregated
  });

  test('single-server endpoint honors summarize=true grouping', async () => {
    const { status, body } = await get('/sites/site/SUM-1/servers/LIN-B?format=json&commandName=get_server_stats&summarize=true');
    expect(status).toBe(200);
    const lines = body.split('\n').filter(Boolean);
    const final = JSON.parse(lines[lines.length - 1]);
    // grouped by command → platform → host → { site, json_response, ... }
    const leaf = final.get_server_stats.linux['10.0.0.21'];
    expect(leaf).toBeDefined();
    expect(leaf._ssh_status).toBe(true);
    expect(typeof leaf.site).toBe('string');
    expect(leaf.json_response).toHaveProperty('CPU Usage (%)');
  });

  test('/run summarize=true over 2 servers × 2 commands → snapshot lines with two top-level command keys', async () => {
    const { status, body } = await get('/run?format=json&commands=get_server_stats,multi_cmd_demo&summarize=true');
    expect(status).toBe(200);
    const lines = body.split('\n').filter(Boolean);
    expect(lines.length).toBeGreaterThanOrEqual(1);
    const final = JSON.parse(lines[lines.length - 1]); // last = complete aggregate
    // R4-b: one top-level key per planned command; both present (2×2 = 4 pairs)
    expect(Object.keys(final)).toEqual(['get_server_stats', 'multi_cmd_demo']);
    for (const cmd of Object.keys(final)) {
      expect(Object.keys(final[cmd]).sort()).toEqual(['linux', 'windows']);
      expect(Object.keys(final[cmd].windows)).toEqual(['10.0.0.20']);
      expect(Object.keys(final[cmd].linux)).toEqual(['10.0.0.21']);
      // mock mode: every pair of this command succeeds
      expect(final[cmd].windows['10.0.0.20']._ssh_status).toBe(true);
      expect(final[cmd].linux['10.0.0.21']._ssh_status).toBe(true);
    }
  });
});

