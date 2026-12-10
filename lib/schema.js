/**
 * lib/schema.js — Per-command result schema + value coercion.
 *
 * commands.json may declare, per command (command_settings[name]):
 *   - chart_type: 'barplot' | 'scatter' | 'pie' (enum; '' or absent = default)
 *   - fields: { "<field name>": "<type>" } where type is one of:
 *       'string' | 'number' | 'boolean'
 *     ('' / absent = unspecified; value passes through unchanged)
 *
 * The fields map describes the returned properties and their DATA TYPES as
 * produced by the command's script (synced automatically by `npm run validate`
 * from the captured mock output). Result values may arrive typed (JSON number)
 * or as strings (e.g. remote scripts that stringify); coerceResult() converts
 * string values to their declared type so dashboard widgets always receive
 * consistent types for numeric scales.
 *
 * Portable logic: the dashboard frontend mirrors this module 1:1 in JS.
 */

'use strict';

const SUPPORTED_CHART_TYPES = ['barplot', 'scatter', 'pie'];

/**
 * Get the effective schema for a command from a commands.json config object.
 * @param {object} commandsConfig - full commands.json content
 * @param {string} name - command name
 * @returns {{chart_type: string, fields: object}} chart_type '' when unset/invalid
 */
function getSchema(commandsConfig, name) {
  const settings = (commandsConfig && commandsConfig.command_settings && commandsConfig.command_settings[name]) || {};
  const chart = SUPPORTED_CHART_TYPES.includes(settings.chart_type) ? settings.chart_type : '';
  const fields = (settings.fields && typeof settings.fields === 'object') ? settings.fields : {};
  return { chart_type: chart, fields };
}

/**
 * Build the commandSchemas map for the discovery endpoint (one entry per known command).
 * @param {object} commandsConfig
 * @param {string[]} commandNames
 * @returns {object} { [name]: { chart_type, fields } }
 */
function buildSchemas(commandsConfig, commandNames) {
  const out = {};
  (commandNames || []).forEach(name => { out[name] = getSchema(commandsConfig, name); });
  return out;
}

/**
 * Coerce a single value to a declared type. Safe: never throws; returns the
 * original value when conversion is impossible or the type is unspecified.
 * @param {*} value
 * @param {string} type - 'string' | 'number' | 'boolean' | anything other (passthrough)
 */
function coerceValue(value, type) {
  if (type === 'number') {
    if (typeof value === 'number') return Number.isFinite(value) ? value : value;
    if (typeof value === 'string') {
      // Tolerant numeric parse: strips units/commas e.g. "8.42 %" -> 8.42, "1,234" -> 1234
      const cleaned = value.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
      if (cleaned) {
        const n = parseFloat(cleaned[0]);
        if (Number.isFinite(n)) return n;
      }
    }
    return value; // unconvertible → keep original
  }
  if (type === 'boolean') {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      const v = value.trim().toLowerCase();
      if (v === 'true' || v === '1' || v === 'yes') return true;
      if (v === 'false' || v === '0' || v === 'no') return false;
    }
    if (typeof value === 'number') return value !== 0;
    return value;
  }
  if (type === 'string') {
    if (typeof value === 'string') return value;
    if (value === null || value === undefined) return value;
    return String(value);
  }
  // unspecified / unknown type → passthrough
  return value;
}

/**
 * Coerce every declared field of a result object to its declared type.
 * Undeclared fields pass through unchanged. Never mutates the input.
 * @param {object} fields - { "<field name>": "<type>" } from getSchema().fields
 * @param {object|null} result - parsed json_response object (null → null)
 * @returns {object|null} coerced shallow copy
 */
function coerceResult(fields, result) {
  if (result === null || result === undefined || typeof result !== 'object') return result;
  if (Array.isArray(result)) return result.map(r => (r && typeof r === 'object' ? coerceResult(fields, r) : r));
  const out = {};
  for (const [key, value] of Object.entries(result)) {
    out[key] = Object.prototype.hasOwnProperty.call(fields, key)
      ? coerceValue(value, fields[key])
      : value;
  }
  return out;
}

module.exports = { SUPPORTED_CHART_TYPES, getSchema, buildSchemas, coerceValue, coerceResult };