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

  for (const name of commandsConfig.commands) {
    // commands is now an array of names; each name IS the script base name
    const base = name;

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
          alias: name,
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
 * Infer the schema type of a result field value.
 * @param {*} value
 * @returns {'string'|'number'|'boolean'|'object'|'array'}
 */
function inferFieldType(value) {
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (Array.isArray(value)) return 'array';
  if (value !== null && typeof value === 'object') return 'object';
  return 'string';
}

/**
 * Register/update a command in commands.json with its rendering contract (R4-a):
 *  - the name is added to the `commands` array (if missing)
 *  - R4-a: command_settings[name].chart_type no longer exists. A LEGACY
 *    command-level value (valid enum member) is MIGRATED into every field
 *    entry that lacks its own chart_type, the key is deleted, and a warning
 *    is logged once per command. Invalid legacy values warn + delete without
 *    migrating (fields take the silent 'barplot' resolution default).
 *  - command_settings[name].fields maps every captured result property to its
 *    inferred data type; empty ('') or missing types are filled in, existing
 *    non-empty types are treated as user-set and preserved. Object-form
 *    entries keep their explicit chart_type/enum/hidden/grouping_* verbatim;
 *    only an empty/missing `type` (and a missing `chart_type`) inside such an
 *    entry gets filled. NEW entries validate writes are object-form
 *    { type, chart_type } — self-sufficient under R4-a. String shorthand
 *    entries survive untouched unless a migration value upgrades them to
 *    { type, chart_type }. Fields absent from the latest output are kept
 *    (other platform mocks may still produce them).
 *
 * @param {string} name - command name
 * @param {object} jsonResponse - captured result object (mock json_response)
 * @param {string} [configPath=COMMANDS_JSON_PATH] - commands.json path (testable)
 * @returns {object} the updated config
 */
const R4A_SUPPORTED_CHART_TYPES = ['barplot', 'scatter', 'pie', 'calendar'];

function updateCommandsConfig(name, jsonResponse, configPath) {
  const target = configPath || COMMANDS_JSON_PATH;
  let config = {};
  try {
    config = JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch (e) {
    console.warn(`updateCommandsConfig: could not read ${target}: ${e.message}. Starting fresh.`);
  }
  if (!Array.isArray(config.commands)) config.commands = [];
  if (!config.commands.includes(name)) config.commands.push(name);

  if (!config.command_settings || typeof config.command_settings !== 'object') config.command_settings = {};
  const settings = config.command_settings[name];
  const cs = (settings && typeof settings === 'object') ? settings : {};

  // R4-a migration: legacy command-level chart_type → per-field, key deleted.
  let migration = null;
  if (cs.chart_type !== undefined) {
    if (R4A_SUPPORTED_CHART_TYPES.includes(cs.chart_type)) {
      migration = cs.chart_type;
      console.warn(`updateCommandsConfig: migrated command_settings.${name}.chart_type='${migration}' into field entries; key removed — declare chart_type per field from now on (R4-a).`);
    } else {
      console.warn(`updateCommandsConfig: command_settings.${name}.chart_type='${cs.chart_type}' is invalid (R4-a) — removed; fields resolve to 'barplot'.`);
    }
    delete cs.chart_type;
  }

  // fields: merge inferred types; fill empty/missing; preserve explicit keys
  const fields = (cs.fields && typeof cs.fields === 'object') ? cs.fields : {};
  const captured = jsonResponse && typeof jsonResponse === 'object' && !Array.isArray(jsonResponse) ? jsonResponse : null;

  // 1. migrate existing string shorthand entries when a legacy value applies
  if (migration) {
    for (const [fieldName, entry] of Object.entries(fields)) {
      if (typeof entry === 'string' && entry) {
        fields[fieldName] = { type: entry, chart_type: migration };
      }
    }
  }

  if (captured) {
    for (const [fieldName, value] of Object.entries(captured)) {
      const entry = fields[fieldName];
      if (entry === undefined || entry === '') {
        // NEW entry: object-form, self-sufficient under R4-a
        fields[fieldName] = { type: inferFieldType(value), chart_type: migration || 'barplot' };
      } else if (typeof entry === 'object' && entry !== null) {
        if (!entry.type) entry.type = inferFieldType(value);
        if (!entry.chart_type) entry.chart_type = migration || 'barplot';
        // enum/hidden/grouping_var/grouping_agg on surviving object entries are
        // never touched (R4-a preserves user keys verbatim; auto-generated
        // fields are never hidden).
      }
      // non-empty user strings without a migration value stay as-is — the
      // silent 'barplot' resolution default covers them (no churn).
    }
  }
  cs.fields = fields;
  config.command_settings[name] = cs;

  fs.writeFileSync(target, JSON.stringify(config, null, 2) + '\n', 'utf8');
  return config;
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
      // Register the command's rendering contract in commands.json:
      // chart_type (empty default) + one field→type entry per result property.
      updateCommandsConfig(entry.alias, resp.json_response);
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

  // 5) Log skipped valid entries — also re-sync their commands.json schema from
  // the existing valid mock (fills field types without touching chart_type).
  for (const entry of plan.skippedValid) {
    console.log(`Skipping ${entry.alias} (${entry.platform}) — valid mock exists`);
    try {
      const mockJson = JSON.parse(fs.readFileSync(entry.mockFile, 'utf8'));
      updateCommandsConfig(entry.alias, mockJson);
    } catch (e) {
      console.warn(`Could not re-sync commands.json schema for ${entry.alias}: ${e.message}`);
    }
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
  inferFieldType,
  updateCommandsConfig,
  runValidations,
  main
};
