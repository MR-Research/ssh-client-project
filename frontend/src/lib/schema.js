/**
 * src/lib/schema.js — frontend mirror of backend lib/schema.js.
 *
 * Consumes the rendering contract from GET / → commandCharts:
 *   { [command]: { chart_type: 'barplot'|'scatter'|'pie'|'', fields: { name: type } } }
 *
 * coerceResult() normalizes result values to their declared types BEFORE they
 * reach widgets/tables (tolerant: "8.42 %" → 8.42, "1,234" → 1234).
 */

export const SUPPORTED_CHART_TYPES = ['barplot', 'scatter', 'pie'];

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

/** Coerce one value to a declared type. Never throws; unconvertible → original. */
export function coerceValue(value, type) {
  if (type === 'number') {
    if (typeof value === 'number') return Number.isFinite(value) ? value : value;
    if (typeof value === 'string') {
      const cleaned = value.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
      if (cleaned) {
        const n = parseFloat(cleaned[0]);
        if (Number.isFinite(n)) return n;
      }
    }
    return value;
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
  return value; // unspecified / unknown → passthrough
}

/**
 * Coerce a result payload against a fields map.
 * Handles both the raw envelope shape (json_response object) and summarize
 * snapshot leaf shape (json_response with metrics spread in).
 */
export function coerceResult(fields, result) {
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

/** Coerce a full stream envelope's json_response using the envelope's commandName. */
export function coerceEnvelope(commandCharts, envelope) {
  if (!envelope || typeof envelope !== 'object') return envelope;
  if (!envelope.json_response || typeof envelope.json_response !== 'object') return envelope;
  const fields = fieldsFor(commandCharts, envelope.commandName);
  return { ...envelope, json_response: coerceResult(fields, envelope.json_response) };
}