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
 * FROZEN (Windows SSH transport): cmd.exe — the default Windows OpenSSH shell —
 * rejects command lines longer than 8191 characters ("The command line is
 * too long."). -EncodedCommand is UTF-16LE→base64 (≈ 2.67× the script bytes),
 * so scripts past ~3KB blow the limit. Above MAX_INLINE_ENCODED_COMMAND_CHARS
 * the command degrades to a FIXED-SIZE inline command that reads the script
 * from stdin (`-Command -`, the documented pipe idiom `type script.ps1 |
 * powershell -Command -`); the pre-wrap content then travels on the SSH
 * stdin stream instead of the command line (server.js feeds
 * entry.stdinContent to stream.end()).
 */
const MAX_INLINE_ENCODED_COMMAND_CHARS = 8000;
const STDIN_POWERSHELL_COMMAND = 'powershell -NonInteractive -ExecutionPolicy Bypass -Command -';

/**
 * Resolve the effective per-command settings, falling back to globals then to false.
 * Resolution order: per-command setting → global config setting → false.
 * @param {string} name - the command name (string)
 * @param {object|null} perSettings - the per-command settings from command_settings[name], or null
 * @param {object} commandsConfig - the full config (for global fallbacks)
 * @returns {{scriptName:string, powershellWrapper:boolean, requireConvertToJson:boolean}}
 */
function resolveCommandSettings(name, perSettings, commandsConfig) {
  const powershellWrapper = (perSettings && perSettings.powershell_wrapper !== undefined)
    ? !!perSettings.powershell_wrapper
    : (commandsConfig && commandsConfig.powershell_wrapper ? !!commandsConfig.powershell_wrapper : false);
  const requireConvertToJson = (perSettings && perSettings.require_converttojson !== undefined)
    ? !!perSettings.require_converttojson
    : (commandsConfig && commandsConfig.require_converttojson ? !!commandsConfig.require_converttojson : false);
  return { scriptName: name, powershellWrapper, requireConvertToJson };
}

/**
 * Build the command list array from the raw commands config.
 * @param {object} commandsConfig - the parsed commands.json object
 *   ({commands[], command_settings{}, require_converttojson, powershell_wrapper})
 * @returns {Array<{name:string, windows:string|null, linux:string|null}>}
 */
function buildCommandList(commandsConfig) {
  const entries = [];
  const commands = commandsConfig && commandsConfig.commands;
  if (!commands) return entries;

  for (const name of commands) {
    const perSettings = commandsConfig.command_settings && commandsConfig.command_settings[name] ? commandsConfig.command_settings[name] : null;
    const settings = resolveCommandSettings(name, perSettings, commandsConfig);
    const scriptName = settings.scriptName || name;
    const guarded = /^[A-Za-z0-9_-]+$/.test(scriptName) && scriptName.length >= 1 && scriptName.length <= 100;

    let windows = null;
    let linux = null;
    let stdinContent = null; // long-script stdin transport (see constants above)

    // Try to load actual script content
    const ps1Content = loadScriptContent(scriptName, 'ps1');
    if (ps1Content !== null) {
      if (settings.requireConvertToJson && !ps1Content.includes('ConvertTo-Json')) {
        windows = ps1Content + ' | ConvertTo-Json';
      } else {
        windows = ps1Content;
      }
    } else if (guarded) {
      // No ps1 file found, fall back to legacy guarded behavior
      if (settings.requireConvertToJson) {
        windows = scriptName + ' | ConvertTo-Json';
      } else {
        windows = scriptName;
      }
    } else {
      // Not guarded — raw script name as-is
      windows = scriptName;
    }

    // Apply PowerShell wrapper if configured (global or per-command) — single
    // post-step so the inline/stdin decision sees the FINAL content
    // (script + ConvertTo-Json suffix included).
    if (windows !== null && settings.powershellWrapper) {
      const encodedCmd = wrapPowerShellCommand(windows);
      if (encodedCmd.length > MAX_INLINE_ENCODED_COMMAND_CHARS) {
        stdinContent = windows; // pre-wrap content rides the SSH stdin stream
        windows = STDIN_POWERSHELL_COMMAND;
      } else {
        windows = encodedCmd;
      }
    }

    const bashContent = loadScriptContent(scriptName, 'bash');
    if (bashContent !== null) {
      linux = bashContent;
      // Never modify bash scripts
    }

    entries.push({ name, windows, linux, stdinContent });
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
  if (commands && commands.includes(value)) {
    return { valid: true, scope: value };
  }
  const known = commands ? commands.join(', ') : '(none)';
  return { valid: false, reason: 'unknown_command', message: `commandName '${value}' is not a known command (expected one of: ${known})` };
}

/**
 * Validate that a command is accessible on a specific server, enforcing
 * the 4-level allowed_commands hierarchy.
 *
 * @param {string} commandName - the command alias to check
 * @param {object} hierarchy - { topAllowed, siteAllowed, groupAllowed, serverAllowed }
 *   Each value is an array of strings, or null/undefined if the level doesn't specify the field.
 * @param {object} commandsConfig - the parsed commands.json (for existence check)
 * @returns {{allowed: boolean, reason: string}}
 *   reason is always 'not_allowed' when blocked (identical whether unknown or blocked,
 *   to prevent information leakage about which scripts exist vs which are blocked).
 *   Existing checks (invalid_characters, reserved_word) are NOT handled here —
 *   those remain in validateCommandName.
 */
function validateCommandAccess(commandName, hierarchy, commandsConfig) {
  const { topAllowed, groupAllowed, serverAllowed } = hierarchy;

  // Check 1: Command must exist in commands.json
  const commands = commandsConfig.commands; // array of names
  if (!commands || !commands.includes(commandName)) {
    return { allowed: false, reason: 'not_allowed' };
  }

  // Check 2: All 3 hierarchy levels must be present and non-empty
  // If ANY level is missing (null/undefined) or empty array → block all
  const levels = [topAllowed, groupAllowed, serverAllowed];
  for (const level of levels) {
    if (level === null || level === undefined || level.length === 0) {
      return { allowed: false, reason: 'not_allowed' };
    }
  }

  // Check 3: Command must be in the intersection of ALL levels
  for (const level of levels) {
    if (!level.includes(commandName)) {
      return { allowed: false, reason: 'not_allowed' };
    }
  }

  return { allowed: true, reason: null };
}

module.exports = {
  RESERVED_WORDS,
  MAX_INLINE_ENCODED_COMMAND_CHARS,
  STDIN_POWERSHELL_COMMAND,
  validateCommandName,
  resolveScriptPath,
  loadScriptContent,
  buildCommandList,
  getCommandList,
  resolveCommandForServer,
  listCommandNames,
  wrapPowerShellCommand,
  resolveCommandSettings,
  validateCommandAccess
};
