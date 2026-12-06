'use strict';

const fs = require('fs');
const path = require('path');

const projectRoot = path.join(__dirname, '..');

/**
 * Reserved words that must never be accepted as a commandName value.
 * Merged union of bash reserved words and PowerShell keywords (deduplicated, lowercase).
 */
const RESERVED_WORDS = new Set([
  'begin','break','case','catch','class','continue','defined','desktop','do','done',
  'dynamicparam','else','elif','end','exit','filter','finally','for','foreach','fi',
  'from','function','if','in','param','process','return','select','switch','then',
  'throw','time','trap','try','while','workflow'
]);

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
 * Wrap PowerShell script content in a `powershell -EncodedCommand` invocation.
 * Uses base64(UTF-16LE) encoding to avoid all quoting/escaping issues when
 * sent via SSH conn.exec() on Windows (which defaults to cmd.exe).
 * @param {string} ps1Content - raw PowerShell script text
 * @returns {string} single-line command: powershell -NonInteractive -ExecutionPolicy Bypass -EncodedCommand <b64>
 */
function wrapPowerShellCommand(ps1Content) {
  const encoded = Buffer.from(ps1Content, 'utf16le').toString('base64');
  return `powershell -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encoded}`;
}

/**
 * Resolve the effective per-command settings, falling back to globals.
 * Command values in commands.json can be:
 *   - string: legacy format (just the script name)
 *   - object: {script, powershell_wrapper?, require_converttojson?}
 * @param {string|object} cmd - the command value from commands.json
 * @param {object} commandsConfig - the full config (for global fallbacks)
 * @returns {{scriptName:string, powershellWrapper:boolean, requireConvertToJson:boolean}}
 */
function resolveCommandSettings(cmd, commandsConfig) {
  if (typeof cmd === 'string') {
    return {
      scriptName: cmd,
      powershellWrapper: !!commandsConfig.powershell_wrapper,
      requireConvertToJson: !!commandsConfig.require_converttojson,
    };
  }
  if (cmd && typeof cmd === 'object') {
    const scriptName = typeof cmd.script === 'string' ? cmd.script : null;
    return {
      scriptName,
      powershellWrapper: cmd.powershell_wrapper !== undefined ? !!cmd.powershell_wrapper : !!commandsConfig.powershell_wrapper,
      requireConvertToJson: cmd.require_converttojson !== undefined ? !!cmd.require_converttojson : !!commandsConfig.require_converttojson,
    };
  }
  return { scriptName: null, powershellWrapper: !!commandsConfig.powershell_wrapper, requireConvertToJson: !!commandsConfig.require_converttojson };
}

/**
 * Build the command list array from the raw commands config.
 * @param {object} commandsConfig - the parsed commands.json object
 *   ({commands, default, require_converttojson, powershell_wrapper})
 * @returns {Array<{name:string, windows:string|null, linux:string|null}>}
 */
function buildCommandList(commandsConfig) {
  const entries = [];
  const commands = commandsConfig && commandsConfig.commands;
  if (!commands) return entries;

  for (const [name, cmd] of Object.entries(commands)) {
    const settings = resolveCommandSettings(cmd, commandsConfig);
    const scriptName = settings.scriptName || name;
    const guarded = /^[A-Za-z0-9_-]+$/.test(scriptName) && scriptName.length >= 1 && scriptName.length <= 100;

    let windows = null;
    let linux = null;

    // Try to load actual script content
    const ps1Content = loadScriptContent(scriptName, 'ps1');
    if (ps1Content !== null) {
      if (settings.requireConvertToJson && !ps1Content.includes('ConvertTo-Json')) {
        windows = ps1Content + ' | ConvertTo-Json';
      } else {
        windows = ps1Content;
      }
      // Apply PowerShell wrapper if configured (global or per-command)
      if (settings.powershellWrapper) {
        windows = wrapPowerShellCommand(windows);
      }
    } else if (guarded) {
      // No ps1 file found, fall back to legacy guarded behavior
      if (settings.requireConvertToJson) {
        windows = scriptName + ' | ConvertTo-Json';
      } else {
        windows = scriptName;
      }
      if (settings.powershellWrapper) {
        windows = wrapPowerShellCommand(windows);
      }
    } else {
      // Not guarded — raw cmd as-is (no append), matching old code
      windows = typeof cmd === 'string' ? cmd : scriptName;
      if (settings.powershellWrapper) {
        windows = wrapPowerShellCommand(windows);
      }
    }

    const bashContent = loadScriptContent(scriptName, 'bash');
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
 * @returns {Array} - known scopes return matching entries; unknown scopes return [] because
 *                    the server validates commandName before calling getCommandList
 */
function getCommandList(scope, commandList) {
  if (scope === 'all') {
    return commandList;
  }
  const entry = commandList.find(e => e.name === scope);
  if (entry) {
    return [entry];
  }
  // Unknown scope — return empty array (server validates commandName before calling)
  return [];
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

/**
 * Validate a commandName URL query value.
 * The value is an ALIAS that must match a key in commands.json's "commands" map —
 * it is never used as the raw command/script to execute.
 * @param {string} value - raw URL query value
 * @param {object} commandsConfig - parsed commands.json ({commands, default, require_converttojson})
 * @returns {{valid:boolean, reason?:string, scope?:string, message?:string}}
 */
function validateCommandName(value, commandsConfig) {
  if (typeof value !== 'string' || value.length === 0) {
    return { valid: false, reason: 'invalid_characters', message: 'commandName must be a non-empty string' };
  }
  if (value === 'all') {
    return { valid: true, scope: 'all' };
  }
  if (!/^[A-Za-z0-9_]+$/.test(value)) {
    return { valid: false, reason: 'invalid_characters', message: 'commandName contains invalid characters (only letters, digits and underscore are allowed)' };
  }
  if (RESERVED_WORDS.has(value.toLowerCase())) {
    return { valid: false, reason: 'reserved_word', message: 'commandName is a reserved word and cannot be used' };
  }
  const commands = commandsConfig && commandsConfig.commands;
  if (commands && Object.prototype.hasOwnProperty.call(commands, value)) {
    return { valid: true, scope: value };
  }
  const known = commands ? Object.keys(commands).join(', ') : '(none)';
  return { valid: false, reason: 'unknown_command', message: `commandName '${value}' is not a known command (expected one of: ${known})` };
}

module.exports = {
  RESERVED_WORDS,
  validateCommandName,
  resolveScriptPath,
  loadScriptContent,
  buildCommandList,
  getCommandList,
  resolveCommandForServer,
  listCommandNames,
  wrapPowerShellCommand,
  resolveCommandSettings
};
