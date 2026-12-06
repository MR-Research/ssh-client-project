const path = require('path');
const fs = require('fs');

let errorsData;

beforeAll(() => {
  const errorsJsonPath = path.join(__dirname, '..', 'mock_data', 'errors.json');
  const raw = fs.readFileSync(errorsJsonPath, 'utf8');
  errorsData = JSON.parse(raw);
});

describe('mock_data/errors.json', () => {
  test('file parses and is an array of exactly 3 entries', () => {
    expect(Array.isArray(errorsData)).toBe(true);
    expect(errorsData.length).toBe(3);
  });

  test('each entry has the required fields with correct types', () => {
    const ids = new Set();
    errorsData.forEach((entry, i) => {
      // unique string id
      expect(typeof entry.id).toBe('string');
      expect(entry.id.length).toBeGreaterThan(0);
      expect(ids.has(entry.id)).toBe(false);
      ids.add(entry.id);

      // platform
      expect(['ps1', 'bash']).toContain(entry.platform);

      // command
      expect(typeof entry.command).toBe('string');
      expect(entry.command.length).toBeGreaterThan(0);

      // exitCode
      expect(typeof entry.exitCode).toBe('number');
      expect(entry.exitCode).toBeGreaterThan(0);

      // stderr
      expect(typeof entry.stderr).toBe('string');
      expect(entry.stderr.length).toBeGreaterThan(0);
    });
  });

  test('all 3 distinct failure modes are present', () => {
    // One ps1 entry with exitCode 1
    const ps1Entry = errorsData.find(e => e.platform === 'ps1' && e.exitCode === 1);
    expect(ps1Entry).toBeDefined();
    expect(typeof ps1Entry.stderr).toBe('string');
    expect(ps1Entry.stderr.length).toBeGreaterThan(0);

    // One bash entry with exitCode 127
    const bash127Entry = errorsData.find(e => e.platform === 'bash' && e.exitCode === 127);
    expect(bash127Entry).toBeDefined();

    // One bash entry with exitCode 1
    const bash1Entry = errorsData.filter(e => e.platform === 'bash' && e.exitCode === 1);
    expect(bash1Entry.length).toBe(1);
  });
});

describe('error-presentation contract', () => {
  /**
   * Parse NDJSON wire format: `<hex-length>\r\n<json-line>\r\n`
   * Returns an array of parsed JSON objects from the wire string.
   */
  function parseNDJSONWire(raw) {
    const chunks = [];
    let pos = 0;
    while (pos < raw.length) {
      const lf1 = raw.indexOf('\r\n', pos);
      if (lf1 === -1) break;
      const hexLenStr = raw.substring(pos, lf1);
      const hexLen = parseInt(hexLenStr, 16);
      if (Number.isNaN(hexLen)) break;
      // The JSON line starts after \r\n
      const lineStart = lf1 + 2;
      // Read exactly hexLen bytes, ending at the next \r\n
      const lineEnd = lineStart + hexLen;
      if (lineEnd + 1 >= raw.length || raw[lineEnd] !== '\r' || raw[lineEnd + 1] !== '\n') {
        break;
      }
      const jsonLine = raw.substring(lineStart, lineEnd);
      chunks.push(JSON.parse(jsonLine));
      pos = lineEnd + 2;
    }
    return chunks;
  }

  test('connectAndExecute presents errors in the correct NDJSON envelope', async () => {
    // Import the real server module
    jest.resetModules();
    const serverMod = require('../server.js');
    const { connectAndExecute } = serverMod;

    expect(typeof connectAndExecute).toBe('function');

    const capturedChunks = [];
    function captureWriteNDJSON(result) {
      capturedChunks.push(result);
    }

    // Use a fake server that will immediately fail (port 1 => ECONNREFUSED)
    const fakeServer = {
      host: '127.0.0.1',
      port: 1,
      user: 'x',
      password: 'y',
      name: 'T1',
      platform: 'linux',
      siteName: 'S',
      siteId: 'TEST001',
    };

    const commandEntry = {
      name: 'get_server_stats',
      windows: null,
      linux: 'echo x',
    };

    const commandName = 'get_server_stats';
    const commandList = ['echo x'];

    await connectAndExecute(fakeServer, commandEntry, captureWriteNDJSON, commandName, commandList);

    // We should have received at least one chunk (error from ECONNREFUSED)
    expect(capturedChunks.length).toBeGreaterThan(0);

    const envelope = capturedChunks[0];
    const expectedKeys = ['_ssh_status', '_ssh_error', 'server', 'command_list', 'json_response', 'commandName'];

    // Assert key set matches exactly
    const actualKeys = Object.keys(envelope).sort();
    const expectedSorted = [...expectedKeys].sort();
    expect(actualKeys).toEqual(expectedSorted);

    // Assert values
    expect(envelope._ssh_status).toBe(false);
    expect(typeof envelope._ssh_error).toBe('string');
    expect(envelope._ssh_error.length).toBeGreaterThan(0);
    expect(envelope.json_response).toBeNull();
    expect(envelope.server).toBeDefined();
    expect(envelope.server.name).toBe('T1');
    expect(envelope.commandName).toBe(commandName);
  }, 20000);
});
