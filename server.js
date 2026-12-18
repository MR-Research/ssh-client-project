const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

// Mock mode config
const mockMode = process.env.MOCK_MODE === '1' || process.env.MOCK_MODE === 'true';
const mockLatencyMs = parseInt(process.env.MOCK_LATENCY_MS, 10) || 100;

// Summarize mode: time window (ms) used to batch results that arrive close
// together into a single aggregated NDJSON line. Reduces bandwidth / round-trips.
// @deprecated R6-12: kept for compatibility — the UI no longer calls it
const summarizeWindowMs = parseInt(process.env.SUMMARIZE_WINDOW_MS, 10) || 500;

// Dependencies
const express = require('express');
const fs = require('fs');

const { Client } = require('ssh2');

// Load configuration from dotenv - Queue system settings
const queueLength = parseInt(process.env.QUEUE_LENGTH) || 5;
const serverQueueLength = parseInt(process.env.SERVER_QUEUE_LENGTH) || 3;
let activeConnections = 0;
let serverActiveConnections = 0;
const pendingConnectionCallbacks = [];
const pendingServerCallbacks = [];

// Feature 4: Track active SSH connections for proper cleanup
const activeClients = new Set();

// Queue system: limits concurrent SSH connections to QUEUE_LENGTH
function queueConnection() {
  return new Promise(resolve => {
    if (activeConnections < queueLength) {
      activeConnections++;
      resolve();
    } else {
      pendingConnectionCallbacks.push(resolve);
    }
  });
}

function dequeueConnection() {
  activeConnections--;
  const callback = pendingConnectionCallbacks.shift();
  if (callback) callback();
}

// Server queue system: limits concurrent server processing to SERVER_QUEUE_LENGTH
function serverQueue() {
  return new Promise(resolve => {
    if (serverActiveConnections < serverQueueLength) {
      serverActiveConnections++;
      resolve();
    } else {
      pendingServerCallbacks.push(resolve);
    }
  });
}

function serverDequeue() {
  serverActiveConnections--;
  const callback = pendingServerCallbacks.shift();
  if (callback) callback();
}

// Load server configuration from JSON file.
// SERVERS_FILE overrides the path — used to point the app (and mocks) at the
// sanctioned test topology (servers.test.json, 10.0.0.x hosts only) so no run
// ever touches the real fleet in servers.json.
const serversConfigPath = process.env.SERVERS_FILE
  ? path.resolve(process.env.SERVERS_FILE)
  : path.join(__dirname, 'servers.json');
let allServers = [];
let totalSites = 0;
let siteIndexMap = {};
// R4-b: known sites in config order — {id, name, index} (index powers the
// legacy numeric site-index alias accepted by /run sites=).
let siteList = [];

// Load command configuration from JSON file
const commandsConfigPath = path.join(__dirname, 'commands.json');
let commandsConfig = {};
let command_list = [];
let convertToJson = false;

try {
  const commandsData = fs.readFileSync(commandsConfigPath, 'utf8');
  commandsConfig = JSON.parse(commandsData);
  convertToJson = !!commandsConfig.require_converttojson;
  console.log(`Loaded commands config from ${commandsConfigPath}`);
} catch (e) {
  console.warn(`Could not read commands config: ${e.message}. Using empty commands config.`);
}

// Mock error fixtures: one JSON file per error inside the platform mock folders
// (mock_data/ps1, mock_data/bash), named after the script with an '_err' suffix
// (optionally '_err_<variant>'). File content is a JSON string holding ONLY the
// stderr output. id/platform/command/exitCode are INFERRED from location/name:
//   platform  = folder name ('ps1' | 'bash')
//   command   = file name minus '_err[_<variant>].json'
//   id        = '<platform>_<command>_err' (+ '_' + variant when present)
//   exitCode  = variant parsed as a number when numeric, otherwise 1
// Convention: script names must not themselves end in '_err'.
const MOCK_ERROR_RE = /^(.+)_err(?:_([A-Za-z0-9]+))?\.json$/;
let mockErrors = [];
['ps1', 'bash'].forEach(dir => {
  const mockDir = path.join(__dirname, 'mock_data', dir);
  let files = [];
  try { files = fs.readdirSync(mockDir); } catch (e) { console.warn(`Could not list mock_data/${dir}/: ${e.message}`); return; }
  files.forEach(file => {
    const m = file.match(MOCK_ERROR_RE);
    if (!m) return;
    const base = m[1];
    const variant = m[2] || null;
    let content;
    try {
      content = JSON.parse(fs.readFileSync(path.join(mockDir, file), 'utf8'));
    } catch (e) {
      console.warn(`Mock error file mock_data/${dir}/${file} is not a valid JSON string — skipped`);
      return;
    }
    if (typeof content !== 'string') {
      console.warn(`Mock error file mock_data/${dir}/${file} must contain a JSON string (stderr) — skipped`);
      return;
    }
    mockErrors.push({
      id: `${dir}_${base}_err${variant ? '_' + variant : ''}`,
      platform: dir,
      command: base,
      exitCode: variant && /^\d+$/.test(variant) ? parseInt(variant, 10) : 1,
      stderr: content
    });
  });
});
console.log(`Loaded ${mockErrors.length} mock error fixture(s) from mock_data/ (inferred from file locations)`);

// Load success mocks: for dirs 'ps1' and 'bash', skip error fixtures
const mockSuccessRaw = {};
['ps1', 'bash'].forEach(dir => {
  const mockDir = path.join(__dirname, 'mock_data', dir);
  try {
    const files = fs.readdirSync(mockDir);
    files.forEach(file => {
      if (file.endsWith('.json') && !MOCK_ERROR_RE.test(file)) {
        const base = file.replace(/\.json$/, '');
        const key = `${dir}/${base}`;
        try {
          mockSuccessRaw[key] = fs.readFileSync(path.join(mockDir, file), 'utf8');
        } catch (e) {
          console.warn(`Could not read mock_data/${dir}/${file}: ${e.message}`);
        }
      }
    });
  } catch (e) {
    console.warn(`Could not read mock_data/${dir}/: ${e.message}`);
  }
});



// Extracted function for loading servers config
function loadServersConfigFile() {
  try {
    const configData = fs.readFileSync(serversConfigPath, 'utf8');
    return JSON.parse(configData);
  } catch (e) {
    console.warn(`Could not read servers config: ${e.message}. Using empty server list.`);
    return null;
  }
}

const serversConfig = loadServersConfigFile();

let configObj = serversConfig;

if (configObj && configObj.sites && Array.isArray(configObj.sites)) {
  totalSites = configObj.sites.length;
  siteList = configObj.sites.map((site, siteIdx) => ({ id: site.site.id, name: site.site.name || '', index: siteIdx }));
  configObj.sites.forEach((site, siteIdx) => {
    if (site.servers && Array.isArray(site.servers)) {
      site.servers.forEach(server => {
        server.siteName = site.site.name;
        server.siteId = site.site.id;
        server.siteTimezone = site.site.timezone || '';
        if (site.site.lat !== undefined) server.siteLat = site.site.lat;
        if (site.site.lon !== undefined) server.siteLon = site.site.lon;
        // Attach 4-level allowed_commands hierarchy for access control
        server._hierarchy = {
          topAllowed: configObj.allowed_commands || null,
          groupAllowed: site.allowed_commands || null,
          serverAllowed: server.allowed_commands || null
        };
        allServers.push(server);
        if (!siteIndexMap[siteIdx]) {
          siteIndexMap[siteIdx] = [];
        }
        siteIndexMap[siteIdx].push(server);
      });
    }
  });
  console.log(`Loaded ${allServers.length} server(s) from ${serversConfigPath}`);
  console.log(`Total sites: ${totalSites}`);
}

// Load scripts module and build command list at module top level (no race)
const scriptLib = require('./lib/scripts');
const results = require('./lib/results');
const schemaLib = require('./lib/schema');
const selectionLib = require('./lib/selection');
const decodeLib = require('./lib/decode');
// R4-c: auth + share (env-sensitive modules — loaded after the dotenv call
// above so USERS_FILE / AUTH_SECRET / AUTH_* apply)
const authLib = require('./lib/auth');
const shareLib = require('./lib/share');
command_list = scriptLib.buildCommandList(commandsConfig);

/**
 * Mock resolvers — module-level functions for mock mode.
 */
function mockRootForPlatform(platform) { return platform === 'linux' ? 'bash' : 'ps1'; }

/**
 * Decide what the remote script "outputs" in mock mode.
 * @returns {{output:string, stderr:string, exitCode:number}}
 */
function resolveMockResult(server, command) {
  // commands is now an array of names; the name IS the base
  const base = command.name;
  const root = mockRootForPlatform(server && server.platform);
  if (server && server.mock_error) {
    const err = mockErrors.find(e => e.id === server.mock_error);
    if (err) return { output: '', stderr: err.stderr, exitCode: err.exitCode || 1 };
    console.warn(`mock_error id '${server.mock_error}' not found in mock_data/errors.json — falling back to success mock`);
  }
  const raw = mockSuccessRaw[`${root}/${base}`];
  if (raw !== undefined) return { output: raw, stderr: '', exitCode: 0 };
  console.warn(`MOCK MODE: no mock data for ${root}/${base} — simulating no output`);
  return { output: '', stderr: '', exitCode: 0 };
}

/**
 * Feature 5: deterministic error capture — module-level helper.
 * Mutates the response object.
 */
function finalizeOutput(response, output, stderr, exitCode) {
  // Item 1 (Round 4): strip a BOM character before JSON.parse — a BOM-prefixed
  // payload would otherwise fail to parse. (decodeSshBytes already strips the
  // BOM byte sequence on the real-SSH path; this keeps the mock path, which
  // feeds plain strings, equally safe.)
  const outText = decodeLib.stripBom(typeof output === 'string' ? output : '');
  const errText = decodeLib.stripBom(typeof stderr === 'string' ? stderr : '').trim();
  let parsed = null;
  if (outText.trim()) {
    try { parsed = JSON.parse(outText); } catch (e) { parsed = null; }
  }
  if (parsed !== null) {
    response.json_response = parsed;
    response._ssh_status = true;
  } else {
    response._ssh_status = false;
    response.json_response = null;
    if (errText) {
      response._ssh_error = errText;
    } else if (outText.trim()) {
      response._ssh_error = 'Output is not valid JSON';
    } else {
      response._ssh_error = 'No output received';
    }
  }
}

/**
 * Feature 1: explicit JSON format flag. All non-root endpoints require ?format=json.
 * Returns true to proceed; writes a 400 JSON error and returns false otherwise.
 */
function requireJsonFormat(req, res) {
  const format = req.query.format;
  if (format === undefined || format === '') {
    res.status(400).json({ success: false, message: 'Missing required query parameter: format=json' });
    return false;
  }
  if (format !== 'json') {
    res.status(400).json({ success: false, message: `Unsupported format '${format}'. Only 'json' is supported.` });
    return false;
  }
  return true;
}

/**
 * Get command list entries based on scope
 * - 'all' returns all processed commands from command_list
 * - Specific scope returns the entry for that command, or a raw fallback if not found
 */
function getCommandList(scope) {
  return scriptLib.getCommandList(scope, command_list);
}

// Create a NDJSON writer function
function createNDJSONWriter(res) {
  return function writeNDJSON(result) {
    res.write(JSON.stringify(result) + '\n');
  };
}

/**
 * Summarize-mode NDJSON writer.
 * @deprecated R6-12: kept for compatibility — the UI no longer calls it
 *
 * Groups results by the command that produced them, then down into
 * per-platform collections of sources. Each output metric is recorded under
 * its metric key; each source machine (host) is nested under its platform,
 * with `site` recorded as a property of that platform.
 *
 * Structure:
 *   { [command]: { [platform]: { [host]: {
 *       site, _ssh_status, _ssh_error, json_response: { [metric]: value } } } } }
 *
 * Emits INCREMENTAL snapshots (each NDJSON line = the full aggregate so far).
 * Batching: results that arrive within `windowMs` of the batch's first result are
 * grouped into one snapshot; the final result flushes immediately.
 *
 * NOTE: this writer does NOT call res.end(). The owning endpoint's pending/completed
 * counter ends the response. The final aggregated snapshot is emitted synchronously
 * when the last expected result arrives, which occurs just before that res.end().
 *
 * @param {object} res - Express response
 * @param {number} windowMs - batch time window in ms
 * @param {number} totalExpected - total number of results expected (drives end())
 */
function createSummarizeWriter(res, windowMs, totalExpected) {
  const aggregate = {};
  let received = 0;
  let windowStart = null;
  let timer = null;

  function emit() {
    // Incremental snapshot: full aggregate of all results received so far.
    res.write(JSON.stringify(aggregate) + '\n');
  }

  function flush() {
    timer = null;
    windowStart = null;
    // Emit the incremental aggregate snapshot. The ENDPOINT's own pending/completed
    // counter drives res.end() — we deliberately do NOT end the response here. The
    // final snapshot is emitted synchronously on the last result, which always happens
    // before the endpoint's res.end(), so no data is lost.
    emit();
  }

  return function writeNDJSON(result) {
    received++;

    // Summarize mode groups results under outermost `command` (the command that
    // produced the output), then down into a per-platform collection of sources.
    // Every property (metric) of the parsed json_response becomes its own group;
    // within each metric, each source machine (host) is nested under its platform,
    // with `site` recorded as a property of that platform group.
    //
    //   { [command]: { [platform]: { [host]: {
    //       site, _ssh_status, _ssh_error, json_response: { [metric]: value } } } } }
    //
    // When json_response is null (error / no usable output) there are no per-metric
    // keys; the reason is recorded under a "_error" metric with value null.
    const command = result.commandName || 'unknown';
    const host = result.server ? result.server.host : 'unknown';
    const platform = result.server ? result.server.platform : 'unknown';
    const site = (result.server && result.server.site) || '';

    if (!aggregate[command]) aggregate[command] = {};
    if (!aggregate[command][platform]) aggregate[command][platform] = {};
    if (!(host in aggregate[command][platform])) {
      aggregate[command][platform][host] = {
        site: site,
        _ssh_status: result._ssh_status,
        _ssh_error: result._ssh_error,
        json_response: {}
      };
    }

    const jr = result.json_response;
    if (jr && Array.isArray(jr)) {
      // Array output (multiple records per server, e.g. the AD user list from
      // get_pw_expiry_dates) — keep the elements under `_items` so the UI can
      // expand them into one row per record; metric-wise merging is impossible.
      aggregate[command][platform][host].json_response['_items'] = jr;
    } else if (jr && typeof jr === 'object' && !Array.isArray(jr)) {
      for (const metric of Object.keys(jr)) {
        aggregate[command][platform][host].json_response[metric] = jr[metric];
      }
    } else {
      // no usable JSON output (failed / unauthorized / non-JSON)
      aggregate[command][platform][host].json_response['_error'] = result._ssh_error || null;
    }

    // Batch timing: open a window on the first result, flush when it elapses.
    if (windowStart === null) {
      windowStart = Date.now();
      timer = setTimeout(flush, windowMs);
    }
    // If this was the last expected result, don't make the client wait out the
    // full window — flush immediately.
    if (received >= totalExpected) {
      if (timer) { clearTimeout(timer); timer = null; }
      flush();
    }
  };
}

/**
 * Connect to an SSH server and execute a command
 * Uses connection and server queues to limit concurrency
 * command: an entry object {name, windows, linux}
 * commandName: the name of the command being executed (for response metadata)
 * commandList: array of command list for this specific chunk (single command per chunk when commandName=all)
 */
function connectAndExecute(server, command, writeNDJSON, commandName, commandList) {
  return new Promise((resolve) => {
    queueConnection().then(() => {
      serverQueue().then(() => {
        const conn = new Client();
        activeClients.add(conn);

        let serverConfig = { ...server };
        // Determine the actual command string for this server
        const commandString = scriptLib.resolveCommandForServer(command, server);
        // Use provided commandList (names only), or default to [command.name]
        // commandString (full script code) is used for SSH exec but NOT exposed in response
        const cl = commandList || [command.name];
        let response = {
          _ssh_status: false,
          _ssh_error: null,
          server: {
            host: server.host,
            port: server.port || 22,
            user: server.user,
            name: server.name || server.siteName || '',
            platform: server.platform === 'linux' ? 'linux' : 'windows',
            site: server.siteName || ''
          },
          command_list: cl,
          json_response: null,
          commandName: commandName || 'all'
        };

        // Feature 4: single settle guard replaces all ad-hoc close/dequeue/resolve blocks
        let settled = false;
        function settle() {
          if (settled) return;
          settled = true;
          try { conn.close(); } catch (e) { /* already closed */ }
          activeClients.delete(conn);
          dequeueConnection();
          serverDequeue();
          if (writeNDJSON) writeNDJSON(response);
          resolve(response);
        }

        // Mock mode branch — same lifecycle, no real SSH connection
        if (mockMode) {
          const mock = resolveMockResult(server, command);
          console.log(`[mock] ${server.name}: simulating remote script (exitCode=${mock.exitCode}) — no real SSH connection`);
          setTimeout(() => {
            finalizeOutput(response, mock.output, mock.stderr, mock.exitCode);
            settle();
          }, mockLatencyMs);
          return;
        }

        conn.on('ready', () => {
          console.log(`SSH Connection established to ${server.name}`);

          conn.exec(commandString, (err, stream) => {
            if (err) {
              console.error(`Error executing command on ${server.name}:`, err);
              response._ssh_error = err.message;
              response._ssh_status = false;
              settle();
              return;
            }

            // Windows long-script transport (cmd.exe 8191-char command-line
            // limit): when buildCommandList degraded the command to the
            // fixed `-Command -` form, the pre-wrap script rides the SSH
            // stdin stream instead of the command line. stream.end(data)
            // writes and closes stdin in one step; PowerShell executes the
            // piped content on EOF and its stdout/stderr still flow through
            // the handlers below.
            if (command.stdinContent != null) {
              stream.end(Buffer.from(command.stdinContent, 'utf8'));
            }

            // Item 1 (Round 4): accumulate the raw bytes of BOTH streams, then
            // decode exactly once on close. The old per-chunk string-concat
            // capture (toString per chunk) mangled multibyte UTF-8 sequences
            // split across chunk boundaries. Note: in ssh2, stderr is a
            // ClientStderr STREAM (subscribe on stream.stderr — the stream has
            // no 'stderr' event), never a dead listener.
            const stdoutChunks = [];
            const stderrChunks = [];

            stream.on('data', (data) => {
              stdoutChunks.push(Buffer.isBuffer(data) ? data : Buffer.from(data));
            });

            stream.stderr.on('data', (data) => {
              stderrChunks.push(Buffer.isBuffer(data) ? data : Buffer.from(data));
            });

            // Feature 5: deterministic error capture in stream close handler.
            // Same _ssh_error behavior as before: stderr text feeds _ssh_error
            // when stdout is not valid JSON.
            stream.on('close', (code, signal) => {
              const output = decodeLib.decodeSshBytes(Buffer.concat(stdoutChunks));
              const stderr = decodeLib.decodeSshBytes(Buffer.concat(stderrChunks));
              finalizeOutput(response, output, stderr, code);
              settle();
            });

            stream.on('error', (err) => {
              console.error(`SSH Stream error on ${server.name}:`, err);
              response._ssh_error = err.message;
              response._ssh_status = false;
              settle();
            });
          }).on('error', (err) => {
            console.error(`SSH Connection error to ${server.name}:`, err);
            response._ssh_error = err.message;
            response._ssh_status = false;
            settle();
          });
        }).on('error', (err) => {
          console.error(`SSH Client error for ${server.name}:`, err);
          response._ssh_error = err.message;
          response._ssh_status = false;
          settle();
        });

        conn.on('close', () => {
          // Feature 4: connection-level close safety net (double-fire guarded by settle guard)
          settle();
        });

        conn.connect({
          host: server.host,
          port: server.port || 22,
          user: server.user,
          password: server.password
        });
      });
    });
  });
}

// Express app
const app = express();

// R4-c: scoped JSON body parsing for /auth/* only (the POST /run route
// already carries its own scoped express.json — no global body parser).
app.use('/auth', express.json());

// R4-c: auth guard — protects EVERY route except /public/* (token-based
// access, cookieless by design), /auth/login and /auth/status. /auth/logout
// is tolerant: even an expired/invalid cookie reaches the handler so a
// session can always be cleared (req.user is null there).
// States: open-legacy passthrough when auth is not engaged (no users file,
// no AUTH_SECRET); 503 auth_not_configured when engaged-but-missing;
// 503 auth_misconfigured when the store/secret is broken; otherwise a valid
// cookie sets req.user, anything else 401s.
app.use(authLib.requireAuth({
  exemptPaths: ['/auth/login', '/auth/status'],
  tolerantPaths: ['/auth/logout']
}));

// Root endpoint
app.get('/', (req, res) => {
  const sites = [];
  allServers.forEach(server => {
    const existingSite = sites.find(s => s.id === server.siteId);
    if (!existingSite) {
      const entry = { id: server.siteId, name: server.siteName, timezone: server.siteTimezone, servers: [server.name] };
      if (server.siteLat !== undefined) entry.lat = server.siteLat;
      if (server.siteLon !== undefined) entry.lon = server.siteLon;
      sites.push(entry);
    } else {
      if (!existingSite.servers.includes(server.name)) {
        existingSite.servers.push(server.name);
      }
    }
  });
  const availableCommands = command_list.length > 0 ? scriptLib.listCommandNames(command_list) : [];
  // Per-command rendering contract for the dashboard: chart_type (enum barplot/scatter/pie,
  // legacy command-level fallback), raw per-field declarations (fields), and
  // fieldsDetailed — every declared field resolved to { type?, enum?, chart_type }
  // via the C2 order: field.chart_type → command chart_type → 'barplot'.
  const commandCharts = schemaLib.buildSchemas(commandsConfig, availableCommands);
  const serverCommands = {};
  allServers.forEach(server => {
    serverCommands[server.name] = (commandsConfig.commands || []).filter(cmd =>
      scriptLib.validateCommandAccess(cmd, server._hierarchy, commandsConfig).allowed
    );
  });
  // C1: real per-server platform + site + authorized commands (flat availableServers
  // above stays unchanged for back-compat; frontend falls back to it when absent).
  // R4-b: additive siteId per server (the run-selection picker groups by it).
  const availableServersDetailed = allServers.map(s => ({
    name: s.name || '',
    siteId: s.siteId,
    site: s.siteName || '',
    platform: s.platform || '',
    allowedCommands: serverCommands[s.name] || []
  }));
  res.json({ success: true, totalSites: totalSites, siteIdentifiers: sites, availableServers: allServers.map(s => s.name), availableServersDetailed: availableServersDetailed, availableCommands: availableCommands, commandCharts: commandCharts, serverCommands: serverCommands });
});

// GET /sites
app.get('/sites', (req, res) => {
  // Feature 1: require JSON format
  if (!requireJsonFormat(req, res)) return;
  // Feature 2: validate commandName
  const commandName = req.query.commandName || 'all';
  const validation = scriptLib.validateCommandName(commandName, commandsConfig);
  if (!validation.valid) {
    return res.status(500).json({ success: false, message: validation.message, reason: validation.reason });
  }
  const cmds = getCommandList(validation.scope);
  const isAllMode = commandName === 'all';

  // Build execution plan: ALL (server, cmd) pairs; unauthorized ones get error chunks
  let pending = 0;
  const execPlan = [];
  allServers.forEach(server => {
    cmds.forEach(cmd => {
      const access = scriptLib.validateCommandAccess(cmd.name, server._hierarchy, commandsConfig);
      execPlan.push({server, cmd, allowed: access.allowed});
      pending++;
    });
  });

  if (pending === 0) { res.end(); return; }

  res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json; charset=utf-8' });
  // @deprecated R6-12: kept for compatibility — the UI no longer calls it
  const summarize = req.query.summarize === 'true';
  const writer = results.trackRun(req, res, summarize ? createSummarizeWriter(res, summarizeWindowMs, pending) : createNDJSONWriter(res), pending);

  execPlan.forEach(({server, cmd, allowed}) => {
    const allAllowedForServer = cmds.filter(c => scriptLib.validateCommandAccess(c.name, server._hierarchy, commandsConfig).allowed).map(c => c.name);
    const execCmdName = isAllMode ? cmd.name : commandName;
    const execCmdList = isAllMode ? allAllowedForServer : cmds.map(c => c.name);
    if (!allowed) {
      writer({
        _ssh_status: false,
        _ssh_error: 'Command not authorized on this server',
        server: { host: server.host, port: server.port || 22, user: server.user, name: server.name || '', platform: server.platform === 'linux' ? 'linux' : 'windows', site: server.siteName || '' },
        command_list: execCmdList,
        json_response: null,
        commandName: execCmdName
      });
      pending--;
      if (pending <= 0) res.end();
      return;
    }
    connectAndExecute(server, cmd, writer, execCmdName, execCmdList).then(() => {
      pending--;
      if (pending <= 0) res.end();
    });
  });
});

// GET /sites/site/:id
app.get('/sites/site/:id', (req, res) => {
  // Feature 1: require JSON format
  if (!requireJsonFormat(req, res)) return;
  const siteId = req.params.id;
  if (!siteId) return res.status(400).json({ success: false, message: 'Site ID is required' });

  const siteIndex = parseInt(siteId);
  if (!isNaN(siteIndex) && siteIndex >= 0 && siteIndex < totalSites) {
    const siteServers = siteIndexMap[siteIndex];
    if (siteServers && siteServers.length > 0) {
      const server = siteServers[0];
      // Feature 2: validate commandName
      const commandName = req.query.commandName || 'all';
      const validation = scriptLib.validateCommandName(commandName, commandsConfig);
      if (!validation.valid) {
        return res.status(500).json({ success: false, message: validation.message, reason: validation.reason });
      }
      const cmds = getCommandList(validation.scope);
      const isAllMode = commandName === 'all';

      if (cmds.length === 0) { res.end(); return; }

      res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json; charset=utf-8' });
      // @deprecated R6-12: kept for compatibility — the UI no longer calls it
      const summarize = req.query.summarize === 'true';
      const writer = results.trackRun(req, res, summarize ? createSummarizeWriter(res, summarizeWindowMs, cmds.length) : createNDJSONWriter(res), cmds.length);
      let completed = 0;
      const pending = cmds.length;

      cmds.forEach(cmd => {
        const access = scriptLib.validateCommandAccess(cmd.name, server._hierarchy, commandsConfig);
        const allAllowedForServer = cmds.filter(c => scriptLib.validateCommandAccess(c.name, server._hierarchy, commandsConfig).allowed).map(c => c.name);
        const execCmdName = isAllMode ? cmd.name : commandName;
        const execCmdList = isAllMode ? allAllowedForServer : cmds.map(c => c.name);
        if (!access.allowed) {
          writer({
            _ssh_status: false,
            _ssh_error: 'Command not authorized on this server',
            server: { host: server.host, port: server.port || 22, user: server.user, name: server.name || '', platform: server.platform === 'linux' ? 'linux' : 'windows', site: server.siteName || '' },
            command_list: execCmdList,
            json_response: null,
            commandName: execCmdName
          });
          completed++;
          if (completed >= pending) res.end();
          return;
        }
        connectAndExecute(server, cmd, writer, execCmdName, execCmdList).then(() => {
          completed++;
          if (completed >= pending) res.end();
        });
      });
      return;
    }
  }

  const siteServer = allServers.find(s => s.siteId === siteId);
  if (siteServer) {
    // Feature 2: validate commandName
    const commandName = req.query.commandName || 'all';
    const validation = scriptLib.validateCommandName(commandName, commandsConfig);
    if (!validation.valid) {
      return res.status(500).json({ success: false, message: validation.message, reason: validation.reason });
    }
    const cmds = getCommandList(validation.scope);
    const isAllMode = commandName === 'all';

    if (cmds.length === 0) { res.end(); return; }

    res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json; charset=utf-8' });
    // @deprecated R6-12: kept for compatibility — the UI no longer calls it
    const summarize = req.query.summarize === 'true';
    const writer = results.trackRun(req, res, summarize ? createSummarizeWriter(res, summarizeWindowMs, cmds.length) : createNDJSONWriter(res), cmds.length);
    let completed = 0;
    const pending = cmds.length;

    cmds.forEach(cmd => {
      const access = scriptLib.validateCommandAccess(cmd.name, siteServer._hierarchy, commandsConfig);
      const allAllowedForServer = cmds.filter(c => scriptLib.validateCommandAccess(c.name, siteServer._hierarchy, commandsConfig).allowed).map(c => c.name);
      const execCmdName = isAllMode ? cmd.name : commandName;
      const execCmdList = isAllMode ? allAllowedForServer : cmds.map(c => c.name);
      if (!access.allowed) {
        writer({
          _ssh_status: false,
          _ssh_error: 'Command not authorized on this server',
          server: { host: siteServer.host, port: siteServer.port || 22, user: siteServer.user, name: siteServer.name || '', platform: siteServer.platform === 'linux' ? 'linux' : 'windows', site: siteServer.siteName || '' },
          command_list: execCmdList,
          json_response: null,
          commandName: execCmdName
        });
        completed++;
        if (completed >= pending) res.end();
        return;
      }
      connectAndExecute(siteServer, cmd, writer, execCmdName, execCmdList).then(() => {
        completed++;
        if (completed >= pending) res.end();
      });
    });
    return;
  }

  res.status(404).json({ success: false, message: 'Site not found' });
});

// GET /sites/site/:id/servers
app.get('/sites/site/:id/servers', (req, res) => {
  // Feature 1: require JSON format
  if (!requireJsonFormat(req, res)) return;
  const siteId = req.params.id;
  if (!siteId) return res.status(400).json({ success: false, message: 'Site ID is required' });

  const siteIndex = parseInt(siteId);
  if (!isNaN(siteIndex) && siteIndex >= 0 && siteIndex < totalSites) {
    const siteServers = siteIndexMap[siteIndex];
    if (siteServers && siteServers.length > 0) {
      // Feature 2: validate commandName
      const commandName = req.query.commandName || 'all';
      const validation = scriptLib.validateCommandName(commandName, commandsConfig);
      if (!validation.valid) {
        return res.status(500).json({ success: false, message: validation.message, reason: validation.reason });
      }
      const cmds = getCommandList(validation.scope);
      const isAllMode = commandName === 'all';

      // All (server, cmd) pairs; unauthorized ones get error chunks
      let pending = 0;
      const execPlan = [];
      siteServers.forEach(server => {
        cmds.forEach(cmd => {
          const access = scriptLib.validateCommandAccess(cmd.name, server._hierarchy, commandsConfig);
          execPlan.push({server, cmd, allowed: access.allowed});
          pending++;
        });
      });

      if (pending === 0) { res.end(); return; }

      res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json; charset=utf-8' });
      // @deprecated R6-12: kept for compatibility — the UI no longer calls it
      const summarize = req.query.summarize === 'true';
      const writer = results.trackRun(req, res, summarize ? createSummarizeWriter(res, summarizeWindowMs, pending) : createNDJSONWriter(res), pending);

      execPlan.forEach(({server, cmd, allowed}) => {
        const allAllowedForServer = cmds.filter(c => scriptLib.validateCommandAccess(c.name, server._hierarchy, commandsConfig).allowed).map(c => c.name);
        const execCmdName = isAllMode ? cmd.name : commandName;
        const execCmdList = isAllMode ? allAllowedForServer : cmds.map(c => c.name);
        if (!allowed) {
          writer({
            _ssh_status: false,
            _ssh_error: 'Command not authorized on this server',
            server: { host: server.host, port: server.port || 22, user: server.user, name: server.name || '', platform: server.platform === 'linux' ? 'linux' : 'windows', site: server.siteName || '' },
            command_list: execCmdList,
            json_response: null,
            commandName: execCmdName
          });
          pending--;
          if (pending <= 0) res.end();
          return;
        }
        connectAndExecute(server, cmd, writer, execCmdName, execCmdList).then(() => {
          pending--;
          if (pending <= 0) res.end();
        });
      });
      return;
    }
  }

  const siteServers = allServers.filter(s => s.siteId === siteId);
  if (siteServers.length > 0) {
    // Feature 2: validate commandName
    const commandName = req.query.commandName || 'all';
    const validation = scriptLib.validateCommandName(commandName, commandsConfig);
    if (!validation.valid) {
      return res.status(500).json({ success: false, message: validation.message, reason: validation.reason });
    }
    const cmds = getCommandList(validation.scope);
    const isAllMode = commandName === 'all';

    // All (server, cmd) pairs; unauthorized ones get error chunks
    let pending = 0;
    const execPlan = [];
    siteServers.forEach(server => {
      cmds.forEach(cmd => {
        const access = scriptLib.validateCommandAccess(cmd.name, server._hierarchy, commandsConfig);
        execPlan.push({server, cmd, allowed: access.allowed});
        pending++;
      });
    });

    if (pending === 0) { res.end(); return; }

    res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json; charset=utf-8' });
    // @deprecated R6-12: kept for compatibility — the UI no longer calls it
    const summarize = req.query.summarize === 'true';
    const writer = results.trackRun(req, res, summarize ? createSummarizeWriter(res, summarizeWindowMs, pending) : createNDJSONWriter(res), pending);

    execPlan.forEach(({server, cmd, allowed}) => {
      const allAllowedForServer = cmds.filter(c => scriptLib.validateCommandAccess(c.name, server._hierarchy, commandsConfig).allowed).map(c => c.name);
      const execCmdName = isAllMode ? cmd.name : commandName;
      const execCmdList = isAllMode ? allAllowedForServer : cmds.map(c => c.name);
      if (!allowed) {
        writer({
          _ssh_status: false,
          _ssh_error: 'Command not authorized on this server',
          server: { host: server.host, port: server.port || 22, user: server.user, name: server.name || '', platform: server.platform === 'linux' ? 'linux' : 'windows', site: server.siteName || '' },
          command_list: execCmdList,
          json_response: null,
          commandName: execCmdName
        });
        pending--;
        if (pending <= 0) res.end();
        return;
      }
      connectAndExecute(server, cmd, writer, execCmdName, execCmdList).then(() => {
        pending--;
        if (pending <= 0) res.end();
      });
    });
    return;
  }

  res.status(404).json({ success: false, message: 'No servers found for this site' });
});

// GET /sites/site/:id/servers/:name
app.get('/sites/site/:id/servers/:name', (req, res) => {
  // Feature 1: require JSON format
  if (!requireJsonFormat(req, res)) return;
  const siteId = req.params.id;
  const serverName = req.params.name;
  if (!siteId) return res.status(400).json({ success: false, message: 'Site ID is required' });

  const siteIndex = parseInt(siteId);
  if (!isNaN(siteIndex) && siteIndex >= 0 && siteIndex < totalSites) {
    const siteServers = siteIndexMap[siteIndex];
    if (siteServers) {
      const server = siteServers.find(s => s.name === serverName);
      if (server) {
        // Feature 2: validate commandName
        const commandName = req.query.commandName || 'all';
        const validation = scriptLib.validateCommandName(commandName, commandsConfig);
        if (!validation.valid) {
          return res.status(500).json({ success: false, message: validation.message, reason: validation.reason });
        }
        const cmds = getCommandList(validation.scope);
        const isAllMode = commandName === 'all';

        if (cmds.length === 0) { res.end(); return; }

        res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json; charset=utf-8' });
        // @deprecated R6-12: kept for compatibility — the UI no longer calls it
        const summarize = req.query.summarize === 'true';
        const writer = results.trackRun(req, res, summarize ? createSummarizeWriter(res, summarizeWindowMs, cmds.length) : createNDJSONWriter(res), cmds.length);
        let completed = 0;
        const pending = cmds.length;

        cmds.forEach(cmd => {
          const access = scriptLib.validateCommandAccess(cmd.name, server._hierarchy, commandsConfig);
          const allAllowedForServer = cmds.filter(c => scriptLib.validateCommandAccess(c.name, server._hierarchy, commandsConfig).allowed).map(c => c.name);
          const execCmdName = isAllMode ? cmd.name : commandName;
          const execCmdList = isAllMode ? allAllowedForServer : cmds.map(c => c.name);
          if (!access.allowed) {
            writer({
              _ssh_status: false,
              _ssh_error: 'Command not authorized on this server',
              server: { host: server.host, port: server.port || 22, user: server.user, name: server.name || '', platform: server.platform === 'linux' ? 'linux' : 'windows', site: server.siteName || '' },
              command_list: execCmdList,
              json_response: null,
              commandName: execCmdName
            });
            completed++;
            if (completed >= pending) res.end();
            return;
          }
          connectAndExecute(server, cmd, writer, execCmdName, execCmdList).then(() => {
            completed++;
            if (completed >= pending) res.end();
          });
        });
        return;
      }
    }
  }

  const siteServers = allServers.filter(s => s.siteId === siteId);
  const server = siteServers.find(s => s.name === serverName);
  if (server) {
    // Feature 2: validate commandName
    const commandName = req.query.commandName || 'all';
    const validation = scriptLib.validateCommandName(commandName, commandsConfig);
    if (!validation.valid) {
      return res.status(500).json({ success: false, message: validation.message, reason: validation.reason });
    }
    const cmds = getCommandList(validation.scope);
    const isAllMode = commandName === 'all';

    if (cmds.length === 0) { res.end(); return; }

    res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json; charset=utf-8' });
    // @deprecated R6-12: kept for compatibility — the UI no longer calls it
    const summarize = req.query.summarize === 'true';
    const writer = results.trackRun(req, res, summarize ? createSummarizeWriter(res, summarizeWindowMs, cmds.length) : createNDJSONWriter(res), cmds.length);
    let completed = 0;
    const pending = cmds.length;

    cmds.forEach(cmd => {
      const access = scriptLib.validateCommandAccess(cmd.name, server._hierarchy, commandsConfig);
      const allAllowedForServer = cmds.filter(c => scriptLib.validateCommandAccess(c.name, server._hierarchy, commandsConfig).allowed).map(c => c.name);
      const execCmdName = isAllMode ? cmd.name : commandName;
      const execCmdList = isAllMode ? allAllowedForServer : cmds.map(c => c.name);
      if (!access.allowed) {
        writer({
          _ssh_status: false,
          _ssh_error: 'Command not authorized on this server',
          server: { host: server.host, port: server.port || 22, user: server.user, name: server.name || '', platform: server.platform === 'linux' ? 'linux' : 'windows', site: server.siteName || '' },
          command_list: execCmdList,
          json_response: null,
          commandName: execCmdName
        });
        completed++;
        if (completed >= pending) res.end();
        return;
      }
      connectAndExecute(server, cmd, writer, execCmdName, execCmdList).then(() => {
        completed++;
        if (completed >= pending) res.end();
      });
    });
    return;
  }

  res.status(404).json({ success: false, message: 'Server not found in specified site' });
});

// ── Run selection (Round 4, contract R4-b) ────────────────────────────────
// GET /run (primary) + POST /run (JSON body alias, express.json limited to
// 32kb — scoped to this route only). Both share runHandler.
//
// Params: commands= (CSV), sites= (site ids; numeric index tolerated as a
// legacy alias), servers= (name, or 'siteId/name' when ambiguous), summarize=
// (bool), deprecated commandName= alias. Empty facet = all.
//
// Failures: 400 {success:false, reason:'selection.<code>', message, details?}
//   Codes, in frozen stage priority (R4-b-2 amends R4-b: sites+servers are
//   CONTAINED, not mutually exclusive — the exclusion code was REMOVED,
//   not aliased; planSelection does all of this math, this route stays a
//   thin wrapper):
//   too_large → command_conflict → invalid_server_spec →
//   unknown_command/no_commands_configured → unknown_site →
//   ambiguous_server/unknown_server → sites_not_covering
//     { servers: [uncovered specs, selection order],
//       sites: [selected site ids],
//       covered: [[siteId, name] resolved-ok pairs, resolution order] }
//   (contrast: the legacy /sites* routes 500 on a bad commandName)
//
// Success: 200 chunked NDJSON — one envelope per planned (server, command)
// pair in server-major order; a pair whose command is not allowed on the
// server emits a skip envelope (_skipped:true, _skip_reason:'not_allowed')
// with NO SSH attempt. expected = pairs.length, so the received===expected
// run-recording invariant holds (skips count in `failed` for KPI compat and
// additionally in the manifest's `skipped`/`skippedPairs`).

function failSelection(res, code, message, details) {
  const body = { success: false, reason: `selection.${code}`, message };
  if (details !== undefined) body.details = details;
  return res.status(400).json(body);
}

function runHandler(req, res) {
  if (!requireJsonFormat(req, res)) return;

  // GET is the primary surface; POST takes the same params from a JSON body
  // (body wins per-facet when present) as a URL-length escape hatch.
  const useBody = req.method === 'POST' && req.body && typeof req.body === 'object';
  const param = (k) => (useBody && req.body[k] !== undefined ? req.body[k] : req.query[k]);

  // URL-length guard (frozen: maxParamBytes) — GET query strings only.
  const urlBytes = Buffer.byteLength(req.originalUrl || req.url || '', 'utf8');
  if (urlBytes > selectionLib.SELECTION_LIMITS.maxParamBytes) {
    return failSelection(res, 'too_large',
      `Request URL is ${urlBytes} bytes, over the ${selectionLib.SELECTION_LIMITS.maxParamBytes}-byte limit — use POST /run`);
  }

  // Facet parse (CSV string or array; trim, drop empties, dedupe).
  const sel = { commands: [], sites: [], servers: [] };
  for (const facet of ['commands', 'sites', 'servers']) {
    const parsed = selectionLib.parseList(param(facet));
    if (!parsed.ok) {
      // Malformed facet value (e.g. a JSON array with non-scalar entries).
      // Mapped into the frozen invalid_server_spec family with the facet named.
      return failSelection(res, 'invalid_server_spec',
        `Malformed '${facet}' selection value (expected CSV string or string array)`,
        { facet });
    }
    sel[facet] = parsed.value;
  }

  // Deprecated single-command alias (legacy /sites* commandName).
  const rawCommandName = param('commandName');
  if (rawCommandName !== undefined) {
    if (typeof rawCommandName !== 'string' || rawCommandName === '') {
      return failSelection(res, 'command_conflict', "commandName alias must be a single command name or 'all'");
    }
    sel.commandName = rawCommandName;
  }

  // @deprecated R6-12: kept for compatibility — the UI no longer calls it
  const summarizeRaw = param('summarize');
  const summarize = summarizeRaw === 'true' || summarizeRaw === true;

  const syntax = selectionLib.validateSelectionSyntax(sel);
  if (!syntax.ok) {
    return failSelection(res, syntax.code, syntax.message, syntax.details);
  }

  // Legacy alias: numeric sites= values are site INDEXes (0-based) when no
  // site carries that literal id (an id matching literally always wins).
  const siteById = new Map(siteList.map(s => [String(s.id), s]));
  const aliasSites = sel.sites.map(id => {
    if (siteById.has(id)) return id;
    const idx = /^\d+$/.test(id) ? parseInt(id, 10) : NaN;
    if (Number.isInteger(idx) && idx >= 0 && idx < siteList.length) {
      return String(siteList[idx].id);
    }
    return id;
  });

  const plan = selectionLib.planSelection(
    { ...sel, sites: aliasSites },
    {
      knownSites: siteList.map(s => ({ id: s.id, name: s.name })),
      knownCommands: scriptLib.listCommandNames(command_list),
      servers: allServers,
      isAllowed: (sc, cmd) => scriptLib.validateCommandAccess(cmd, sc._hierarchy, commandsConfig).allowed
    }
  );
  if (!plan.ok) {
    return failSelection(res, plan.code, plan.message, plan.details);
  }

  res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json; charset=utf-8' });
  const tracker = results.trackRun(req, res,
    summarize ? createSummarizeWriter(res, summarizeWindowMs, plan.expected) : createNDJSONWriter(res),
    plan.expected,
    {
      selection: { sites: sel.sites, servers: sel.servers, commands: plan.commands, commandsAreExplicit: plan.commandsAreExplicit },
      commandNames: plan.commands,
      commandName: plan.commands.length === 1 ? plan.commands[0] : 'all'
    }
  );

  if (plan.expected === 0) { res.end(); return; }

  let pending = plan.expected;
  const entryByName = new Map(command_list.map(e => [e.name, e]));

  // Stream pairs in plan order (server-major). Allowed pairs run one envelope
  // per pair (commandName = the pair's command, commandList = [that command]);
  // skipped pairs emit a skip envelope and bump the tracker's skipped counter.
  for (const pair of plan.pairs) {
    if (pair.allowed) {
      connectAndExecute(pair.server, entryByName.get(pair.command), tracker, pair.command, [pair.command]).then(() => {
        pending--;
        if (pending <= 0) res.end();
      });
    } else {
      tracker(selectionLib.envelopeForSkip(pair.server, pair.command, { command_list: [pair.command], commandName: pair.command }));
      // Attribute from THIS pair's server (duplicate server names across
      // sites would misattribute a name-based find()).
      tracker.addSkipped({ server: pair.server.name, siteId: pair.server.siteId, command: pair.command, reason: 'not_allowed' });
      pending--;
      if (pending <= 0) res.end();
    }
  }
}

// GET /run + POST /run alias (an oversized POST body trips the express.json
// 32kb limit and is rejected by Express before runHandler runs).
app.get('/run', runHandler);
app.post(
  '/run',
  express.json({
    limit: '32kb',
    // Frozen R4-b shape: malformed/oversized bodies get the same JSON error
    // contract as every other selection failure (not Express HTML).
    type: () => true
  }),
  (err, req, res, next) => {
    if (err && (err.type === 'entity.parse.failed' || err.type === 'entity.too.large' || err instanceof SyntaxError)) {
      return res.status(err.type === 'entity.too.large' ? 413 : 400).json({
        success: false,
        reason: err.type === 'entity.too.large' ? 'selection.too_large' : 'selection.invalid_body',
        message: err.type === 'entity.too.large'
          ? 'request body exceeds the 32kb limit — use GET /run or narrow the selection'
          : 'request body is not valid JSON'
      });
    }
    next(err);
  },
  runHandler
);

// ── Past runs (read-only) ──────────────────────────────────────────────
// Exempt from requireJsonFormat (consistent with the root endpoint): these are
// pure reads of the shared results/ store, not execution endpoints.

// GET /results — list past runs (newest first)
app.get('/results', (req, res) => {
  const limit = req.query.limit;
  res.json({ success: true, runs: results.listRuns(limit) });
});

// GET /results/:id — one past run: manifest + its stored NDJSON envelopes
app.get('/results/:id', (req, res) => {
  const run = results.loadRun(req.params.id);
  if (!run) return res.status(404).json({ success: false, message: 'Run not found' });
  res.json({ success: true, manifest: run.manifest, results: run.results });
});

// ── R4-c: auth routes ────────────────────────────────────────────────────

function authNotConfiguredBody() {
  return {
    success: false,
    code: 'auth_not_configured',
    message: `${path.basename(authLib.USERS_FILE)} not found — run: npm run add-user <username>`
  };
}

// POST /auth/login {username, password}
//   200 {success, user:{username, displayName, role}} + Set-Cookie
//   401 invalid_credentials — IDENTICAL body for unknown user AND wrong
//       password (anti-enumeration; dummy scrypt round on unknown users)
//   503 auth_not_configured / auth_misconfigured
app.post('/auth/login', (req, res) => {
  const st = authLib.authState();
  if (st.state === 'not_configured' || st.state === 'disabled') {
    return res.status(503).json(authNotConfiguredBody());
  }
  if (st.state === 'misconfigured') {
    return res.status(503).json({ success: false, code: 'auth_misconfigured', message: `Authentication is misconfigured — ${st.error}` });
  }
  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  const { username, password } = body;
  if (typeof username !== 'string' || typeof password !== 'string' ||
      !authLib.verifyCredentials(username, password)) {
    return res.status(401).json({ success: false, code: 'invalid_credentials', message: 'Invalid username or password' });
  }
  const user = st.users.find(u => u.username === username);
  const token = authLib.issueToken({ u: user.username, r: user.role });
  res.setHeader('Set-Cookie', authLib.cookieValue(token, authLib.TTL_HOURS * 3600));
  res.status(200).json({
    success: true,
    user: { username: user.username, displayName: user.displayName !== undefined ? user.displayName : null, role: user.role || 'user' }
  });
});

// POST /auth/logout — tolerant: clears the cookie and returns 200 even when
// the presented cookie is expired/invalid (logout must always work).
app.post('/auth/logout', (req, res) => {
  res.setHeader('Set-Cookie', authLib.clearCookie());
  res.status(200).json({ success: true });
});

// GET /auth/status?format=json — always 200 when auth is configured
// {success, authenticated, user|null}; 503 when not configured/misconfigured.
app.get('/auth/status', (req, res) => {
  if (!requireJsonFormat(req, res)) return;
  const st = authLib.authState();
  if (st.state === 'misconfigured') {
    return res.status(503).json({ success: false, code: 'auth_misconfigured', message: `Authentication is misconfigured — ${st.error}` });
  }
  if (st.state !== 'ok') return res.status(503).json(authNotConfiguredBody());
  if (req.user) return res.json({ success: true, authenticated: true, user: req.user });
  res.json({ success: true, authenticated: false, user: null });
});

// ── R4-c: run sharing (auth-gated) ───────────────────────────────────────
// POST   /results/:id/share?format=json → mint (idempotent) or re-mint after
//        revocation: 200 {success, token, sharePath:'/runs#/<token>'} | 404
// DELETE /results/:id/share?format=json → revoke: 200 {success:true} | 404
// GET    /results/:id/share?format=json → 200 {success, token|null, revoked}
// R7-a: route-scoped JSON body parser — the repo policy is NO global body
// parser (see line ~557); the share pick is a tiny { defaultChart } object.
app.post('/results/:id/share', express.json({ limit: '32kb' }), (req, res) => {
  if (!requireJsonFormat(req, res)) return;
  const run = results.loadRun(req.params.id);
  if (!run) return res.status(404).json({ success: false, message: 'Run not found' });
  // R7-a: optional { defaultChart: {command, field} | null } — the plot the
  // PUBLIC viewer lands on (null/absent → the general pie / summary donut).
  const hasDC = req.body && typeof req.body === 'object' && 'defaultChart' in req.body;
  let dc;
  try { dc = shareLib.normalizeDefaultChart(hasDC ? req.body.defaultChart : undefined); } catch (e) {
    return res.status(400).json({ success: false, reason: 'invalid_default_chart', message: e.message });
  }
  // Existence validation against the RUN's recorded rows (the same key space
  // the viewer's chart field selector offers): command must appear in the
  // run; field must be a scalar key of that command's json_response (array
  // envelopes expand per element; summarizer `_items` arrays too).
  if (dc) {
    const fieldsByCommand = new Map();
    for (const row of (run.results || [])) {
      const cmd = row && row.commandName;
      if (!cmd) continue;
      if (!fieldsByCommand.has(cmd)) fieldsByCommand.set(cmd, new Set());
      const set = fieldsByCommand.get(cmd);
      const addObj = o => {
        if (!o || typeof o !== 'object' || Array.isArray(o)) return;
        for (const k of Object.keys(o)) {
          if (k !== '_items' && (o[k] === null || typeof o[k] !== 'object')) set.add(k);
        }
      };
      const jr = row.json_response;
      if (Array.isArray(jr)) jr.forEach(addObj);
      else if (jr && typeof jr === 'object') {
        addObj(jr);
        if (Array.isArray(jr._items)) jr._items.forEach(addObj);
      }
    }
    if (!fieldsByCommand.has(dc.command)) {
      return res.status(400).json({ success: false, reason: 'invalid_default_chart', message: `defaultChart.command '${dc.command}' is not a command recorded in this run` });
    }
    if (!fieldsByCommand.get(dc.command).has(dc.field)) {
      return res.status(400).json({ success: false, reason: 'invalid_default_chart', message: `defaultChart.field '${dc.field}' is not a field of '${dc.command}' in this run` });
    }
  }
  let token;
  try { token = shareLib.create(req.params.id, hasDC ? dc : undefined); } catch (e) {
    return res.status(400).json({ success: false, message: e.message });
  }
  res.json({ success: true, token, sharePath: `/runs#${token}` });
});

app.delete('/results/:id/share', (req, res) => {
  if (!requireJsonFormat(req, res)) return;
  const run = results.loadRun(req.params.id);
  if (!run) return res.status(404).json({ success: false, message: 'Run not found' });
  shareLib.revokeForRun(req.params.id);
  res.json({ success: true });
});

app.get('/results/:id/share', (req, res) => {
  if (!requireJsonFormat(req, res)) return;
  const run = results.loadRun(req.params.id);
  if (!run) return res.status(404).json({ success: false, message: 'Run not found' });
  const found = shareLib.lookup(req.params.id);
  res.json({ success: true, token: found.token, revoked: found.revoked, defaultChart: found.defaultChart ?? null });
});

// ── R4-c: public share view (NO auth — the token IS the access) ──────────
// GET /public/results/:token → 200 {success, manifest, results, commandCharts}
//   commandCharts is resolved server-side at request time via
//   buildSchemas(commandsConfig, <commands present in the run>) so the public
//   view renders tables + charts identically to the authenticated view;
//   a run with no recorded envelopes falls back to all configured commands.
//   404 {success:false, message:'Run not found or share link revoked'}
// The token rides in the URL hash on the frontend (/runs#/<token>), so it
// never appears in the request path or access logs.
app.get('/public/results/:token', (req, res) => {
  const entry = shareLib.getEntry(req.params.token);
  if (!entry) return res.status(404).json({ success: false, message: 'Run not found or share link revoked' });
  const run = results.loadRun(entry.runId);
  if (!run) return res.status(404).json({ success: false, message: 'Run not found or share link revoked' });
  const commandsPresent = [...new Set(run.results.map(r => r && r.commandName).filter(c => typeof c === 'string' && c !== ''))];
  const commandCharts = schemaLib.buildSchemas(
    commandsConfig,
    commandsPresent.length > 0 ? commandsPresent : scriptLib.listCommandNames(command_list)
  );
  // R7-a: the sharer's default-plot pick rides the payload (null → the
  // viewer lands on the general pie / summary donut, as before).
  res.json({ success: true, manifest: run.manifest, results: run.results, commandCharts, defaultChart: entry.defaultChart ?? null });
});

// Start server only when run directly (testable: require('./server') gets app without starting)
const PORT = process.env.PORT || 3000;

/**
 * Module-level start function — extracted for testability.
 */
function startServer() {
  results.pruneRuns();
  // R4-c fail-fast: a users file present with a missing/short AUTH_SECRET —
  // or a store that fails validation (plaintext password / malformed entry)
  // — refuses to boot with a clear message instead of serving traffic.
  authLib.checkBootConfig();
  app.listen(PORT, () => {
    console.log(`Express.js API server running on port ${PORT}`);
    if (mockMode) {
      console.log('MOCK MODE enabled — responding from mock_data/ (no real SSH connections are made)');
    }
  });
  // Feature 4: SIGINT handler closes active connections before exiting
  process.on('SIGINT', () => {
    console.log('Shutting down Express.js API server');
    for (const c of activeClients) { try { c.close(); } catch (e) {} }
    activeClients.clear();
    process.exit(0);
  });
}

/**
 * Parse NDJSON wire format: `<hex-length>\r\n<json-line>\r\n`
 * Returns an array of parsed JSON objects from the wire string.
 * (hexlen counts the JSON line INCLUDING its trailing newline)
 */
function parseNDJSONWire(raw) {
  const lines = raw.split('\n').filter(l => l.trim());
  return lines.map(l => JSON.parse(l));
}

if (require.main === module) startServer();

module.exports = { app, startServer, loadScripts: () => {}, getCommandList, connectAndExecute, createNDJSONWriter, createSummarizeWriter, requireJsonFormat, commandsConfig, summarizeWindowMs, getState: () => ({ allServers, totalSites, siteList, command_list, convertToJson, queueLength, serverQueueLength, mockMode, summarizeWindowMs, activeConnections: activeClients.size }), MOCK_ERROR_RE, parseNDJSONWire, getMockErrors: () => mockErrors, getMockSuccessKeys: () => Object.keys(mockSuccessRaw), results, auth: authLib, share: shareLib, runHandler, decodeSshBytes: decodeLib.decodeSshBytes, stripBom: decodeLib.stripBom, finalizeOutput };
