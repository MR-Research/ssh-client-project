/**
 * src/lib/schema.js — frontend mirror of backend lib/schema.js (KEEP 1:1;
 * __tests/schema-parity.test.js enforces identical behavior on a fixture matrix).
 *
 * Consumes the rendering contract from GET / → commandCharts:
 *   { [command]: { chart_type, fields, enums } }
 *
 * Supported types: string, number, boolean, percentage, duration, datetime,
 * date, time, categorical (optional enum whitelist), binary.
 * Field entries may be "<type>" or { "type": "<type>", "enum": [values] }.
 */

export const SUPPORTED_CHART_TYPES = ['barplot', 'scatter', 'pie'];

export const SUPPORTED_TYPES = [
  'string', 'number', 'boolean',
  'percentage', 'duration',
  'datetime', 'date', 'time',
  'categorical', 'binary'
];

/** Normalize a fields-map entry to { type, enum? } (accepts string or object form). */
export function fieldSpec(entry) {
  if (entry && typeof entry === 'object') {
    const type = typeof entry.type === 'string' ? entry.type : '';
    const enumVals = Array.isArray(entry.enum) ? entry.enum : undefined;
    return { type, enum: enumVals };
  }
  return { type: typeof entry === 'string' ? entry : '', enum: undefined };
}

/** Extract the type string for a field (handles both declaration forms). */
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

/** Effective chart type for a command ('' when unset/invalid → caller defaults to barplot). */
export function chartTypeFor(commandCharts, commandName) {
  const schema = (commandCharts && commandCharts[commandName]) || {};
  return SUPPORTED_CHART_TYPES.includes(schema.chart_type) ? schema.chart_type : '';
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

/** "127 Days, 3 Hours, 42 Minutes" / "2d 3h" → total minutes. null if no match. */
function durationToMinutes(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const s = value;
  const days = (s.match(/(\d+)\s*(?:days?|d)\b/i) || [])[1];
  const hours = (s.match(/(\d+)\s*(?:hours?|hrs?|h)\b/i) || [])[1];
  const minutes = (s.match(/(\d+)\s*(?:minutes?|mins?)\b/i) || [])[1];
  const bare = tolerantNumber(s);
  if (!days && !hours && !minutes) return bare !== null ? bare : null; // bare number = minutes
  return (parseInt(days, 10) || 0) * 1440 + (parseInt(hours, 10) || 0) * 60 + (parseInt(minutes, 10) || 0);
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
 */
export function coerceValue(value, type) {
  switch (type) {
    case 'percentage': {
      const n = tolerantNumber(value);
      return n !== null ? n : value;
    }
    case 'duration': {
      const n = durationToMinutes(value);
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
 * Coerce a result payload against a fields map (string or {type,enum} entries).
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