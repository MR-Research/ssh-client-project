/**
 * Integration tests for SSH Client project
 * 
 * These tests connect to an actual SSH server using credentials
 * provided via environment variables. They do NOT use mocks.
 *
 * ⚠️ ABSOLUTE RESTRICTION: these tests may ONLY connect to the sanctioned
 * test servers (10.0.0.x lab hosts, or loopback). Connecting to any other
 * host (e.g. real fleet hosts from servers.json) is a hard failure — the
 * suite aborts before any socket is opened.
 *
 * Credentials can be set via environment variables (preferred over .env):
 *   - TEST_SSH_HOST  (must match ^10\.0\.0\.<n>$ or be loopback)
 *   - TEST_SSH_PORT  (default: from .env)
 *   - TEST_SSH_USER  (default: from .env)
 *   - TEST_SSH_PASSWORD (default: from .env)
 *   - TEST_SSH_COMMAND (default: from .env)
 *   - TEST_SSH_PLATFORM (default: windows)
 *
 * Sanctioned test servers (see servers.test.json):
 *   - 10.0.0.40  (linux,   user mrrobot)
 *   - 10.0.0.215 (windows, user Administrator)
 *
 * Example:
 *   export TEST_SSH_HOST=10.0.0.215
 *   export TEST_SSH_USER=Administrator
 *   export TEST_SSH_PASSWORD=...
 */

const { Client } = require('ssh2');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

// Load .env if present (same as index.js does)
require('dotenv').config();

// ── Root of the project repo (goes up from __tests__) ──────────────────
const PROJECT_ROOT = path.join(__dirname, '..');

// ── SSH config ──────────────────────────────────────────────────────────
const TEST_CONFIG = {
  host: process.env.TEST_SSH_HOST || null,
  port: parseInt(process.env.TEST_SSH_PORT) || 22,
  user: process.env.TEST_SSH_USER || null,
  password: process.env.TEST_SSH_PASSWORD || null,
  command: process.env.TEST_SSH_COMMAND || null,
};

/**
 * Check if we have the minimum credentials to attempt a connection
 */
const hasCredentials =
  TEST_CONFIG.host &&
  TEST_CONFIG.user &&
  TEST_CONFIG.password;

/**
 * ABSOLUTE RESTRICTION guard: only the sanctioned 10.0.0.x test-subnet hosts
 * (see servers.test.json) and loopback addresses may ever be contacted by
 * this suite. Anything else is a configuration error and aborts the run with
 * a failure BEFORE any connection is attempted.
 */
const ALLOWED_HOST_RE = /^(10\.0\.0\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|localhost)$/;
function assertHostAllowed(host) {
  if (!host || ALLOWED_HOST_RE.test(host)) return;
  throw new Error(
    `SAFETY VIOLATION: TEST_SSH_HOST=${host} is not a sanctioned test server.\n` +
    `Tests may ONLY connect to the 10.0.0.x test lab (10.0.0.40 linux, ` +
    `10.0.0.215 windows — see servers.test.json) or loopback. ` +
    `Refusing to open any connection.`
  );
}

/**
 * File-level setup. Individual tests self-guard on `hasCredentials` and
 * `TEST_SSH_PLATFORM`, so the whole file stays runnable without credentials
 * (jest has no `jest.skip()` — calling it here would abort the entire suite).
 */
beforeAll((done) => {
  if (TEST_CONFIG.host) {
    try {
      assertHostAllowed(TEST_CONFIG.host);
    } catch (err) {
      return done(err); // hard-fail the suite before any connection
    }
  }
  if (!hasCredentials) {
    console.log('⚠️  No SSH credentials provided - real-SSH tests will skip');
    console.log('   Set TEST_SSH_HOST, TEST_SSH_USER, TEST_SSH_PASSWORD to test against a server');
    return done();
  }

  console.log('\n' + '='.repeat(50));
  console.log('SSH Integration Test Setup');
  console.log('='.repeat(50));
  console.log(`Host:    ${TEST_CONFIG.host}`);
  console.log(`Port:    ${TEST_CONFIG.port}`);
  console.log(`User:    ${TEST_CONFIG.user}`);
  console.log(`Command: ${TEST_CONFIG.command}`);
  console.log('');

  // Store client reference for cleanup in afterAll
  global.__sshClient = null;

  done();
});

afterAll((done) => {
  // Clean up the SSH connection if it was established
  if (global.__sshClient) {
    global.__sshClient.end();
    global.__sshClient = null;
  }
  done();
});

// ────────────────────────────────────────────────────────────────────────
// Original tests
// ────────────────────────────────────────────────────────────────────────
describe('SSH Client - Integration Tests (Real Server)', () => {
  test('should connect to SSH server successfully', (done) => {
    if (!hasCredentials) {
      console.log('Skipping: No SSH credentials provided');
      return done();
    }

    const client = new Client();

    global.__sshClient = client; // Make available for afterAll cleanup

    client.on('ready', () => {
      console.log('✅ SSH Connection established successfully');
      client.end(); // Clean up immediately after successful connect
      done();
    });

    client.on('error', (err) => {
      console.error('❌ SSH Connection error:', err.message);
      global.__sshClient = null;
      done(err);
    });

    client.on('timeout', () => {
      console.error('❌ SSH Connection timed out');
      global.__sshClient = null;
      done(new Error('Connection timed out'));
    });

    console.log(`Attempting SSH connection to ${TEST_CONFIG.host}:${TEST_CONFIG.port}...`);

    client.connect({
      host: TEST_CONFIG.host,
      port: TEST_CONFIG.port,
      user: TEST_CONFIG.user,
      password: TEST_CONFIG.password,
    });
  }, 30000);

  test('should have valid connection configuration', () => {
    if (!hasCredentials) {
      console.log('Skipping: No SSH credentials provided');
      return;
    }

    // Verify all required config values are present and valid
    expect(TEST_CONFIG.host).toBeDefined();
    expect(typeof TEST_CONFIG.port).toBe('number');
    expect(TEST_CONFIG.port > 0).toBe(true);
    expect(TEST_CONFIG.user).toBeDefined();
    expect(TEST_CONFIG.password).toBeDefined();
    expect(TEST_CONFIG.command).toBeDefined();

    console.log('✅ Connection configuration is valid');
    console.log(`   Host: ${TEST_CONFIG.host}`);
    console.log(`   Port: ${TEST_CONFIG.port}`);
    console.log(`   User: ${TEST_CONFIG.user}`);
    console.log(`   Command: ${TEST_CONFIG.command}`);
  });

  test('should execute command context is available', (done) => {
    if (!hasCredentials) {
      console.log('Skipping: No SSH credentials provided');
      return done();
    }

    // This test verifies the command configuration is usable
    // A full exec would require additional stream handling
    expect(TEST_CONFIG.command).toBeDefined();
    expect(typeof TEST_CONFIG.command).toBe('string');
    expect(TEST_CONFIG.command.length).toBeGreaterThan(0);

    console.log(`✅ Command configuration valid: "${TEST_CONFIG.command}"`);
    done();
  });
});

// ────────────────────────────────────────────────────────────────────────
// New tests for bash-script-support feature
// ────────────────────────────────────────────────────────────────────────

// ──  a) Script structure (new layout) ────────────────────────────────────
describe('Script structure (new layout)', () => {
  test('scripts/ps1/get_server_stats.ps1 exists and is non-empty', () => {
    const ps1Path = path.join(PROJECT_ROOT, 'scripts', 'ps1', 'get_server_stats.ps1');
    expect(fs.existsSync(ps1Path)).toBe(true);
    const content = fs.readFileSync(ps1Path, 'utf8');
    expect(content.length).toBeGreaterThan(0);
  });

  test('scripts/bash/get_server_stats.sh exists and is non-empty', () => {
    const bashPath = path.join(PROJECT_ROOT, 'scripts', 'bash', 'get_server_stats.sh');
    expect(fs.existsSync(bashPath)).toBe(true);
    const content = fs.readFileSync(bashPath, 'utf8');
    expect(content.length).toBeGreaterThan(0);
  });

  test('the old flat location scripts/get_server_stats.ps1 is gone', () => {
    const oldPath = path.join(PROJECT_ROOT, 'scripts', 'get_server_stats.ps1');
    expect(fs.existsSync(oldPath)).toBe(false);
  });

  test('mock_data/ps1/get_server_stats.json exists and parses cleanly', () => {
    const mockPath = path.join(PROJECT_ROOT, 'mock_data', 'ps1', 'get_server_stats.json');
    expect(fs.existsSync(mockPath)).toBe(true);
    const content = fs.readFileSync(mockPath, 'utf8');
    const parsed = JSON.parse(content);
    expect(parsed).toBeDefined();
    expect(typeof parsed).toBe('object');
  });

  test('mock_data/bash/get_server_stats.json exists and parses cleanly', () => {
    const mockPath = path.join(PROJECT_ROOT, 'mock_data', 'bash', 'get_server_stats.json');
    expect(fs.existsSync(mockPath)).toBe(true);
    const content = fs.readFileSync(mockPath, 'utf8');
    const parsed = JSON.parse(content);
    expect(parsed).toBeDefined();
    expect(typeof parsed).toBe('object');
  });
});

// ──  b) Mock data convention ─────────────────────────────────────────────
describe('Mock data convention', () => {
  const EXPECTED_KEYS = [
    'CPU Usage (%)',
    'RAM Total (GB)',
    'RAM Used (GB)',
    'RAM Free (GB)',
    'RAM Usage (%)',
    'System Uptime',
  ];

  let bashMock;
  let ps1Mock;

  beforeAll(() => {
    const bashPath = path.join(PROJECT_ROOT, 'mock_data', 'bash', 'get_server_stats.json');
    const ps1Path = path.join(PROJECT_ROOT, 'mock_data', 'ps1', 'get_server_stats.json');
    bashMock = JSON.parse(fs.readFileSync(bashPath, 'utf8'));
    ps1Mock = JSON.parse(fs.readFileSync(ps1Path, 'utf8'));
  });

  test('both mock files have IDENTICAL key sets (sorted compare)', () => {
    const bashKeys = Object.keys(bashMock).sort();
    const ps1Keys = Object.keys(ps1Mock).sort();
    expect(bashKeys).toEqual(ps1Keys);
  });

  test('mock keys equal the contract list', () => {
    const bashKeys = Object.keys(bashMock).sort();
    const expected = [...EXPECTED_KEYS].sort();
    expect(bashKeys).toEqual(expected);
  });

  // Type checks on bash mock
  test('bash: CPU Usage (%) is string matching "N.NN %"', () => {
    expect(typeof bashMock['CPU Usage (%)']).toBe('string');
    expect(bashMock['CPU Usage (%)']).toMatch(/^\d+(\.\d+)? %$/);
  });

  test('bash: RAM Total (GB) is number', () => {
    expect(typeof bashMock['RAM Total (GB)']).toBe('number');
  });

  test('bash: RAM Used (GB) is number', () => {
    expect(typeof bashMock['RAM Used (GB)']).toBe('number');
  });

  test('bash: RAM Free (GB) is number', () => {
    expect(typeof bashMock['RAM Free (GB)']).toBe('number');
  });

  test('bash: RAM Usage (%) is string matching "N.NN %"', () => {
    expect(typeof bashMock['RAM Usage (%)']).toBe('string');
    expect(bashMock['RAM Usage (%)']).toMatch(/^\d+(\.\d+)? %$/);
  });

  test('bash: System Uptime matches "N Days, N Hours, N Minutes"', () => {
    expect(typeof bashMock['System Uptime']).toBe('string');
    expect(bashMock['System Uptime']).toMatch(/\d+ Days, \d+ Hours, \d+ Minutes/);
  });

  // Type checks on ps1 mock
  test('ps1: CPU Usage (%) is string matching "N.NN %"', () => {
    expect(typeof ps1Mock['CPU Usage (%)']).toBe('string');
    expect(ps1Mock['CPU Usage (%)']).toMatch(/^\d+(\.\d+)? %$/);
  });

  test('ps1: RAM Total (GB) is number', () => {
    expect(typeof ps1Mock['RAM Total (GB)']).toBe('number');
  });

  test('ps1: RAM Used (GB) is number', () => {
    expect(typeof ps1Mock['RAM Used (GB)']).toBe('number');
  });

  test('ps1: RAM Free (GB) is number', () => {
    expect(typeof ps1Mock['RAM Free (GB)']).toBe('number');
  });

  test('ps1: RAM Usage (%) is string matching "N.NN %"', () => {
    expect(typeof ps1Mock['RAM Usage (%)']).toBe('string');
    expect(ps1Mock['RAM Usage (%)']).toMatch(/^\d+(\.\d+)? %$/);
  });

  test('ps1: System Uptime matches "N Days, N Hours, N Minutes"', () => {
    expect(typeof ps1Mock['System Uptime']).toBe('string');
    expect(ps1Mock['System Uptime']).toMatch(/\d+ Days, \d+ Hours, \d+ Minutes/);
  });

  // Sanity: RAM Used + RAM Free ≈ RAM Total (within 0.05)
  test('bash: RAM Used + RAM Free ≈ RAM Total (within 0.05)', () => {
    const diff = Math.abs(
      bashMock['RAM Used (GB)'] + bashMock['RAM Free (GB)'] - bashMock['RAM Total (GB)']
    );
    expect(diff).toBeLessThanOrEqual(0.05);
  });

  test('ps1: RAM Used + RAM Free ≈ RAM Total (within 0.05)', () => {
    const diff = Math.abs(
      ps1Mock['RAM Used (GB)'] + ps1Mock['RAM Free (GB)'] - ps1Mock['RAM Total (GB)']
    );
    expect(diff).toBeLessThanOrEqual(0.05);
  });
});

// ──  c) Bash script local execution (Linux dev host) ─────────────────────
describe('Bash script local execution (Linux dev host)', () => {
  test('skip on Windows hosts', () => {
    if (process.platform === 'win32') {
      console.log('⚠️  Running on Windows - skipping bash script local execution');
      expect(true).toBe(true);
      return;
    }
    // Fall through to actual test on Linux
  });

  if (process.platform !== 'win32') {
    test('execute get_server_stats.sh and validate output', (done) => {
      const scriptPath = path.join(PROJECT_ROOT, 'scripts', 'bash', 'get_server_stats.sh');

      execFile(
        'bash',
        [scriptPath],
        { timeout: 30000 },
        (error, stdout, stderr) => {
          // Validate exit code
          expect(error).toBeNull();
          expect(error).toBe(null);
          if (error) {
            console.error('❌ Script execution failed:', error.message);
            console.error('stderr:', stderr);
            done(error);
            return;
          }

          // Validate exit code via error null check (execFile only sets error on non-zero)
          expect(stdout.length).toBeGreaterThan(0);

          // JSON.parse stdout
          const output = JSON.parse(stdout.trim());
          expect(typeof output).toBe('object');

          // Keys must exactly equal the mock keys
          const mockPath = path.join(PROJECT_ROOT, 'mock_data', 'bash', 'get_server_stats.json');
          const mockData = JSON.parse(fs.readFileSync(mockPath, 'utf8'));
          const liveKeys = Object.keys(output).sort();
          const expectedKeys = Object.keys(mockData).sort();
          expect(liveKeys).toEqual(expectedKeys);

          // Type checks on live output (assert shapes, NOT specific values)
          // CPU Usage (%) - string matching pattern
          expect(typeof output['CPU Usage (%)']).toBe('string');
          expect(output['CPU Usage (%)']).toMatch(/^\d+(\.\d+)? %$/);

          // RAM values - numbers
          expect(typeof output['RAM Total (GB)']).toBe('number');
          expect(typeof output['RAM Used (GB)']).toBe('number');
          expect(typeof output['RAM Free (GB)']).toBe('number');

          // RAM Usage (%) - string
          expect(typeof output['RAM Usage (%)']).toBe('string');
          expect(output['RAM Usage (%)']).toMatch(/^\d+(\.\d+)? %$/);

          // System Uptime - string pattern
          expect(typeof output['System Uptime']).toBe('string');
          expect(output['System Uptime']).toMatch(/\d+ Days, \d+ Hours, \d+ Minutes/);

          console.log('✅ Bash script output matches contract keys and types');
          console.log('   Live output:', output);
          done();
        }
      );
    }, 30000);
  }
});

// ──  d) Platform command resolution (lib/scripts.js) ─────────────────────
describe('Platform command resolution (lib/scripts.js)', () => {
  const scripts = require(path.join(PROJECT_ROOT, 'lib', 'scripts.js'));
  const commandsConfig = require(path.join(PROJECT_ROOT, 'commands.json'));

  test('buildCommandList produces entries with both windows and linux non-null for get_server_stats', () => {
    const commandList = scripts.buildCommandList(commandsConfig);
    const entry = commandList.find((e) => e.name === 'get_server_stats');
    expect(entry).toBeDefined();
    expect(entry.windows).toBeDefined();
    expect(entry.linux).toBeDefined();
    expect(typeof entry.windows).toBe('string');
    expect(entry.windows.length).toBeGreaterThan(0);
    expect(typeof entry.linux).toBe('string');
    expect(entry.linux.length).toBeGreaterThan(0);
  });

  test('windows content uses powershell wrapper (powershell_wrapper=true in config)', () => {
    const commandList = scripts.buildCommandList(commandsConfig);
    const entry = commandList.find((e) => e.name === 'get_server_stats');
    expect(entry.windows).toMatch(/^powershell -NonInteractive -ExecutionPolicy Bypass -EncodedCommand [A-Za-z0-9+\/=]+$/);
  });

  test('windows wrapper decodes to ps1 file content (ConvertTo-Json appended only if missing)', () => {
    const commandList = scripts.buildCommandList(commandsConfig);
    const entry = commandList.find((e) => e.name === 'get_server_stats');
    const ps1Path = path.join(PROJECT_ROOT, 'scripts', 'ps1', 'get_server_stats.ps1');
    const ps1Content = fs.readFileSync(ps1Path, 'utf8');
    const expectedInner = ps1Content.includes('ConvertTo-Json')
      ? ps1Content
      : ps1Content + ' | ConvertTo-Json';
    const b64 = entry.windows.substring(entry.windows.indexOf('-EncodedCommand ') + 16);
    const decoded = Buffer.from(b64, 'base64').toString('utf16le');
    expect(decoded).toEqual(expectedInner);
  });

  describe('Long-script stdin transport (cmd.exe 8191-char command-line limit)', () => {
    // get_pw_expiry_dates.ps1 (~3KB of AD user data) pushes -EncodedCommand
    // (base64 UTF-16LE ≈ 2.67× script bytes) past cmd.exe's hard limit →
    // "The command line is too long." The wrapper degrades to the fixed
    // `-Command -` form; the script content rides SSH stdin instead.
    test('MAX_INLINE_ENCODED_COMMAND_CHARS stays under cmd.exe\'s 8191 hard limit', () => {
      expect(scripts.MAX_INLINE_ENCODED_COMMAND_CHARS).toBeLessThan(8191);
      expect(typeof scripts.STDIN_POWERSHELL_COMMAND).toBe('string');
      expect(scripts.STDIN_POWERSHELL_COMMAND).toContain('-Command -');
    });

    test('long script → `-Command -` command + stdinContent; small script unchanged', () => {
      const commandList = scripts.buildCommandList(commandsConfig);
      const long = commandList.find(e => e.name === 'get_pw_expiry_dates');
      const small = commandList.find(e => e.name === 'get_server_stats');

      expect(long.windows).toBe(scripts.STDIN_POWERSHELL_COMMAND);
      expect(long.windows.length).toBeLessThan(120); // fixed-size command line
      expect(long.stdinContent).toBeTruthy();
      // The stdin content is exactly the payload that WOULD have overflowed:
      expect(scripts.wrapPowerShellCommand(long.stdinContent).length)
        .toBeGreaterThan(scripts.MAX_INLINE_ENCODED_COMMAND_CHARS);

      expect(small.windows).toMatch(/^powershell -NonInteractive -ExecutionPolicy Bypass -EncodedCommand /);
      expect(small.stdinContent).toBeNull();
      expect(small.windows.length).toBeLessThan(scripts.MAX_INLINE_ENCODED_COMMAND_CHARS);
    });

    test('stdinContent round-trips the ps1 file bytes (no wrapper prefix, UTF-8 encodable)', () => {
      const entry = scripts.buildCommandList(commandsConfig).find(e => e.name === 'get_pw_expiry_dates');
      const raw = fs.readFileSync(path.join(PROJECT_ROOT, 'scripts', 'ps1', 'get_pw_expiry_dates.ps1'), 'utf8');
      // Content = script plus optional ' | ConvertTo-Json' suffix per settings.
      const per = commandsConfig.command_settings && commandsConfig.command_settings.get_pw_expiry_dates;
      const settings = scripts.resolveCommandSettings('get_pw_expiry_dates', per, commandsConfig);
      const expectedInner = (settings.requireConvertToJson && !raw.includes('ConvertTo-Json'))
        ? raw + ' | ConvertTo-Json'
        : raw;
      expect(entry.stdinContent).toEqual(expectedInner);
      // server.js feeds it as Buffer.from(..., 'utf8') — must be utf8-encodable.
      expect(Buffer.from(entry.stdinContent, 'utf8').toString('utf8')).toEqual(entry.stdinContent);
    });
  });

  describe('PowerShell wrapper (configurable)', () => {
    test('wrapPowerShellCommand produces valid powershell -EncodedCommand', () => {
      const wrapped = scripts.wrapPowerShellCommand('Write-Output "hello"');
      expect(wrapped).toMatch(/^powershell -NonInteractive -ExecutionPolicy Bypass -EncodedCommand /);
      const b64 = wrapped.substring(wrapped.indexOf('-EncodedCommand ') + 16);
      const decoded = Buffer.from(b64, 'base64').toString('utf16le');
      expect(decoded).toEqual('Write-Output "hello"');
    });

    test('buildCommandList with powershell_wrapper=false returns raw content', () => {
      const config = { commands: ['get_server_stats'], command_settings: { get_server_stats: { powershell_wrapper: false, require_converttojson: true } }, require_converttojson: true, powershell_wrapper: false };
      const commandList = scripts.buildCommandList(config);
      const entry = commandList.find((e) => e.name === 'get_server_stats');
      const ps1Path = path.join(PROJECT_ROOT, 'scripts', 'ps1', 'get_server_stats.ps1');
      const ps1Content = fs.readFileSync(ps1Path, 'utf8');
      expect(entry.windows).toEqual(ps1Content);
      expect(entry.windows).not.toMatch(/^powershell /);
    });

    test('per-command object format: powershell_wrapper=false overrides global true', () => {
      const config = {
        commands: ['get_server_stats'],
        command_settings: { get_server_stats: { powershell_wrapper: false } },
        require_converttojson: true,
        powershell_wrapper: true,
      };
      const commandList = scripts.buildCommandList(config);
      const entry = commandList.find((e) => e.name === 'get_server_stats');
      const ps1Path = path.join(PROJECT_ROOT, 'scripts', 'ps1', 'get_server_stats.ps1');
      const ps1Content = fs.readFileSync(ps1Path, 'utf8');
      expect(entry.windows).toEqual(ps1Content);
      expect(entry.windows).not.toMatch(/^powershell /);
    });

    test('per-command object format: inherits global powershell_wrapper=true', () => {
      const config = {
        commands: ['get_server_stats'],
        require_converttojson: true,
        powershell_wrapper: true,
      };
      const commandList = scripts.buildCommandList(config);
      const entry = commandList.find((e) => e.name === 'get_server_stats');
      expect(entry.windows).toMatch(/^powershell -NonInteractive/);
    });

    test('resolveCommandSettings: string value uses globals', () => {
      const settings = scripts.resolveCommandSettings('get_server_stats', { powershell_wrapper: true, require_converttojson: true });
      expect(settings).toEqual({ scriptName: 'get_server_stats', powershellWrapper: true, requireConvertToJson: true });
    });

    test('resolveCommandSettings: object value with per-command override', () => {
      const settings = scripts.resolveCommandSettings('foo', { powershell_wrapper: false, script: 'foo' }, { powershell_wrapper: true, require_converttojson: true });
      expect(settings.powershellWrapper).toBe(false);
      expect(settings.requireConvertToJson).toBe(true);
    });
  });

  test('linux content equals bash file content (unmodified)', () => {
    const commandList = scripts.buildCommandList(commandsConfig);
    const entry = commandList.find((e) => e.name === 'get_server_stats');
    const bashPath = path.join(PROJECT_ROOT, 'scripts', 'bash', 'get_server_stats.sh');
    const bashContent = fs.readFileSync(bashPath, 'utf8');
    expect(entry.linux).toEqual(bashContent);
  });

  test('getCommandList("all") returns full array', () => {
    const commandList = scripts.buildCommandList(commandsConfig);
    const result = scripts.getCommandList('all', commandList);
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBe(commandList.length);
    expect(result).toEqual(commandList);
  });

  test('getCommandList("get_server_stats") returns exactly 1 entry', () => {
    const commandList = scripts.buildCommandList(commandsConfig);
    const result = scripts.getCommandList('get_server_stats', commandList);
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBe(1);
    expect(result[0].name).toBe('get_server_stats');
  });

  test('getCommandList("definitely_unknown_cmd") returns empty array (raw fallback removed)', () => {
    const commandList = scripts.buildCommandList(commandsConfig);
    const result = scripts.getCommandList('definitely_unknown_cmd', commandList);
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBe(0);
  });

  test('resolveCommandForServer prefers platform-specific command', () => {
    const commandList = scripts.buildCommandList(commandsConfig);
    const entry = commandList.find((e) => e.name === 'get_server_stats');

    // Linux server → linux content
    expect(scripts.resolveCommandForServer(entry, { platform: 'linux' })).toBe(entry.linux);

    // Windows server → windows content
    expect(scripts.resolveCommandForServer(entry, { platform: 'windows' })).toBe(entry.windows);

    // No platform specified → defaults to windows
    expect(scripts.resolveCommandForServer(entry, {})).toBe(entry.windows);
  });

  test('resolveCommandForServer falls back to entry.name when both are null', () => {
    const fallbackEntry = { name: 'rawcmd', windows: null, linux: null };
    // Even with linux platform, both are null so falls back to name
    expect(scripts.resolveCommandForServer(fallbackEntry, { platform: 'linux' })).toBe('rawcmd');
  });

  test('listCommandNames returns every registered command', () => {
    const commandList = scripts.buildCommandList(commandsConfig);
    const names = scripts.listCommandNames(commandList);
    expect(names).toEqual(expect.arrayContaining(['get_server_stats', 'multi_cmd_demo']));
    expect(names.length).toBe(commandsConfig.commands.length);
  });

  describe('validateCommandName', () => {
    test('valid known command', () => {
      const result = scripts.validateCommandName('get_server_stats', commandsConfig);
      expect(result.valid).toBe(true);
      expect(result.scope).toBe('get_server_stats');
    });

    test('"all" returns valid with scope "all"', () => {
      const result = scripts.validateCommandName('all', commandsConfig);
      expect(result.valid).toBe(true);
      expect(result.scope).toBe('all');
    });

    test('reserved word "if" is rejected', () => {
      const result = scripts.validateCommandName('if', commandsConfig);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('reserved_word');
    });

    test('reserved word "IF" (uppercase) is rejected case-insensitively', () => {
      const result = scripts.validateCommandName('IF', commandsConfig);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('reserved_word');
    });

    test('reserved word "foreach" is rejected', () => {
      const result = scripts.validateCommandName('foreach', commandsConfig);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('reserved_word');
    });

    test('"a;b" rejected for invalid characters', () => {
      const result = scripts.validateCommandName('a;b', commandsConfig);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('invalid_characters');
    });

    test('"rm -rf /" rejected for invalid characters', () => {
      const result = scripts.validateCommandName('rm -rf /', commandsConfig);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('invalid_characters');
    });

    test('"$(reboot)" rejected for invalid characters', () => {
      const result = scripts.validateCommandName('$(reboot)', commandsConfig);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('invalid_characters');
    });

    test('"not_a_real_command" rejected as unknown command', () => {
      const result = scripts.validateCommandName('not_a_real_command', commandsConfig);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('unknown_command');
    });

    test('empty string rejected as invalid characters', () => {
      const result = scripts.validateCommandName('', commandsConfig);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('invalid_characters');
    });

    test('null rejected as invalid characters', () => {
      const result = scripts.validateCommandName(null, commandsConfig);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('invalid_characters');
    });
  });

  describe('validateCommandAccess (hierarchy)', () => {
    test('allows command present in all 4 levels', () => {
      const h = { topAllowed: ['get_server_stats'], groupAllowed: ['get_server_stats'], serverAllowed: ['get_server_stats'] };
      expect(scripts.validateCommandAccess('get_server_stats', h, commandsConfig)).toEqual({ allowed: true, reason: null });
    });

    test('blocks command not in commands.json (same response as blocked)', () => {
      const h = { topAllowed: ['get_server_stats'], groupAllowed: ['get_server_stats'], serverAllowed: ['get_server_stats'] };
      expect(scripts.validateCommandAccess('nonexistent', h, commandsConfig)).toEqual({ allowed: false, reason: 'not_allowed' });
    });

    test('blocks command missing from one level', () => {
      const h = { topAllowed: ['get_server_stats'], groupAllowed: ['other_cmd'], serverAllowed: ['get_server_stats'] };
      expect(scripts.validateCommandAccess('get_server_stats', h, commandsConfig)).toEqual({ allowed: false, reason: 'not_allowed' });
    });

    test('blocks when a level is null (missing)', () => {
      const h = { topAllowed: ['get_server_stats'], groupAllowed: null, serverAllowed: ['get_server_stats'] };
      expect(scripts.validateCommandAccess('get_server_stats', h, commandsConfig)).toEqual({ allowed: false, reason: 'not_allowed' });
    });

    test('blocks when a level is empty array', () => {
      const h = { topAllowed: [], groupAllowed: ['get_server_stats'], serverAllowed: ['get_server_stats'] };
      expect(scripts.validateCommandAccess('get_server_stats', h, commandsConfig)).toEqual({ allowed: false, reason: 'not_allowed' });
    });

    test('identical response for unknown vs blocked (no info leak)', () => {
      const configWithTwo = { commands: ['get_server_stats', 'other_cmd'] };
      const h = { topAllowed: ['get_server_stats'], groupAllowed: ['get_server_stats'], serverAllowed: ['get_server_stats'] };
      const unknown = scripts.validateCommandAccess('totally_fake', h, configWithTwo);
      const blocked = scripts.validateCommandAccess('other_cmd', h, configWithTwo);
      expect(unknown).toEqual(blocked);
      expect(unknown.reason).toBe('not_allowed');
    });
  });
});

// ──  e) Real SSH execution - PowerShell flow (windows) ───────────────────
describe('Real SSH execution - PowerShell flow (windows)', () => {
  const scripts = require(path.join(PROJECT_ROOT, 'lib', 'scripts.js'));
  const commandsConfig = require(path.join(PROJECT_ROOT, 'commands.json'));
  const TEST_SSH_PLATFORM = process.env.TEST_SSH_PLATFORM || 'windows';

  test('connect and execute PowerShell script on Windows server', (done) => {
    // Only run when credentials present AND platform is windows
    if (!hasCredentials) {
      console.log('Skipping: No SSH credentials provided');
      return done();
    }
    if (TEST_SSH_PLATFORM !== 'windows') {
      console.log(`Skipping: TEST_SSH_PLATFORM is "${TEST_SSH_PLATFORM}", expected "windows"`);
      return done();
    }

    const client = new Client();

    // Build command list and resolve windows command
    const commandList = scripts.buildCommandList(commandsConfig);
    const getServerStatsEntry = scripts.getCommandList('get_server_stats', commandList)[0];
    const resolvedCommand = scripts.resolveCommandForServer(getServerStatsEntry, {
      platform: 'windows',
    });

    console.log(`Resolved windows command length: ${resolvedCommand.length} chars`);

    client.on('ready', () => {
      console.log('✅ SSH connected for PowerShell flow test');
      const channel = client.exec(resolvedCommand, (err, stream) => {
        if (err) {
          console.error('❌ exec failed:', err.message);
          client.end();
          done(err);
          return;
        }

        let output = '';
        stream.on('data', (data) => {
          output += data.toString();
        });

        stream.stderr.on('data', (data) => {
          console.error('stderr:', data.toString());
        });

        stream.on('close', (code) => {
          console.log(`Stream closed with code ${code}`);
          try {
            const parsed = JSON.parse(output.trim());
            expect(typeof parsed).toBe('object');

            // Verify the parsed object has the contract keys
            const EXPECTED_KEYS = [
              'CPU Usage (%)',
              'RAM Total (GB)',
              'RAM Used (GB)',
              'RAM Free (GB)',
              'RAM Usage (%)',
              'System Uptime',
            ];
            EXPECTED_KEYS.forEach((key) => {
              expect(parsed).toHaveProperty(key);
            });

            console.log('✅ PowerShell output parsed successfully with contract keys');
            console.log('   Parsed:', parsed);
          } catch (e) {
            console.error('❌ Failed to parse SSH output as JSON:', e.message);
            console.error('   Output:', output);
            done(new Error('Failed to parse server output as JSON: ' + e.message));
            client.end();
            return;
          }
          client.end();
          done();
        });
      });
    });

    client.on('error', (err) => {
      console.error('❌ SSH connection error:', err.message);
      client.end();
      done(err);
    });

    client.connect({
      host: TEST_CONFIG.host,
      port: TEST_CONFIG.port,
      user: TEST_CONFIG.user,
      password: TEST_CONFIG.password,
    });
  }, 60000);
});

// ──  f) Real SSH execution - bash flow (linux) ──────────────────────────
describe('Real SSH execution - bash flow (linux)', () => {
  const scripts = require(path.join(PROJECT_ROOT, 'lib', 'scripts.js'));
  const commandsConfig = require(path.join(PROJECT_ROOT, 'commands.json'));
  const TEST_SSH_PLATFORM = process.env.TEST_SSH_PLATFORM || 'windows';

  test('connect and execute bash script on Linux server', (done) => {
    // Only run when credentials present AND platform is linux
    if (!hasCredentials) {
      console.log('Skipping: No SSH credentials provided');
      return done();
    }
    if (TEST_SSH_PLATFORM !== 'linux') {
      console.log(`Skipping: TEST_SSH_PLATFORM is "${TEST_SSH_PLATFORM}", expected "linux"`);
      return done();
    }

    // Load mock keys for comparison
    const mockPath = path.join(PROJECT_ROOT, 'mock_data', 'bash', 'get_server_stats.json');
    const mockData = JSON.parse(fs.readFileSync(mockPath, 'utf8'));
    const expectedKeys = Object.keys(mockData);

    const client = new Client();

    // Build command list and resolve linux command
    const commandList = scripts.buildCommandList(commandsConfig);
    const getServerStatsEntry = scripts.getCommandList('get_server_stats', commandList)[0];
    const resolvedCommand = scripts.resolveCommandForServer(getServerStatsEntry, {
      platform: 'linux',
    });

    console.log(`Resolved linux command length: ${resolvedCommand.length} chars`);

    client.on('ready', () => {
      console.log('✅ SSH connected for bash flow test');
      const channel = client.exec(resolvedCommand, (err, stream) => {
        if (err) {
          console.error('❌ exec failed:', err.message);
          client.end();
          done(err);
          return;
        }

        let output = '';
        stream.on('data', (data) => {
          output += data.toString();
        });

        stream.stderr.on('data', (data) => {
          console.error('stderr:', data.toString());
        });

        stream.on('close', (code) => {
          console.log(`Stream closed with code ${code}`);
          try {
            const parsed = JSON.parse(output.trim());
            expect(typeof parsed).toBe('object');

            // Assert parsed keys equal the mock_data/bash keys
            const liveKeys = Object.keys(parsed).sort();
            const expectedSorted = [...expectedKeys].sort();
            expect(liveKeys).toEqual(expectedSorted);

            console.log('✅ Bash output parsed successfully with matching keys');
            console.log('   Parsed:', parsed);
          } catch (e) {
            console.error('❌ Failed to parse SSH output as JSON:', e.message);
            console.error('   Output:', output);
            done(new Error('Failed to parse server output as JSON: ' + e.message));
            client.end();
            return;
          }
          client.end();
          done();
        });
      });
    });

    client.on('error', (err) => {
      console.error('❌ SSH connection error:', err.message);
      client.end();
      done(err);
    });

    client.connect({
      host: TEST_CONFIG.host,
      port: TEST_CONFIG.port,
      user: TEST_CONFIG.user,
      password: TEST_CONFIG.password,
    });
  }, 60000);
});
