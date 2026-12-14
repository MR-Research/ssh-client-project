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

  test('GET / exposes commandCharts with chart_type + fields per command from commands.json', async () => {
    const { status, body } = await httpGet(baseUrl + '/');
    expect(status).toBe(200);
    const json = JSON.parse(body);
    expect(json.commandCharts).toBeDefined();
    expect(typeof json.commandCharts).toBe('object');
    const VALID = new Set(['barplot', 'scatter', 'pie', 'calendar', '']);
    Object.values(json.commandCharts).forEach(schema => {
      expect(typeof schema).toBe('object');
      expect(VALID.has(schema.chart_type)).toBe(true);
      expect(typeof schema.fields).toBe('object');
    });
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

  test('SSH connections are properly closed after a request', async () => {
    // A previous request (test 4) should have triggered at least one close call.
    // The spy captures close calls from all tests in the suite.
    expect(closeSpyCalls.length).toBeGreaterThan(0);
  }, 20000);
});
