/**
 * Tests for the error mock file convention and inferred metadata.
 * Asserts via the MAIN module's logic, not duplicated code.
 */
const path = require('path');
const fs = require('fs');

const serverMod = require('../server.js');

describe('error mock file convention (on disk)', () => {
  // Expected error fixture files
  const errorFiles = [
    { path: 'mock_data/ps1/get_server_stats_err.json' },
    { path: 'mock_data/bash/get_server_stats_err.json' },
    { path: 'mock_data/bash/get_server_stats_err_127.json' },
  ];

  errorFiles.forEach((ef) => {
    const fullPath = path.join(__dirname, '..', ef.path);

    test(`${ef.path} exists on disk`, () => {
      expect(fs.existsSync(fullPath)).toBe(true);
    });

    test(`${path.basename(ef.path)} matches MOCK_ERROR_RE`, () => {
      const basename = path.basename(ef.path);
      expect(basename).toMatch(serverMod.MOCK_ERROR_RE);
    });

    test(`${path.basename(ef.path)} content is a valid non-empty JSON string`, () => {
      const raw = fs.readFileSync(fullPath, 'utf8');
      const parsed = JSON.parse(raw);
      expect(typeof parsed).toBe('string');
      expect(parsed.length).toBeGreaterThan(0);
    });
  });

  test('mock_data/errors.json does NOT exist anymore', () => {
    const errorsPath = path.join(__dirname, '..', 'mock_data', 'errors.json');
    expect(fs.existsSync(errorsPath)).toBe(false);
  });
});

describe('inferred metadata (main loader)', () => {
  test('getMockErrors returns exactly 3 entries', () => {
    const errors = serverMod.getMockErrors();
    expect(Array.isArray(errors)).toBe(true);
    expect(errors.length).toBe(3);
  });

  test('each entry has exactly the keys id/platform/command/exitCode/stderr', () => {
    const errors = serverMod.getMockErrors();
    const expectedKeys = new Set(['id', 'platform', 'command', 'exitCode', 'stderr']);
    errors.forEach((entry) => {
      const keys = new Set(Object.keys(entry));
      expect(keys).toEqual(expectedKeys);
      expect(typeof entry.id).toBe('string');
      expect(['ps1', 'bash']).toContain(entry.platform);
      expect(typeof entry.command).toBe('string');
      expect(typeof entry.exitCode).toBe('number');
      expect(typeof entry.stderr).toBe('string');
    });
  });

  test('the 3 inferred values are correct', () => {
    const errors = serverMod.getMockErrors();

    // Expected data
    const expected = [
      { id: 'ps1_get_server_stats_err', platform: 'ps1', command: 'get_server_stats', exitCode: 1 },
      { id: 'bash_get_server_stats_err', platform: 'bash', command: 'get_server_stats', exitCode: 1 },
      { id: 'bash_get_server_stats_err_127', platform: 'bash', command: 'get_server_stats', exitCode: 127 },
    ];

    expected.forEach((exp) => {
      const entry = errors.find((e) => e.id === exp.id);
      expect(entry).toBeDefined();
      expect(entry.platform).toBe(exp.platform);
      expect(entry.command).toBe(exp.command);
      expect(entry.exitCode).toBe(exp.exitCode);
    });
  });

  test('each stderr equals the raw content of its file', () => {
    const errors = serverMod.getMockErrors();

    const fileMap = {
      ps1_get_server_stats_err: path.join(__dirname, '..', 'mock_data', 'ps1', 'get_server_stats_err.json'),
      bash_get_server_stats_err: path.join(__dirname, '..', 'mock_data', 'bash', 'get_server_stats_err.json'),
      bash_get_server_stats_err_127: path.join(__dirname, '..', 'mock_data', 'bash', 'get_server_stats_err_127.json'),
    };

    errors.forEach((entry) => {
      const filePath = fileMap[entry.id];
      const rawContent = fs.readFileSync(filePath, 'utf8');
      const jsonContent = JSON.parse(rawContent);
      expect(entry.stderr).toBe(jsonContent);
    });
  });
});

describe('success mocks are not polluted by error fixtures', () => {
  test('getMockSuccessKeys includes ps1 and bash get_server_stats', () => {
    const keys = serverMod.getMockSuccessKeys();
    expect(keys).toContain('ps1/get_server_stats');
    expect(keys).toContain('bash/get_server_stats');
  });

  test('no key contains _err (error fixtures excluded)', () => {
    const keys = serverMod.getMockSuccessKeys();
    keys.forEach((key) => {
      expect(key).not.toMatch(/_err/);
    });
  });
});

describe('error-presentation contract (real pipeline)', () => {
  test('connectAndExecute presents each error mock stderr correctly', async () => {
    // Must run in mock mode so mock_error resolution is used instead of real SSH
    jest.resetModules();
    process.env.MOCK_MODE = '1';
    process.env.MOCK_LATENCY_MS = '0';
    const { connectAndExecute, getMockErrors } = require('../server.js');

    expect(typeof connectAndExecute).toBe('function');

    const errors = getMockErrors();
    expect(errors.length).toBe(3);

    try {
      for (const entry of errors) {
        const capturedChunks = [];

        function captureWriter(result) {
          capturedChunks.push(result);
        }

        const fakeServer = {
          host: '127.0.0.1',
          port: 1,
          user: 'x',
          password: 'y',
          name: `ERR-${entry.id}`,
          platform: entry.platform === 'bash' ? 'linux' : 'windows',
          siteName: 'S',
          siteId: 'TEST',
          mock_error: entry.id,
        };

        const commandEntry = {
          name: 'get_server_stats',
          windows: 'Get-Counter',
          linux: 'get_server_stats.sh',
        };

        await connectAndExecute(
          fakeServer,
          commandEntry,
          captureWriter,
          'get_server_stats',
          ['echo x']
        );

        // In mock mode, the server resolves the mock_error and returns the stderr
        expect(capturedChunks.length).toBeGreaterThan(0);

        const envelope = capturedChunks[0];
        expect(envelope._ssh_status).toBe(false);
        expect(envelope.json_response).toBeNull();
        expect(envelope._ssh_error).toBe(entry.stderr);
      }
    } finally {
      // Restore mock mode off for other tests
      delete process.env.MOCK_MODE;
      delete process.env.MOCK_LATENCY_MS;
    }
  }, 30000);
});
