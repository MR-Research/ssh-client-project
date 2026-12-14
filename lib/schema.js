/**
 * lib/schema.js — Per-command result schema + value coercion.
 *
 * commands.json may declare, per command (command_settings[name]):
 *   - chart_type: 'barplot' | 'scatter' | 'pie' | 'calendar' (enum; '' or absent = default;
 *     legacy command-level fallback — see per-field resolution below)
 *   - fields: { "<field name>":
 *       "<type>"                                  (plain string)
 *     | { "type": "<type>", "enum": [...] }       (object form)
 *     | { "type": "<type>", "enum": [...], "chart_type": "<chart>" }
 *     | { "chart_type": "<chart>" }               (type optional/unknown →
 *                                                  unpinned passthrough)
 *     }
 *     Supported types:
 *       string, number, boolean,
 *       percentage   "44.27 %" → 44.27 (number; unit stripped)
 *       duration     "127 Days, 3 Hours, 42 Minutes" → seconds (number)
 *       datetime     ISO/epoch → normalized ISO-8601 string
 *       date         → 'YYYY-MM-DD'
 *       time         → 'HH:mm:ss'
 *       categorical  normalized string; optional per-field enum whitelist
 *       binary       true/false, 0/1, yes/no, on/off, enabled/disabled → boolean
 *     Per-field chart_type ∈ 'barplot' | 'scatter' | 'pie' | 'calendar'; '' / absent = unset;
 *     unknown values log a warning and fall back (command-level, then 'barplot').
 *   - enums: { "<field name>": [values...] } (alternate enum declaration site)
 *
 * Per-field chart resolution (frozen contract C2):
 *   field.chart_type ?? command_settings[cmd].chart_type ?? 'barplot'
 * chartTypeFor(config, cmd, field) implements this; chartTypeFor(config, cmd)
 * keeps the legacy command-level behavior ('' when unset/invalid).
 *
 * Unconvertible values always return unchanged (never throw).
 *
 * Portable logic: the dashboard frontend mirrors this module 1:1 in JS.
 */

'use strict';

const SUPPORTED_CHART_TYPES = ['barplot', 'scatter', 'pie', 'calendar'];

const SUPPORTED_TYPES = [
  'string', 'number', 'boolean',
  'percentage', 'duration',
  'datetime', 'date', 'time',
  'categorical', 'binary'
];

/**
 * Validate a per-field chart_type value:
 *   supported ('barplot'|'scatter'|'pie'|'calendar') → returned as-is
 *   '' / absent                           → undefined (unset)
 *   unknown                               → warn + undefined (fallback applies)
 */
function normalizeFieldChartType(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (SUPPORTED_CHART_TYPES.includes(value)) return value;
  console.warn(`schema: unknown field chart_type '${value}' — falling back to command-level / 'barplot' default`);
  return undefined;
}

/**
 * Normalize a fields-map entry to { type, enum?, chart_type? }.
 * Accepts the string form, { type, enum }, { type, enum, chart_type } and
 * { chart_type } alone (type '' → unpinned passthrough for coercion).
 */
function fieldSpec(entry) {
  if (entry && typeof entry === 'object') {
    const type = typeof entry.type === 'string' ? entry.type : '';
    const enumVals = Array.isArray(entry.enum) ? entry.enum : undefined;
    return { type, enum: enumVals, chart_type: normalizeFieldChartType(entry.chart_type) };
  }
  return { type: typeof entry === 'string' ? entry : '', enum: undefined, chart_type: undefined };
}

/** Extract the type string for a field (handles both declaration forms). */
function fieldType(fields, name) {
  return fieldSpec(fields ? fields[name] : undefined).type;
}

/** Extract the enum whitelist for a field (fields-object form or enums map). */
function fieldEnum(fields, name, enumsMap) {
  const spec = fieldSpec(fields ? fields[name] : undefined);
  if (spec.enum) return spec.enum;
  if (enumsMap && Array.isArray(enumsMap[name])) return enumsMap[name];
  return undefined;
}

/** Flexible numeric parse: strips units/commas ("44.27 %" → 44.27). */
function tolerantNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : value;
  if (typeof value === 'string') {
    const cleaned = value.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
    if (cleaned) {
      const n = parseFloat(cleaned[0]);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

/** "127 Days, 3 Hours, 42 Minutes" / "2d 3h" / "3.5h" / "-3d" → seconds.
 *  Purely numeric strings/numbers pass through as seconds; unknown unit
 *  tokens ("1y", "2w") and junk return null (passthrough, never guessed). */
function durationToSeconds(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const s = value.trim();
  const num = '(\\d+(?:\\.\\d+)?)';
  const days = (s.match(new RegExp(`${num}\\s*(?:days?|d)\\b`, 'i')) || [])[1];
  const hours = (s.match(new RegExp(`${num}\\s*(?:hours?|hrs?|h)\\b`, 'i')) || [])[1];
  const minutes = (s.match(new RegExp(`${num}\\s*(?:minutes?|mins?)\\b`, 'i')) || [])[1];
  const secs = (s.match(new RegExp(`${num}\\s*(?:seconds?|secs?|s)\\b`, 'i')) || [])[1];
  const signed = /^-/.test(s) ? -1 : 1;
  const anyUnit = days || hours || minutes || secs;
  if (!anyUnit) {
    // bare number (optionally signed/decimal) = seconds; anything else passes through
    return /^[-+]?\d+(?:\.\d+)?$/.test(s) ? signed * parseFloat(s) : null;
  }
  return signed * (
    (parseFloat(days) || 0) * 86400 + (parseFloat(hours) || 0) * 3600 +
    (parseFloat(minutes) || 0) * 60 + (parseFloat(secs) || 0)
  );
}

const MONTHS_SHORT = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** Normalize to ISO-8601 string. Accepts epoch ms/s numbers and common text forms. */
function toISODateTime(value) {
  if (value instanceof Date) return isNaN(value) ? value : value.toISOString();
  if (typeof value === 'number') {
    const ms = value > 1e12 ? value : value * 1000; // heuristic: s vs ms
    const d = new Date(ms);
    return isNaN(d) ? value : d.toISOString();
  }
  if (typeof value !== 'string') return value;
  const s = value.trim();
  // "11 Jun 2026 14:30" family
  const dmy = s.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (dmy && MONTHS_SHORT[dmy[2].toLowerCase()] !== undefined) {
    const d = new Date(Date.UTC(+dmy[3], MONTHS_SHORT[dmy[2].toLowerCase()], +dmy[1],
      +(dmy[4] || 0), +(dmy[5] || 0), +(dmy[6] || 0)));
    return isNaN(d) ? value : d.toISOString();
  }
  // "2026-06-11 14:30:05" / "2026-06-11T14:30:05+02:00"
  const isoish = s.replace(' ', 'T');
  const d = new Date(isoish);
  return isNaN(d) ? value : d.toISOString();
}

/** Normalize to 'YYYY-MM-DD'. */
function toDateOnly(value) {
  if (typeof value !== 'string') return value;
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = toISODateTime(value);
  return (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(d)) ? d.slice(0, 10) : value;
}

/** Normalize to 'HH:mm:ss' (24h). Accepts "2:30 PM". */
function toTimeOfDay(value) {
  if (typeof value !== 'string') return value;
  const s = value.trim();
  let m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (m) {
    let h = parseInt(m[1], 10);
    const mer = (m[4] || '').toUpperCase();
    if (mer === 'PM' && h < 12) h += 12;
    if (mer === 'AM' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${m[2]}:${String(parseInt(m[3] || 0, 10)).padStart(2, '0')}`;
  }
  return value;
}

const BINARY_TRUE = new Set(['true', '1', 'yes', 'y', 'on', 'enabled', 'enable']);
const BINARY_FALSE = new Set(['false', '0', 'no', 'n', 'off', 'disabled', 'disable']);

/**
 * Fully resolved per-field specs for a command: { [fieldName]: { type?, enum?, chart_type } }.
 * chart_type always resolves per C2 (field → command level → 'barplot'); `type`
 * is omitted when empty and `enum` when absent. Serves GET / as
 * commandCharts[cmd].fieldsDetailed (the raw `fields` map is kept alongside
 * for back-compat).
 * @param {object} fields - raw fields map
 * @param {string} commandChart - validated command-level chart_type ('' when unset)
 * @param {object} [enumsMap]
 */
function resolveFieldSpecs(fields, commandChart, enumsMap) {
  const out = {};
  for (const [fieldName, entry] of Object.entries(fields)) {
    const spec = fieldSpec(entry);
    const detailed = {};
    if (spec.type) detailed.type = spec.type;
    const enumVals = fieldEnum(fields, fieldName, enumsMap);
    if (enumVals) detailed.enum = enumVals;
    detailed.chart_type = spec.chart_type || commandChart || 'barplot';
    out[fieldName] = detailed;
  }
  return out;
}

/**
 * Get the effective schema for a command from a commands.json config object.
 * @param {object} commandsConfig - full commands.json content
 * @param {string} name - command name
 * @returns {{chart_type: string, fields: object, enums: object, fieldsDetailed: object}}
 */
function getSchema(commandsConfig, name) {
  const settings = (commandsConfig && commandsConfig.command_settings && commandsConfig.command_settings[name]) || {};
  const chart = SUPPORTED_CHART_TYPES.includes(settings.chart_type) ? settings.chart_type : '';
  const fields = (settings.fields && typeof settings.fields === 'object') ? settings.fields : {};
  const enums = (settings.enums && typeof settings.enums === 'object') ? settings.enums : {};
  return {
    chart_type: chart,
    fields,
    enums,
    fieldsDetailed: resolveFieldSpecs(fields, chart, enums)
  };
}

/**
 * Build the commandSchemas map for the discovery endpoint (one entry per known command).
 * @param {object} commandsConfig
 * @param {string[]} commandNames
 * @returns {object} { [name]: { chart_type, fields, enums, fieldsDetailed } }
 */
function buildSchemas(commandsConfig, commandNames) {
  const out = {};
  (commandNames || []).forEach(name => { out[name] = getSchema(commandsConfig, name); });
  return out;
}

/**
 * Resolve the effective chart type for a command, and optionally a field.
 *
 * Field-aware overload (frozen contract C2):
 *   chartTypeFor(commandCharts, commandName, fieldName)
 *     → field.chart_type ?? command-level chart_type ?? 'barplot'
 * Backward compatible: with fieldName omitted it returns the command-level
 * chart_type exactly as before ('' when unset/invalid — callers default to
 * 'barplot' themselves).
 *
 * @param {object} commandCharts - map of command name → schema object
 *   ({ chart_type, fields, enums }), as served by GET / commandCharts or built
 *   by buildSchemas()
 * @param {string} commandName
 * @param {string} [fieldName]
 * @returns {string}
 */
function chartTypeFor(commandCharts, commandName, fieldName) {
  const schema = (commandCharts && commandCharts[commandName]) || {};
  const commandLevel = SUPPORTED_CHART_TYPES.includes(schema.chart_type) ? schema.chart_type : '';
  if (fieldName === undefined || fieldName === null) return commandLevel;
  const fieldCt = fieldSpec(schema.fields ? schema.fields[fieldName] : undefined).chart_type;
  return fieldCt || commandLevel || 'barplot';
}

/**
 * Coerce a single value to a declared type. Safe: never throws; returns the
 * original value when conversion is impossible or the type is unspecified.
 * @param {*} value
 * @param {string} type - member of SUPPORTED_TYPES (or other → passthrough)
 */
function coerceValue(value, type) {
  switch (type) {
    case 'percentage': {
      const n = tolerantNumber(value);
      return n !== null ? n : value;
    }
    case 'duration': {
      const n = durationToSeconds(value);
      return n !== null ? n : value;
    }
    case 'datetime':
      return toISODateTime(value);
    case 'date':
      return toDateOnly(value);
    case 'time':
      return toTimeOfDay(value);
    case 'categorical': {
      // normalize display form; enum validation is the consumer's job
      return (typeof value === 'string') ? value.trim()
        : (value === null || value === undefined) ? value
        : String(value);
    }
    case 'number': {
      if (typeof value === 'number') return Number.isFinite(value) ? value : value;
      const n = tolerantNumber(value);
      return n !== null ? n : value;
    }
    case 'boolean': {
      if (typeof value === 'boolean') return value;
      if (typeof value === 'string') {
        const v = value.trim().toLowerCase();
        if (BINARY_TRUE.has(v)) return true;
        if (BINARY_FALSE.has(v)) return false;
      }
      if (typeof value === 'number') return value !== 0;
      return value;
    }
    case 'binary': {
      // binary == boolean with the extended vocabulary above (declared
      // distinct so tables/plots can render yes-no style chips)
      if (typeof value === 'boolean') return value;
      if (typeof value === 'string') {
        const v = value.trim().toLowerCase();
        if (BINARY_TRUE.has(v)) return true;
        if (BINARY_FALSE.has(v)) return false;
      }
      if (typeof value === 'number') return value !== 0;
      return value;
    }
    case 'string': {
      if (typeof value === 'string') return value;
      if (value === null || value === undefined) return value;
      return String(value);
    }
    default:
      return value; // unspecified / unknown → passthrough
  }
}

/**
 * Coerce every declared field of a result object to its declared type.
 * Undeclared fields pass through unchanged. Never mutates the input.
 * Field entries may be a type string, { type, enum }, { type, enum, chart_type }
 * or { chart_type } alone (unpinned → passthrough). Enum is metadata —
 * coercion only checks values against it when type === 'categorical' with an
 * explicit enum: out-of-enum values pass through unchanged, never dropped).
 * @param {object} fields - fields map from getSchema ().fields
 * @param {object|null} result - parsed json_response object (null → null)
 * @returns {object|null} coerced shallow copy
 */
function coerceResult(fields, result) {
  if (result === null || result === undefined || typeof result !== 'object') return result;
  if (Array.isArray(result)) return result.map(r => (r && typeof r === 'object' ? coerceResult(fields, r) : r));
  const out = {};
  for (const [key, value] of Object.entries(result)) {
    out[key] = Object.prototype.hasOwnProperty.call(fields, key)
      ? coerceValue(value, fieldType(fields, key))
      : value;
  }
  return out;
}

module.exports = {
  SUPPORTED_CHART_TYPES,
  SUPPORTED_TYPES,
  getSchema,
  buildSchemas,
  chartTypeFor,
  fieldSpec,
  fieldType,
  fieldEnum,
  coerceValue,
  coerceResult
};