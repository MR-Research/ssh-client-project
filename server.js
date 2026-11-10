require('dotenv');

// Dependencies
const express = require('express');
const fs = require('fs');
const path = require('path');
const { Client } = require('ssh2');

// Load configuration from dotenv - Queue system settings
const queueLength = parseInt(process.env.QUEUE_LENGTH) || 5;
const serverQueueLength = parseInt(process.env.SERVER_QUEUE_LENGTH) || 3;
let activeConnections = 0;
let serverActiveConnections = 0;
const pendingConnectionCallbacks = [];
const pendingServerCallbacks = [];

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

// Load server configuration from JSON file
const serversConfigPath = path.join(__dirname, 'servers.json');
let allServers = [];
let totalSites = 0;
let siteIndexMap = {};

try {
  const configData = fs.readFileSync(serversConfigPath, 'utf8');
  const config = JSON.parse(configData);
  
  if (config.sites && Array.isArray(config.sites)) {
    totalSites = config.sites.length;
    config.sites.forEach((site, siteIdx) => {
      if (site.servers && Array.isArray(site.servers)) {
        site.servers.forEach(server => {
          server.siteName = site.site.name;
          server.siteId = site.site.id;
          server.siteTimezone = site.site.timezone || '';
          allServers.push(server);
          if (!siteIndexMap[siteIdx]) {
            siteIndexMap[siteIdx] = [];
          }
          siteIndexMap[siteIdx].push(server);
        });
      }
    });
  }
  console.log(`Loaded ${allServers.length} server(s) from ${serversConfigPath}`);
  console.log(`Total sites: ${totalSites}`);
} catch (e) {
  console.warn(`Could not read servers config: ${e.message}. Using empty server list.`);
}

// Load command configuration from JSON file
const commandsConfigPath = path.join(__dirname, 'commands.json');
let commands = {};
let command_list = [];
let scriptsFolder = path.join(__dirname, 'scripts');
let convertToJson = false;
let originalCommandNames = [];

try {
  const commandsData = fs.readFileSync(commandsConfigPath, 'utf8');
  const commandsConfig = JSON.parse(commandsData);
  commands = commandsConfig.commands || {};
  originalCommandNames = Object.keys(commands);
  command_list = Object.values(commands);
  convertToJson = !!commandsConfig.require_converttojson;
  console.log(`Loaded ${command_list.length} command(s) from ${commandsConfigPath}`);
} catch (e) {
  console.warn(`Could not read commands config: ${e.message}. Using empty command list.`);
}

// Load .ps1 scripts from /scripts folder and replace command names with file contents
function loadScripts() {
  command_list = command_list.map((cmd, index) => {
    const originalName = originalCommandNames[index] || cmd;
    if (cmd && !cmd.match(/[|;&$`]/) && cmd.length > 0 && cmd.length < 100) {
      const scriptPath = path.join(scriptsFolder, originalName + '.ps1');
      if (fs.existsSync(scriptPath)) {
        return fs.readFileSync(scriptPath, 'utf8');
      }
    }
    if (convertToJson && cmd && !cmd.includes('ConvertTo-Json')) {
      return cmd + ' | ConvertTo-Json';
    }
    return cmd;
  });
}

/**
 * Get command list based on scope
 * - 'all' returns all processed commands from command_list
 * - Specific scope returns the processed code for that command, or the name if not found
 */
function getCommandList(scope) {
  if (scope === 'all') {
    return command_list;
  }
  const originalIndex = originalCommandNames.indexOf(scope);
  if (originalIndex >= 0 && originalIndex < command_list.length) {
    return [command_list[originalIndex]];
  }
  const matched = command_list.find(cmd => cmd === scope);
  return matched ? [matched] : [scope];
}

// Create a NDJSON writer function
function createNDJSONWriter(res) {
  return function writeNDJSON(result) {
    const line = JSON.stringify(result) + '\n';
    const hexLength = line.length.toString(16);
    res.write(`${hexLength}\r\n${line}\r\n`);
  };
}

/**
 * Connect to an SSH server and execute a command
 * Uses connection and server queues to limit concurrency
 * commandName: the name of the command being executed (for response metadata)
 * commandList: array of command list for this specific chunk (single command per chunk when commandName=all)
 */
function connectAndExecute(server, command, writeNDJSON, commandName, commandList) {
  return new Promise((resolve) => {
    queueConnection().then(() => {
      serverQueue().then(() => {
        const conn = new Client();
        let serverConfig = { ...server };
        // Use provided commandList, or default to [command] for single-chunk responses
        const cl = commandList || [command];
        let response = {
          _ssh_status: false,
          _ssh_error: null,
          server: {
            host: server.host,
            port: server.port || 22,
            user: server.user,
            name: server.name || server.siteName || ''
          },
          command_list: cl,
          json_response: null,
          commandName: commandName || 'all'
        };

        conn.on('ready', () => {
          console.log(`SSH Connection established to ${server.name}`);

          conn.exec(command, (err, stream) => {
            if (err) {
              console.error(`Error executing command on ${server.name}:`, err);
              response._ssh_error = err.message;
              response._ssh_status = false;
              dequeueConnection();
              serverDequeue();
              if (writeNDJSON) writeNDJSON(response);
              resolve(response);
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

            stream.on('close', (code, signal) => {
              if (output.trim()) {
                try {
                  response.json_response = JSON.parse(output);
                  response._ssh_status = true;
                } catch (e) {
                  response._ssh_status = false;
                  response._ssh_error = 'Output is not valid JSON';
                }
              }

              if (!response._ssh_status && !stderr.trim() && !output.trim()) {
                response._ssh_error = 'No output received';
              } else if (!response._ssh_status && stderr.trim()) {
                response._ssh_error = stderr;
              }

              dequeueConnection();
              serverDequeue();
              if (writeNDJSON) writeNDJSON(response);
              resolve(response);
            });
          }).on('error', (err) => {
            console.error(`SSH Connection error to ${server.name}:`, err);
            response._ssh_error = err.message;
            response._ssh_status = false;
            dequeueConnection();
            serverDequeue();
            if (writeNDJSON) writeNDJSON(response);
            resolve(response);
          });
        }).on('error', (err) => {
          console.error(`SSH Client error for ${server.name}:`, err);
          response._ssh_error = err.message;
          response._ssh_status = false;
          dequeueConnection();
          serverDequeue();
          if (writeNDJSON) writeNDJSON(response);
          resolve(response);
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
      sites.push({ id: server.siteId, name: server.siteName, timezone: server.siteTimezone, servers: [server.name] });
    } else {
      if (!existingSite.servers.includes(server.name)) {
        existingSite.servers.push(server.name);
      }
    }
  });
  const availableCommands = command_list.length > 0 ? command_list : ['get_proc_matlab'];
  res.json({ success: true, totalSites: totalSites, siteIdentifiers: sites, availableServers: allServers.map(s => s.name), availableCommands: availableCommands });
});

// GET /sites
app.get('/sites', (req, res) => {
  const commandName = req.query.commandName || 'all';
  const cmds = getCommandList(commandName);
  
  res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' });
  const writer = createNDJSONWriter(res);
  let pending = allServers.length * cmds.length;
  
  if (pending === 0) {
    res.end();
    return;
  }
  
  // When commandName='all', each chunk shows one command with its name
  const isAllMode = commandName === 'all';
  
  allServers.forEach(server => {
    cmds.forEach((cmd, cmdIndex) => {
      // When in 'all' mode, each chunk gets its own commandName and command_list
      const execCmdName = isAllMode ? originalCommandNames[cmdIndex] : commandName;
      const execCmdList = isAllMode ? [cmd] : cmds;
      
      connectAndExecute(server, cmd, writer, execCmdName, execCmdList).then(() => {
        pending--;
        if (pending <= 0) res.end();
      });
    });
  });
});

// GET /sites/site/:id
app.get('/sites/site/:id', (req, res) => {
  const siteId = req.params.id;
  if (!siteId) return res.status(400).json({ success: false, message: 'Site ID is required' });
  
  const siteIndex = parseInt(siteId);
  if (!isNaN(siteIndex) && siteIndex >= 0 && siteIndex < totalSites) {
    const siteServers = siteIndexMap[siteIndex];
    if (siteServers && siteServers.length > 0) {
      const server = siteServers[0];
      const commandName = req.query.commandName || 'all';
      const cmds = getCommandList(commandName);
      
      res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' });
      const writer = createNDJSONWriter(res);
      let pending = cmds.length;
      let completed = 0;
      
      if (pending === 0) { res.end(); return; }
      
      const isAllMode = commandName === 'all';
      
      cmds.forEach((cmd, cmdIndex) => {
        const execCmdName = isAllMode ? originalCommandNames[cmdIndex] : commandName;
        const execCmdList = isAllMode ? [cmd] : cmds;
        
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
    const commandName = req.query.commandName || 'all';
    const cmds = getCommandList(commandName);
    
    res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' });
    const writer = createNDJSONWriter(res);
    let pending = cmds.length;
    let completed = 0;
    
    if (pending === 0) { res.end(); return; }
    
    const isAllMode = commandName === 'all';
    
    cmds.forEach((cmd, cmdIndex) => {
      const execCmdName = isAllMode ? originalCommandNames[cmdIndex] : commandName;
      const execCmdList = isAllMode ? [cmd] : cmds;
      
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
  const siteId = req.params.id;
  if (!siteId) return res.status(400).json({ success: false, message: 'Site ID is required' });
  
  const siteIndex = parseInt(siteId);
  if (!isNaN(siteIndex) && siteIndex >= 0 && siteIndex < totalSites) {
    const siteServers = siteIndexMap[siteIndex];
    if (siteServers && siteServers.length > 0) {
      const commandName = req.query.commandName || 'all';
      const cmds = getCommandList(commandName);
      
      res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' });
      const writer = createNDJSONWriter(res);
      let pending = siteServers.length * cmds.length;
      let completed = 0;
      
      if (pending === 0) { res.end(); return; }
      
      const isAllMode = commandName === 'all';
      
      siteServers.forEach(server => {
        cmds.forEach((cmd, cmdIndex) => {
          const execCmdName = isAllMode ? originalCommandNames[cmdIndex] : commandName;
          const execCmdList = isAllMode ? [cmd] : cmds;
          
          connectAndExecute(server, cmd, writer, execCmdName, execCmdList).then(() => {
            completed++;
            if (pending <= 0) res.end();
          });
        });
      });
      return;
    }
  }
  
  const siteServers = allServers.filter(s => s.siteId === siteId);
  if (siteServers.length > 0) {
    const commandName = req.query.commandName || 'all';
    const cmds = getCommandList(commandName);
    
    res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' });
    const writer = createNDJSONWriter(res);
    let pending = siteServers.length * cmds.length;
    let completed = 0;
    
    if (pending === 0) { res.end(); return; }
    
    const isAllMode = commandName === 'all';
    
    siteServers.forEach(server => {
      cmds.forEach((cmd, cmdIndex) => {
        const execCmdName = isAllMode ? originalCommandNames[cmdIndex] : commandName;
        const execCmdList = isAllMode ? [cmd] : cmds;
        
        connectAndExecute(server, cmd, writer, execCmdName, execCmdList).then(() => {
          completed++;
          if (pending <= 0) res.end();
        });
      });
    });
    return;
  }
  
  res.status(404).json({ success: false, message: 'No servers found for this site' });
});

// GET /sites/site/:id/servers/:name
app.get('/sites/site/:id/servers/:name', (req, res) => {
  const siteId = req.params.id;
  const serverName = req.params.name;
  if (!siteId) return res.status(400).json({ success: false, message: 'Site ID is required' });
  
  const siteIndex = parseInt(siteId);
  if (!isNaN(siteIndex) && siteIndex >= 0 && siteIndex < totalSites) {
    const siteServers = siteIndexMap[siteIndex];
    if (siteServers) {
      const server = siteServers.find(s => s.name === serverName);
      if (server) {
        const commandName = req.query.commandName || 'all';
        const cmds = getCommandList(commandName);
        
        res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' });
        const writer = createNDJSONWriter(res);
        let pending = cmds.length;
        let completed = 0;
        
        if (pending === 0) { res.end(); return; }
        
        const isAllMode = commandName === 'all';
        
        cmds.forEach((cmd, cmdIndex) => {
          const execCmdName = isAllMode ? originalCommandNames[cmdIndex] : commandName;
          const execCmdList = isAllMode ? [cmd] : cmds;
          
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
    const commandName = req.query.commandName || 'all';
    const cmds = getCommandList(commandName);
    
    res.writeHead(200, { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' });
    const writer = createNDJSONWriter(res);
    let pending = cmds.length;
    let completed = 0;
    
    if (pending === 0) { res.end(); return; }
    
    const isAllMode = commandName === 'all';
    
    cmds.forEach((cmd, cmdIndex) => {
      const execCmdName = isAllMode ? originalCommandNames[cmdIndex] : commandName;
      const execCmdList = isAllMode ? [cmd] : cmds;
      
      connectAndExecute(server, cmd, writer, execCmdName, execCmdList).then(() => {
        completed++;
        if (completed >= pending) res.end();
      });
    });
    return;
  }
  
  res.status(404).json({ success: false, message: 'Server not found in specified site' });
});

// Start server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Express.js API server running on port ${PORT}`);
  loadScripts();
});

process.on('SIGINT', () => {
  console.log('Shutting down Express.js API server');
  process.exit(0);
});
