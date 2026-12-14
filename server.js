const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

// Mock mode config
const mockMode = process.env.MOCK_MODE === '1' || process.env.MOCK_MODE === 'true';
const mockLatencyMs = parseInt(process.env.MOCK_LATENCY_MS, 10) || 100;

// Summarize mode: time window (ms) used to batch results that arrive close
// together into a single aggregated NDJSON line. Reduces bandwidth / round-trips.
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
  let parsed = null;
  if (output.trim()) {
    try { parsed = JSON.parse(output); } catch (e) { parsed = null; }
  }
  if (parsed !== null) {
    response.json_response = parsed;
    response._ssh_status = true;
  } else {
    response._ssh_status = false;
    response.json_response = null;
    if (stderr.trim()) {
      response._ssh_error = stderr.trim();
    } else if (output.trim()) {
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

            let output = '';
            let stderr = '';

            stream.on('data', (data) => {
              output += data.toString();
            });

            stream.on('stderr', (data) => {
              stderr += data.toString();
            });

            // Feature 5: deterministic error capture in stream close handler
            stream.on('close', (code, signal) => {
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
  const availableServersDetailed = allServers.map(s => ({
    name: s.name || '',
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

  res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' });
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

      res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' });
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

    res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' });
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

      res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' });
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

    res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' });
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

        res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' });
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

    res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' });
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

// Start server only when run directly (testable: require('./server') gets app without starting)
const PORT = process.env.PORT || 3000;

/**
 * Module-level start function — extracted for testability.
 */
function startServer() {
  results.pruneRuns();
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

module.exports = { app, startServer, loadScripts: () => {}, getCommandList, connectAndExecute, createNDJSONWriter, createSummarizeWriter, requireJsonFormat, commandsConfig, summarizeWindowMs, getState: () => ({ allServers, totalSites, command_list, convertToJson, queueLength, serverQueueLength, mockMode, summarizeWindowMs, activeConnections: activeClients.size }), MOCK_ERROR_RE, parseNDJSONWire, getMockErrors: () => mockErrors, getMockSuccessKeys: () => Object.keys(mockSuccessRaw), results };
