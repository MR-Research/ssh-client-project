'use strict';

const path = require('path');
const fs = require('fs');

// Force REAL mode regardless of any .env MOCK_MODE (this tool must execute real SSH).
// (.env itself is loaded by server.js below — no second dotenv call, avoiding
// a doubled 'injected env' log line.)
process.env.MOCK_MODE = '0';

const COMMANDS_JSON_PATH = path.join(__dirname, 'commands.json');
const MOCK_DATA_DIR = path.join(__dirname, 'mock_data');
const TESTSERVER_PATH = path.join(__dirname, 'testserver.js');

// require lib/scripts.js for resolveScriptPath
const scriptsLib = require('./lib/scripts');

// require server module for connectAndExecute and command_list
const serverMod = require('./server');

/**
 * Load and validate the testserver.js module.
 * Returns normalized {host, port, user, password, platform} or null.
 */
function loadTestServer() {
  if (!fs.existsSync(TESTSERVER_PATH)) {
    return null;
  }
  // Clear require cache so repeated calls re-read
  delete require.cache[path.resolve(TESTSERVER_PATH)];
  const ts = require(TESTSERVER_PATH);

  if (!ts || typeof ts !== 'object') {
    console.warn('loadTestServer: testserver.js does not export an object');
    return null;
  }

  const reasons = [];
  if (typeof ts.host !== 'string' || ts.host.length === 0) {
    reasons.push('host');
  }
  if (typeof ts.user !== 'string' || ts.user.length === 0) {
    reasons.push('user');
  }
  if (typeof ts.password !== 'string' || ts.password.length === 0) {
    reasons.push('password');
  }
  if (reasons.length > 0) {
    console.warn(`loadTestServer: missing required fields: ${reasons.join(', ')}`);
    return null;
  }

  const port = (typeof ts.port === 'number' && ts.port > 0) ? ts.port : 22;
  const platform = ts.platform === 'linux' ? 'linux' : 'windows';
  const name = (typeof ts.name === 'string' && ts.name.length > 0) ? ts.name : 'test-server';

  return { name, host: ts.host, port, user: ts.user, password: ts.password, platform };
}

/**
 * Enumerate commands.json's commands map, check each platform variant
 * for script existence on disk, and determine mock validity.
 */
function scanMockCoverage() {
  const commandsConfig = serverMod.commandsConfig;
  if (!commandsConfig || !commandsConfig.commands) {
    return [];
  }

  const results = [];

  for (const [alias, baseName] of Object.entries(commandsConfig.commands)) {
    // Use the command value as base name; fallback to alias if value is not a string
    const base = (typeof baseName === 'string') ? baseName : alias;

    // Check each platform variant for script existence on disk
    const platforms = ['ps1', 'bash'];
    for (const platform of platforms) {
      const scriptPath = scriptsLib.resolveScriptPath(base, platform);
      if (scriptPath && fs.existsSync(scriptPath)) {
        // The loop platform is already the mock directory name ('ps1' | 'bash')
        const mockFile = path.join(MOCK_DATA_DIR, platform, base + '.json');

        let mockValid = false;
        if (fs.existsSync(mockFile)) {
          try {
            const content = fs.readFileSync(mockFile, 'utf8');
            const parsed = JSON.parse(content);
            mockValid = parsed !== null && typeof parsed === 'object';
          } catch (e) {
            mockValid = false;
          }
        }

        results.push({
          alias,
          base,
          platform,
          scriptPath,
          mockFile,
          mockValid
        });
      }
    }
  }

  return results;
}

/**
 * Partition coverage entries based on test server platform and mock validity.
 */
function planValidations(coverage, testServer) {
  const targetPlatform = testServer.platform === 'linux' ? 'bash' : 'ps1';

  const toRun = [];
  const notValidatable = [];
  const skippedValid = [];

  for (const entry of coverage) {
    if (entry.mockValid) {
      skippedValid.push(entry);
    } else if (entry.platform === targetPlatform) {
      toRun.push(entry);
    } else {
      notValidatable.push(entry);
    }
  }

  return { toRun, notValidatable, skippedValid };
}

/**
 * Save a mock response JSON string to mock_data/<dir>/<base>.json.
 * @param {string} platform - 'ps1' or 'bash' (or 'linux' which maps to 'bash')
 * @param {string} base - base script name
 * @param {string} jsonString - the JSON string to write
 * @returns {string} the path written
 */
function saveMockResponse(platform, base, jsonString) {
  // platform can be 'linux'/'bash'/'windows'/'ps1'; map to mock dir.
  const dir = (platform === 'linux' || platform === 'bash') ? 'bash' : 'ps1';
  const mockPath = path.join(MOCK_DATA_DIR, dir, base + '.json');
  fs.writeFileSync(mockPath, jsonString + '\n', 'utf8');
  return mockPath;
}

/**
 * Run validations sequentially for all entries in plan.toRun.
 * @param {{toRun: Array, notValidatable: Array, skippedValid: Array}} plan
 * @param {object} testServer
 * @returns {Array<{alias, platform, status, path?, error}>}
 */
async function runValidations(plan, testServer) {
  const records = [];
  const commandList = serverMod.getState().command_list;

  for (const entry of plan.toRun) {
    // Find the command list entry by alias name
    const cmdEntry = commandList.find(e => e.name === entry.alias);
    if (!cmdEntry) {
      records.push({
        alias: entry.alias,
        platform: entry.platform,
        status: 'failed',
        error: 'Command entry not found in command_list'
      });
      continue;
    }

    const capture = [];

    try {
      await serverMod.connectAndExecute(
        testServer,
        cmdEntry,
        c => capture.push(c),
        entry.alias,
        [entry.alias]
      );
    } catch (e) {
      records.push({
        alias: entry.alias,
        platform: entry.platform,
        status: 'failed',
        error: e.message || String(e)
      });
      continue;
    }

    // The response is the last captured writeNDJSON call
    const resp = capture.length > 0 ? capture[capture.length - 1] : null;

    if (resp && resp._ssh_status && resp.json_response && resp.json_response !== null) {
      const savedPath = saveMockResponse(
        entry.platform,
        entry.base,
        JSON.stringify(resp.json_response, null, 2)
      );
      records.push({
        alias: entry.alias,
        platform: entry.platform,
        status: 'saved',
        path: savedPath
      });
    } else {
      records.push({
        alias: entry.alias,
        platform: entry.platform,
        status: 'failed',
        error: resp ? (resp._ssh_error || 'No json_response') : 'No response captured'
      });
    }
  }

  return records;
}

/**
 * Main CLI entry point — orchestrates the full validation workflow.
 * @returns {Promise<number>} exit code (0 success, 1 failure)
 */
async function main() {
  // 1) Load test server
  const testServer = loadTestServer();
  if (!testServer) {
    console.error('testserver.js not found or invalid — copy testserver.example.js to testserver.js and fill in the test server credentials');
    return 1;
  }

  // 2) Log test server
  console.log(`Test server: ${testServer.host}:${testServer.port} (platform: ${testServer.platform})`);

  // 3) Scan mock coverage
  const coverage = scanMockCoverage();
  if (coverage.length === 0) {
    console.error('no scripts found under scripts/ — nothing to validate');
    return 1;
  }

  // 4) Plan
  const plan = planValidations(coverage, testServer);

  // 5) Log skipped valid entries
  for (const entry of plan.skippedValid) {
    console.log(`Skipping ${entry.alias} (${entry.platform}) — valid mock exists`);
  }
  console.log(`Skipped valid: ${plan.skippedValid.length} scripts have valid mocks`);

  // Log not validatable entries
  for (const entry of plan.notValidatable) {
    console.log(`Not validatable: ${entry.alias} (${entry.platform}) — test server platform is ${testServer.platform}`);
  }

  // 6) If nothing to run
  if (plan.toRun.length === 0) {
    console.log('All scripts have valid mock responses — nothing to validate.');
    if (plan.notValidatable.length > 0) {
      console.log('(Not validatable scripts listed above are excluded because test server platform does not match.)');
    }
    return 0;
  }

  // 7) Run each validation
  console.log(`Running ${plan.toRun.length} validation(s)...`);
  for (const entry of plan.toRun) {
    console.log(`Validating ${entry.alias} (${entry.platform}) on host ${testServer.host}...`);
  }

  const records = await runValidations(plan, testServer);

  for (const record of records) {
    if (record.status === 'saved') {
      console.log(`✅ saved ${record.path}`);
    } else {
      console.log(`❌ failed: ${record.error}`);
    }
  }

  // 8) Final summary
  const savedCount = records.filter(r => r.status === 'saved').length;
  const failedCount = records.filter(r => r.status === 'failed').length;
  console.log(`Validation: ${savedCount} saved, ${plan.skippedValid.length} skipped (valid mocks), ${failedCount} failed, ${plan.notValidatable.length} not validatable.`);

  return failedCount > 0 ? 1 : 0;
}

if (require.main === module) {
  main().then(code => process.exit(code));
}

module.exports = {
  TESTSERVER_PATH,
  loadTestServer,
  scanMockCoverage,
  planValidations,
  saveMockResponse,
  runValidations,
  main
};
