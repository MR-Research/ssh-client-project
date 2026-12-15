/**
 * src/lib/schema.js — frontend mirror of backend lib/schema.js (KEEP 1:1;
 * __tests/schema-parity.test.js enforces identical behavior on a fixture
 * matrix, incl. chartTypeFor + fieldsDetailed parity since Round-3).
 *
 * Consumes the rendering contract from GET / → commandCharts:
 *   { [command]: { fields, enums, fieldsDetailed } }
 *   (R4-a: the top-level chart_type key is REMOVED from the wire)
 *
 * Supported types: string, number, boolean, percentage, duration, datetime,
 * date, time, categorical (optional enum whitelist), binary.
 * Field entries may be "<type>" | { "type": "<type>", "enum": [values] } |
 * { "type", "enum", "chart_type" } | { "chart_type" } alone, plus the R4-a
 * view/grouping keys: hidden (true), grouping_var (sibling field or reserved
 * row token site|server|platform|os), grouping_agg ('sum' | 'mean').
 *
 * R4-a: per-field chart resolution — no command-level fallback remains:
 *   field.chart_type ?? 'barplot'
 * chartTypeFor(cc, cmd, field) reads the served fieldsDetailed first, else
 * resolves from the raw fields map; the 2-arg legacy call returns 'barplot'.
 * fieldsDetailedFor() reads the served fieldsDetailed (computing it locally
 * from fields + enums for pre-R4-a backends without it).
 * Grouping targets are cross-validated at resolution time
 * (resolveFieldSpecs/fieldsDetailedFor) — the UI never re-validates.
 *
 * C3 (Round-3 item 7): duration values are elapsed SECONDS — on BOTH the
 * backend (lib/schema.js) and this mirror. coerceValue() 'duration' returns
 * seconds (bare numbers = seconds, "3600s" → 3600, "3.5h" → 12600,
 * "2d 3h" → 183600, "127 Days, 3 Hours, 42 Minutes" → 10986120; unknown
 * unit tokens like "1y" pass through). __tests/schema-parity.test.js pins
 * strict backend↔frontend parity for all of it.
 */

export const SUPPORTED_CHART_TYPES = ['barplot', 'scatter', 'pie', 'calendar'];

export const SUPPORTED_TYPES = [
  'string', 'number', 'boolean',
  'percentage', 'duration',
  'datetime', 'date', 'time',
  'categorical', 'binary'
];

/**
 * Validate a per-field chart_type value (1:1 with backend):
 *   supported → returned; '' / absent → undefined; unknown → warn + undefined.
 */
function normalizeFieldChartType(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (SUPPORTED_CHART_TYPES.includes(value)) return value;
  console.warn(`schema: unknown field chart_type '${value}' — falling back to 'barplot'`);
  return undefined;
}

// Reserved grouping_var row tokens (1:1 with backend, R4-a item 3):
// site→row.site, server→row.serverId||row.host, platform|os→row.platform
// (resolution is a renderer concern; the schema only validates target grammar).
const GROUPING_RESERVED_VARS = ['site', 'server', 'platform', 'os'];

/**
 * R4-a (1:1 with backend): normalize a field's grouping_var declaration.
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
 * R4-a (1:1 with backend): normalize a field's grouping_agg declaration.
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
 * { type, enum?, chart_type?, hidden?, grouping_var?, grouping_agg? } (1:1
 * with backend; accepts string form, { type, enum }, { type, enum,
 * chart_type } and { chart_type } alone → type '' = unpinned passthrough).
 */
export function fieldSpec(entry) {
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

/** Extract the type string for a field (handles all declaration forms). */
export function fieldType(fields, name) {
  return fieldSpec(fields ? fields[name] : undefined).type;
}

/** Extract the enum whitelist for a field (fields-object form or enums map). */
export function fieldEnum(fields, name, enumsMap) {
  const spec = fieldSpec(fields ? fields[name] : undefined);
  if (spec.enum) return spec.enum;
  if (enumsMap && Array.isArray(enumsMap[name])) return enumsMap[name];
  return undefined;
}

/**
 * R4-a (1:1 with backend): is the field declared hidden? Hidden is a VIEW
 * property — the field is still coerced and persisted; it is excluded from
 * chart-field pickers and pinned table columns, but stays visible (muted) in
 * ALL-mode row breakdowns. @returns {boolean}
 */
export function fieldHidden(fields, name) {
  return fieldSpec(fields ? fields[name] : undefined).hidden === true;
}

/**
 * Resolve the effective chart type for a command, and optionally a field
 * (1:1 with backend, frozen contract R4-a — no command-level fallback):
 *   3-arg: served fieldsDetailed[field].chart_type ?? 'barplot'
 *     (falls back to the raw fields map when fieldsDetailed is absent)
 *   2-arg (legacy): 'barplot'
 * @param {object} commandCharts - map of command name → schema object
 * @param {string} commandName
 * @param {string} [fieldName]
 * @returns {string}
 */
export function chartTypeFor(commandCharts, commandName, fieldName) {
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

/** Declared fields map for a command ({} when none). */
export function fieldsFor(commandCharts, commandName) {
  const schema = (commandCharts && commandCharts[commandName]) || {};
  return (schema.fields && typeof schema.fields === 'object') ? schema.fields : {};
}

/** Declared enums map for a command ({} when none). */
export function enumsFor(commandCharts, commandName) {
  const schema = (commandCharts && commandCharts[commandName]) || {};
  return (schema.enums && typeof schema.enums === 'object') ? schema.enums : {};
}

/**
 * Fully resolved per-field specs for a command (1:1 with backend internal,
 * frozen contract R4-a): { [fieldName]: { type?, enum?, chart_type,
 * hidden?, grouping_var?, grouping_agg? } } — chart_type always present +
 * valid (field declaration, else 'barplot'); hidden present iff true;
 * grouping_var/grouping_agg present iff validly declared (self-reference or
 * unknown target → warn + drop, at resolution time — the UI never
 * re-validates); `type` is omitted when empty, `enum` when absent.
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
 * fieldsDetailed accessor: prefers the served commandCharts[cmd].fieldsDetailed
 * (GET /, R4-a wire invariants); for pre-R4-a backends without it, computes
 * the same resolution locally from fields + enums (no command-level fallback
 * remains — a legacy top-level chart_type is ignored).
 */
export function fieldsDetailedFor(commandCharts, commandName) {
  const schema = (commandCharts && commandCharts[commandName]) || {};
  if (schema.fieldsDetailed && typeof schema.fieldsDetailed === 'object' && Object.keys(schema.fieldsDetailed).length) {
    return schema.fieldsDetailed;
  }
  return resolveFieldSpecs(fieldsFor(commandCharts, commandName), enumsFor(commandCharts, commandName));
}

/**
 * Shared platform normaliser (consumed by OsPie): case-insensitive —
 * win|windows → 'Windows', linux|bash → 'Linux', anything else (incl.
 * missing) → 'Other'.
 */
export function normalisePlatform(p) {
  const v = String(p ?? '').toLowerCase();
  if (/win/.test(v)) return 'Windows';
  if (/linux|bash/.test(v)) return 'Linux';
  return 'Other';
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

/**
 * C3: "127 Days, 3 Hours, 42 Minutes" / "2d 3h" / "3.5h" / "-3d" → seconds.
 * Purely numeric values (incl. "3600") = seconds; unknown unit tokens
 * ("1y", "2w") and junk return null (passthrough, never guessed).
 * Mirrors lib/schema.js (C3) 1:1 — keep both in lockstep (parity suite).
 */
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
  const dmy = s.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (dmy && MONTHS_SHORT[dmy[2].toLowerCase()] !== undefined) {
    const d = new Date(Date.UTC(+dmy[3], MONTHS_SHORT[dmy[2].toLowerCase()], +dmy[1],
      +(dmy[4] || 0), +(dmy[5] || 0), +(dmy[6] || 0)));
    return isNaN(d) ? value : d.toISOString();
  }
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
  const m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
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
 * Coerce a single value to a declared type. Never throws; unconvertible → original.
 * 'duration' returns SECONDS (C3 — frozen; backend flip is a pending follow-up).
 */
export function coerceValue(value, type) {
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
    case 'categorical':
      return (typeof value === 'string') ? value.trim()
        : (value === null || value === undefined) ? value
        : String(value);
    case 'number': {
      if (typeof value === 'number') return Number.isFinite(value) ? value : value;
      const n = tolerantNumber(value);
      return n !== null ? n : value;
    }
    case 'boolean':
    case 'binary': {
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
 * Coerce a result payload against a fields map (string or {type,enum,chart_type}
 * entries). Never mutates the input.
 */
export function coerceResult(fields, result) {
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

/** Coerce a full stream envelope's json_response using the envelope's commandName. */
export function coerceEnvelope(commandCharts, envelope) {
  if (!envelope || typeof envelope !== 'object') return envelope;
  if (!envelope.json_response || typeof envelope.json_response !== 'object') return envelope;
  const fields = fieldsFor(commandCharts, envelope.commandName);
  return { ...envelope, json_response: coerceResult(fields, envelope.json_response) };
}
