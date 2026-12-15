/**
 * lib/schema.js — Per-command result schema + value coercion.
 *
 * commands.json may declare, per command (command_settings[name]):
 *   - fields: { "<field name>":
 *       "<type>"                                  (plain string)
 *     | { "type": "<type>", "enum": [...] }       (object form)
 *     | { "type": "<type>", "enum": [...], "chart_type": "<chart>" }
 *     | { "chart_type": "<chart>" }               (type optional/unknown →
 *                                                  unpinned passthrough)
 *     }
 *     Object-form entries may additionally carry (frozen contract R4-a):
 *       "hidden"         true — field is a VIEW property only (still coerces
 *                        and persists; excluded from pickers/pinned columns)
 *       "grouping_var"   sibling field of the same command (not self) OR a
 *                        reserved row token: site | server | platform | os
 *       "grouping_agg"   'sum' (effective default) | 'mean'
 *     Invalid grouping targets/agg warn and are dropped (never throw).
 *   A legacy command_settings[name].chart_type is REMOVED in R4-a: it warns
 *   once on load, is ignored, and never appears in the returned schema.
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
 *     unknown values log a warning and fall back to 'barplot'.
 *   - enums: { "<field name>": [values...] } (alternate enum declaration site)
 *
 * Per-field chart resolution (frozen contract R4-a):
 *   field.chart_type ?? 'barplot'
 * (no command-level fallback remains). chartTypeFor(cc, cmd, field) reads the
 * served fieldsDetailed first, else resolves from the raw fields map; the
 * 2-arg legacy call returns 'barplot'. SUPPORTED_CHART_TYPES is the validator
 * enum only.
 *
 * Unconvertible values always return unchanged (never throw).
 *
 * Portable logic: the dashboard frontend mirrors this module 1:1 in JS.
 */

'use strict';

// Validator enum only (R4-a): no command-level chart_type fallback remains.
const SUPPORTED_CHART_TYPES = ['barplot', 'scatter', 'pie', 'calendar'];

// Reserved grouping_var row tokens (R4-a item 3): site→row.site,
// server→row.serverId||row.host, platform|os→row.platform (resolution is a
// renderer concern; the schema only validates target grammar here).
const GROUPING_RESERVED_VARS = ['site', 'server', 'platform', 'os'];

// R4-a: command-level chart_type is deprecated — warn at most once per command.
const warnedDeprecatedCommandChartTypes = new Set();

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
 *   unknown                               → warn + undefined (barplot default applies)
 */
function normalizeFieldChartType(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (SUPPORTED_CHART_TYPES.includes(value)) return value;
  console.warn(`schema: unknown field chart_type '${value}' — falling back to 'barplot'`);
  return undefined;
}

/**
 * R4-a: normalize a field's grouping_var declaration.
 *   undefined/null (undeclared) → undefined, silently
 *   non-string or empty/whitespace → warn + undefined
 *   valid string → trimmed
 */
function normalizeFieldGroupingVar(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || value.trim() === '') {
    console.warn(`schema: field grouping_var must be a non-empty string (got ${typeof value === 'string' ? "''" : typeof value}) — ignored`);
    return undefined;
  }
  return value.trim();
}

/**
 * R4-a: normalize a field's grouping_agg declaration.
 *   undefined/null (undeclared) → undefined ('sum' is the effective default)
 *   'sum' | 'mean' → returned as declared
 *   anything else → warn + undefined
 */
function normalizeFieldGroupingAgg(value) {
  if (value === undefined || value === null) return undefined;
  if (value === 'sum' || value === 'mean') return value;
  console.warn(`schema: field grouping_agg '${value}' is invalid (allowed: 'sum' | 'mean') — ignored`);
  return undefined;
}

/**
 * Normalize a fields-map entry to
 * { type, enum?, chart_type?, hidden?, grouping_var?, grouping_agg? }.
 * Accepts the string form, { type, enum }, { type, enum, chart_type },
 * { chart_type } alone (type '' → unpinned passthrough for coercion) and the
 * R4-a view/grouping keys: hidden (true only), grouping_var (trimmed string),
 * grouping_agg ('sum'|'mean'). Invalid grouping values warn + drop (undefined);
 * cross-field target validation happens at resolution time (resolveFieldSpecs).
 */
function fieldSpec(entry) {
  if (entry && typeof entry === 'object') {
    const type = typeof entry.type === 'string' ? entry.type : '';
    const enumVals = Array.isArray(entry.enum) ? entry.enum : undefined;
    return {
      type,
      enum: enumVals,
      chart_type: normalizeFieldChartType(entry.chart_type),
      hidden: entry.hidden === true ? true : undefined,
      grouping_var: normalizeFieldGroupingVar(entry.grouping_var),
      grouping_agg: normalizeFieldGroupingAgg(entry.grouping_agg)
    };
  }
  return { type: typeof entry === 'string' ? entry : '', enum: undefined, chart_type: undefined, hidden: undefined, grouping_var: undefined, grouping_agg: undefined };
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

/**
 * R4-a: is the field declared hidden? Hidden is a VIEW property — the field
 * is still coerced and persisted; it is excluded from chart-field pickers and
 * pinned table columns, but stays visible (muted) in ALL-mode row breakdowns.
 * @returns {boolean} true iff the entry declares hidden: true
 */
function fieldHidden(fields, name) {
  return fieldSpec(fields ? fields[name] : undefined).hidden === true;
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
 * Fully resolved per-field specs for a command: { [fieldName]: { type?, enum?, chart_type, hidden?, grouping_var?, grouping_agg? } }.
 * Wire invariants (frozen contract R4-a, item 2):
 *   - chart_type is ALWAYS present and valid (field declaration, else 'barplot'
 *     — no command-level fallback remains)
 *   - hidden is present iff true
 *   - grouping_var / grouping_agg are present iff validly declared; grouping
 *     targets are cross-validated HERE (resolution time, not in the UI):
 *     self-reference or a target that is neither a sibling field of the same
 *     command nor a reserved row token (site|server|platform|os) → warn + drop
 *     (the whole grouping pair, never throw)
 *   - type / enum are omitted when absent.
 * Serves GET / as commandCharts[cmd].fieldsDetailed (the raw `fields` map is
 * kept alongside for back-compat).
 * @param {object} fields - raw fields map
 * @param {object} [enumsMap]
 */
function resolveFieldSpecs(fields, enumsMap) {
  const out = {};
  for (const [fieldName, entry] of Object.entries(fields)) {
    const spec = fieldSpec(entry);
    const detailed = {};
    if (spec.type) detailed.type = spec.type;
    const enumVals = fieldEnum(fields, fieldName, enumsMap);
    if (enumVals) detailed.enum = enumVals;
    detailed.chart_type = spec.chart_type || 'barplot';
    if (spec.hidden === true) detailed.hidden = true;
    let gv = spec.grouping_var;
    let ga = spec.grouping_agg;
    if (gv !== undefined) {
      if (gv === fieldName) {
        console.warn(`schema: field '${fieldName}' grouping_var references itself — grouping keys dropped`);
        gv = undefined;
      } else if (!GROUPING_RESERVED_VARS.includes(gv) && !Object.prototype.hasOwnProperty.call(fields, gv)) {
        console.warn(`schema: field '${fieldName}' grouping_var '${gv}' is not a sibling field or reserved token (site|server|platform|os) — grouping keys dropped`);
        gv = undefined;
      }
    }
    if (gv === undefined) ga = undefined; // agg without a valid target is meaningless
    if (gv !== undefined) detailed.grouping_var = gv;
    if (ga !== undefined) detailed.grouping_agg = ga;
    out[fieldName] = detailed;
  }
  return out;
}

/**
 * Get the effective schema for a command from a commands.json config object.
 * @param {object} commandsConfig - full commands.json content
 * @param {string} name - command name
 * @returns {{fields: object, enums: object, fieldsDetailed: object}}
 *   (R4-a: the top-level chart_type key is REMOVED from the wire; a legacy
 *   command_settings[name].chart_type warns once per command and is stripped —
 *   never echoed in the returned schema.)
 */
function getSchema(commandsConfig, name) {
  const settings = (commandsConfig && commandsConfig.command_settings && commandsConfig.command_settings[name]) || {};
  if (Object.prototype.hasOwnProperty.call(settings, 'chart_type')) {
    if (!warnedDeprecatedCommandChartTypes.has(name)) {
      warnedDeprecatedCommandChartTypes.add(name);
      console.warn(`command_settings.${name}.chart_type is deprecated (R4-a) — declare chart_type per field; value ignored`);
    }
  }
  const fields = (settings.fields && typeof settings.fields === 'object') ? settings.fields : {};
  const enums = (settings.enums && typeof settings.enums === 'object') ? settings.enums : {};
  return {
    fields,
    enums,
    fieldsDetailed: resolveFieldSpecs(fields, enums)
  };
}

/**
 * Build the commandSchemas map for the discovery endpoint (one entry per known command).
 * @param {object} commandsConfig
 * @param {string[]} commandNames
 * @returns {object} { [name]: { fields, enums, fieldsDetailed } }
 */
function buildSchemas(commandsConfig, commandNames) {
  const out = {};
  (commandNames || []).forEach(name => { out[name] = getSchema(commandsConfig, name); });
  return out;
}

/**
 * Resolve the effective chart type for a command, and optionally a field
 * (frozen contract R4-a — no command-level fallback remains):
 *   chartTypeFor(commandCharts, commandName, fieldName)
 *     → served fieldsDetailed path: cc[cmd].fieldsDetailed[field].chart_type ?? 'barplot'
 *     → raw path: fieldSpec(cc[cmd].fields[field]).chart_type ?? 'barplot'
 *     Unknown/invalid declared values warn and fall back to 'barplot'.
 * Legacy 2-arg call (fieldName omitted) → 'barplot'.
 *
 * @param {object} commandCharts - map of command name → schema object
 *   ({ fields, enums, fieldsDetailed? }), as served by GET / commandCharts or
 *   built by buildSchemas()
 * @param {string} commandName
 * @param {string} [fieldName]
 * @returns {string} a member of SUPPORTED_CHART_TYPES (always 'barplot' worst case)
 */
function chartTypeFor(commandCharts, commandName, fieldName) {
  const schema = (commandCharts && commandCharts[commandName]) || {};
  if (fieldName === undefined || fieldName === null) return 'barplot';
  if (schema.fieldsDetailed && typeof schema.fieldsDetailed === 'object'
      && Object.prototype.hasOwnProperty.call(schema.fieldsDetailed, fieldName)) {
    const ct = schema.fieldsDetailed[fieldName].chart_type;
    if (SUPPORTED_CHART_TYPES.includes(ct)) return ct;
    console.warn(`schema: fieldsDetailed chart_type '${ct}' for '${commandName}'/'${fieldName}' is invalid — falling back to 'barplot'`);
    return 'barplot';
  }
  const fieldCt = fieldSpec(schema.fields ? schema.fields[fieldName] : undefined).chart_type;
  return fieldCt || 'barplot';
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
  fieldHidden,
  coerceValue,
  coerceResult
};