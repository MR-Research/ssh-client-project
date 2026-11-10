'use strict';

const fs = require('fs');
const path = require('path');

const projectRoot = path.join(__dirname, '..');

/**
 * Resolve a script file path by name and platform.
 * @param {string} name
 * @param {'ps1'|'bash'} platform
 * @returns {string|null}
 */
function resolveScriptPath(name, platform) {
  if (!name || typeof name !== 'string' || !/^[A-Za-z0-9_-]+$/.test(name)) {
    return null;
  }
  let ext;
  if (platform === 'ps1') {
    ext = 'ps1';
  } else if (platform === 'bash') {
    ext = 'sh';
  } else {
    return null;
  }
  return path.join(projectRoot, 'scripts', platform, name + '.' + ext);
}

/**
 * Load script content from disk. Returns utf8 content or null. Never throws.
 * @param {string} name
 * @param {'ps1'|'bash'} platform
 * @returns {string|null}
 */
function loadScriptContent(name, platform) {
  const filePath = resolveScriptPath(name, platform);
  if (!filePath) return null;
  try {
    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, 'utf8');
    }
  } catch (e) {
    // ignore
  }
  return null;
}

/**
 * Build the command list array from the raw commands config.
 * @param {object} commandsConfig - the parsed commands.json object ({commands, default, require_converttojson})
 * @returns {Array<{name:string, windows:string|null, linux:string|null}>}
 */
function buildCommandList(commandsConfig) {
  const entries = [];
  const commands = commandsConfig && commandsConfig.commands;
  if (!commands) return entries;

  for (const [name, cmd] of Object.entries(commands)) {
    const guarded = cmd && typeof cmd === 'string' && /^[A-Za-z0-9_-]+$/.test(cmd) && cmd.length >= 1 && cmd.length <= 100;

    let windows = null;
    let linux = null;

    // Try to load actual script content
    const ps1Content = loadScriptContent(name, 'ps1');
    if (ps1Content !== null) {
      windows = ps1Content;
      if (commandsConfig.require_converttojson && !windows.includes('ConvertTo-Json')) {
        windows = windows + ' | ConvertTo-Json';
      }
    } else if (guarded) {
      // No ps1 file found, fall back to legacy guarded behavior
      if (commandsConfig.require_converttojson) {
        windows = cmd + ' | ConvertTo-Json';
      } else {
        windows = cmd;
      }
    } else {
      // Not guarded — raw cmd as-is (no append), matching old code
      windows = cmd;
    }

    const bashContent = loadScriptContent(name, 'bash');
    if (bashContent !== null) {
      linux = bashContent;
      // Never modify bash scripts
    }

    entries.push({ name, windows, linux });
  }

  return entries;
}

/**
 * Get command list entries filtered by scope.
 * @param {string} scope
 * @param {Array} commandList - the array from buildCommandList
 * @returns {Array}
 */
function getCommandList(scope, commandList) {
  if (scope === 'all') {
    return commandList;
  }
  const entry = commandList.find(e => e.name === scope);
  if (entry) {
    return [entry];
  }
  // Unknown scope becomes a raw windows command (preserving old behavior)
  return [{ name: scope, windows: scope, linux: null }];
}

/**
 * Resolve the actual command string for a given server from a command list entry.
 * @param {object} entry - {name, windows, linux}
 * @param {object} server - {platform, ...}
 * @returns {string}
 */
function resolveCommandForServer(entry, server) {
  const platform = (server && server.platform) === 'linux' ? 'linux' : 'windows';
  const preferred = entry[platform];
  if (preferred) return preferred;
  const fallback = entry[platform === 'linux' ? 'windows' : 'linux'];
  if (fallback) return fallback;
  return entry.name;
}

/**
 * Return just the command names from the command list array.
 * @param {Array} commandList
 * @returns {string[]}
 */
function listCommandNames(commandList) {
  return commandList.map(e => e.name);
}

module.exports = {
  resolveScriptPath,
  loadScriptContent,
  buildCommandList,
  getCommandList,
  resolveCommandForServer,
  listCommandNames
};
