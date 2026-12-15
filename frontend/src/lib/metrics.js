/**
 * src/lib/metrics.js — metric parsing + summarize-snapshot flattening.
 *
 * get_server_stats fields: "CPU Usage (%)": "8.42 %", "RAM Total (GB)": 63.95,
 * "RAM Used (GB)", "RAM Free (GB)", "RAM Usage (%)": "44.27 %",
 * "System Uptime": "127 Days, 3 Hours, 42 Minutes".
 */

/** "8.42 %" → 8.42; numbers pass through; unparseable → null. */
export function parsePercent(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const m = value.match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
}

/** "14.73 %" → 14.73 (same tolerant rule as parsePercent, semantic alias). */
export const parseNumeric = parsePercent;

/** "127 Days, 3 Hours, 42 Minutes" → 183222 (minutes). null when unparseable. */
export function parseUptimeToMinutes(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return value; // already minutes? pass through
  const s = String(value);
  const days = (s.match(/(\d+)\s*Day/i) || [])[1];
  const hours = (s.match(/(\d+)\s*Hour/i) || [])[1];
  const minutes = (s.match(/(\d+)\s*Min/i) || [])[1];
  if (!days && !hours && !minutes) return null;
  return (parseInt(days, 10) || 0) * 1440 + (parseInt(hours, 10) || 0) * 60 + (parseInt(minutes, 10) || 0);
}

/** Minutes → "127d 3h 42m" (compact table display). LEGACY (C3): kept
 *  untouched; inputs were total minutes. New seconds-based display uses
 *  formatDurationSeconds below. */
export function formatUptime(totalMinutes) {
  if (totalMinutes === null || totalMinutes === undefined || isNaN(totalMinutes)) return '—';
  const d = Math.floor(totalMinutes / 1440);
  const h = Math.floor((totalMinutes % 1440) / 60);
  const m = Math.round(totalMinutes % 60);
  return `${d}d ${h}h ${m}m`;
}

/**
 * C3 (Round-3 item 7): duration field values are elapsed SECONDS. Unit ladder
 * for axis/label summarisation (largest unit where value ≥ 1 wins for 'auto').
 */
export const DURATION_UNIT_FACTORS = { s: 1, min: 60, hr: 3600, day: 86400, yr: 31536000 };

/** Auto unit for a seconds value: largest of s/min/hr/day/yr where value ≥ 1.
 *  Unparseable / < 1s → 's'. */
export function autoDurationUnit(value) {
  const n = typeof value === 'number' ? value : parseNumeric(value);
  if (n == null || isNaN(n) || n < 1) return 's';
  let unit = 's';
  for (const u of Object.keys(DURATION_UNIT_FACTORS)) {
    if (n / DURATION_UNIT_FACTORS[u] >= 1) unit = u;
  }
  return unit;
}

/**
 * Elapsed seconds → display string (C3).
 *   unit 'auto' (default): largest unit where value ≥ 1, with the next-lower
 *     remainder — 10986120 → '127d 3h'; 3600 → '1h 0m'; 45 → '45s'.
 *   forced unit ('s'|'min'|'hr'|'day'|'yr'): value divided by the unit
 *     factor, ≤1dp at ≥10, ≤2dp below — used for rescaled axis values.
 * Defensive: null/empty → '—', unparseable → raw text.
 */
export function formatDurationSeconds(value, unit = 'auto') {
  const n = typeof value === 'number' ? value : parseNumeric(value);
  if (n == null || isNaN(n)) {
    return value === null || value === undefined || value === '' ? '—' : String(value);
  }
  if (unit !== 'auto' && !DURATION_UNIT_FACTORS[unit]) unit = 'auto';
  if (unit === 'auto') {
    const u = autoDurationUnit(n);
    const factor = DURATION_UNIT_FACTORS[u];
    const big = Math.floor(n / factor);
    const remainder = n - big * factor;
    const compact = { s: `${big}s`, min: `${big}m`, hr: `${big}h`, day: `${big}d`, yr: `${big}y` }[u];
    const lower = { s: null, min: 's', hr: 'min', day: 'hr', yr: 'day' }[u];
    if (!lower) return compact;
    const small = Math.floor(remainder / DURATION_UNIT_FACTORS[lower]);
    const smallLabel = { s: `${small}s`, min: `${small}m`, hr: `${small}h` }[lower];
    return `${compact} ${smallLabel}`;
  }
  const scaled = n / DURATION_UNIT_FACTORS[unit];
  const dp = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
  return `${parseFloat(scaled.toFixed(dp))} ${unit}`;
}

/**
 * Flatten a summarize-mode snapshot line into display rows.
 * Snapshot shape: { <command>: { <platform>: { <host>: { site, _ssh_status,
 *   _ssh_error, json_response } } } }
 *
 * @param {object} snapshot - one summarize NDJSON line (full aggregate so far)
 * @returns {Array<{command, platform, host, site, status, error, metrics}>}
 */
export function flattenSnapshot(snapshot) {
  const rows = [];
  if (!snapshot || typeof snapshot !== 'object') return rows;
  for (const [command, platforms] of Object.entries(snapshot)) {
    if (!platforms || typeof platforms !== 'object') continue;
    for (const [platform, hosts] of Object.entries(platforms)) {
      if (!hosts || typeof hosts !== 'object') continue;
      for (const [host, leaf] of Object.entries(hosts)) {
        if (!leaf || typeof leaf !== 'object') continue;
        rows.push(...leafRows(command, platform, host, leaf));
      }
    }
  }
  return rows;
}

/**
 * Human label for an expanded array-item row — the element's own identity
 * field when it has one (AD lists: DisplayName/UserName, hosts: Hostname).
 */
function itemLabel(o) {
  return o.DisplayName || o.UserName || o.Hostname || o.Name || null;
}

/**
 * Expand ONE stream/stored envelope into 1..n display rows. A json_response
 * that is a JSON ARRAY (e.g. the AD user list from get_pw_expiry_dates —
 * multiple records per server) becomes one row per object element, each
 * carrying `itemIndex` and a preferred `label`; the summarize wire form wraps
 * such arrays under `_items` (see server.js createSummarizeWriter), which is
 * also expanded here. Object output stays a single row — exact previous
 * behaviour.
 */
export function envelopeRows(env) {
  const base = {
    command: env.commandName || env.command || '',
    platform: (env.server && env.server.platform) || env.platform || '',
    host: (env.server && env.server.host) || env.host || '',
    site: (env.server && env.server.site) || env.site || '',
    serverId: (env.server && env.server.name) || env.serverId || '',
    status: env._ssh_status === true,
    error: env._ssh_error || null
  };
  const jr = env.json_response;
  const items = Array.isArray(jr) ? jr : (jr && Array.isArray(jr._items) ? jr._items : null);
  if (items) {
    const objs = items.filter(o => o && typeof o === 'object');
    if (objs.length) {
      return objs.map((o, i) => ({ ...base, metrics: o, itemIndex: i, label: itemLabel(o) }));
    }
    return [{ ...base, metrics: {} }];
  }
  return [{ ...base, metrics: (jr && typeof jr === 'object') ? jr : {} }];
}

/** Same expansion for a summarize-snapshot leaf { site, _ssh_status, _ssh_error, json_response }. */
export function leafRows(command, platform, host, leaf) {
  if (!leaf || typeof leaf !== 'object') return [];
  return envelopeRows({
    command,
    platform,
    host,
    site: leaf.site || '',
    _ssh_status: leaf._ssh_status,
    _ssh_error: leaf._ssh_error,
    json_response: leaf.json_response
  });
}

/** Flatten raw stream envelopes into display rows (same shape as flattenSnapshot rows). */
export function flattenEnvelopes(envelopes) {
  return (envelopes || []).flatMap(env => envelopeRows(env));
}

/** Convenience getters over a row's metrics map (coerced values assumed). */
export function rowCpu(row) { return parsePercent(row.metrics['CPU Usage (%)']); }
export function rowRamUsedPct(row) { return parsePercent(row.metrics['RAM Usage (%)']); }
export function rowRamUsedGb(row) { return coerceNumber(row.metrics['RAM Used (GB)']); }
export function rowRamTotalGb(row) { return coerceNumber(row.metrics['RAM Total (GB)']); }
export function rowUptimeMinutes(row) { return parseUptimeToMinutes(row.metrics['System Uptime']); }
/** C3: duration fields coerce to SECONDS — summarise them in seconds. */
export function rowUptimeSeconds(row) {
  const v = row.metrics['System Uptime'];
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const fromString = parseUptimeToMinutes(v);
  return fromString == null ? null : fromString * 60; // legacy string form was minutes
}

function coerceNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') { const m = v.match(/-?\d+(\.\d+)?/); return m ? parseFloat(m[0]) : null; }
  return null;
}

/** Mean of a numeric extractor over rows (ignores nulls); null when no data. */
export function average(rows, extract) {
  const vals = rows.map(extract).filter(v => typeof v === 'number' && !isNaN(v));
  if (!vals.length) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

/* ------------------------------------------------------------------ *
 * Phase B — type-aware display formatters (additive; the type system  *
 * itself lives in schema.js — everything below is display-only and     *
 * never mutates data). All formatters are defensive: null/empty → '—', *
 * unparseable values pass through as raw text.                          *
 * ------------------------------------------------------------------ */

/** 44.27 | '44.27 %' | '44.27' → '44.3%' (1dp, unit appended). */
export function formatPercentage(value) {
  if (value === null || value === undefined || value === '') return '—';
  const n = parsePercent(value);
  return n === null ? String(value) : `${n.toFixed(1)}%`;
}


/** ISO-8601/epoch → locale '11 Jun 2026, 14:30:05' (en-GB, 24h, table-safe). */
export function formatDateTimeValue(value) {
  if (value === null || value === undefined || value === '') return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (isNaN(d.getTime())) return String(value);
  return d.toLocaleString('en-GB', { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

/** LEGACY (C3): total-MINUTES → compact '2d 3h 15m'. Superseded by
 *  formatDurationSeconds for schema 'duration' cells (now seconds); kept
 *  exported so pre-C3 callers/tests keep working. */
export function formatDuration(minutes) {
  const n = typeof minutes === 'number' ? minutes : parsePercent(minutes);
  if (n === null || isNaN(n)) return minutes === null || minutes === undefined || minutes === '' ? '—' : String(minutes);
  const total = Math.round(n);
  const d = Math.floor(total / 1440);
  const h = Math.floor((total % 1440) / 60);
  const m = total % 60;
  const parts = [];
  if (d > 0) parts.push(`${d}d`);
  if (d > 0 || h > 0) parts.push(`${h}h`);
  parts.push(`${m}m`);
  return parts.join(' ');
}

/** 'YYYY-MM-DD' → locale '11 Jun 2026' (parsed at local midnight — no TZ drift). */
export function formatDateValue(value) {
  if (value === null || value === undefined || value === '') return '—';
  const d = new Date(`${String(value).trim().slice(0, 10)}T00:00:00`);
  if (isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString('en-GB', { year: 'numeric', month: 'short', day: '2-digit' });
}

/** 'HH:mm:ss' → 'hh:mm:ss'; accepts 'h:mm [AM|PM]' and normalizes to 24h. */
export function formatTimeValue(value) {
  if (value === null || value === undefined || value === '') return '—';
  const m = String(value).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/);
  if (!m) return String(value);
  let h = parseInt(m[1], 10);
  const mer = (m[4] || '').toUpperCase();
  if (mer === 'PM' && h < 12) h += 12;
  if (mer === 'AM' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${m[2]}:${m[3] || '00'}`;
}

/** true/'yes'/… → 'Yes'; false/'no'/… → 'No'; other non-empty → raw text. */
export function formatBinaryLabel(value) {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  if (value === null || value === undefined || value === '') return '—';
  const v = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'y', 'on', 'enabled', 'enable'].includes(v)) return 'Yes';
  if (['false', '0', 'no', 'n', 'off', 'disabled', 'disable'].includes(v)) return 'No';
  return String(value);
}

/**
 * Declared type → badge class for the small type chip (Bootstrap 5 is
 * loaded globally; badge-ok/fail/warn/neutral are the app's custom
 * theme classes from Base.astro). Unknown types fall back to badge-neutral.
 */
export const TYPE_CHIP_CLASSES = {
  string: 'bg-secondary',
  number: 'bg-primary',
  boolean: 'bg-info text-dark',
  percentage: 'bg-success',
  duration: 'bg-warning text-dark',
  datetime: 'bg-dark',
  date: 'bg-dark',
  time: 'bg-dark',
  categorical: 'bg-info text-dark',
  binary: 'bg-success'
};

/** Types that map onto a numeric chart axis (percentage/number/duration). */
export function isNumericChartType(type) {
  return type === 'percentage' || type === 'number' || type === 'duration';
}

/**
 * Single entry point for schema-aware cell rendering.
 *
 * @param {*} value        coerced (or raw) field value
 * @param {string} type    declared field type (SUPPORTED_TYPES; '' when undeclared)
 * @param {string[]|null} enumVals categorical enum whitelist (optional)
 * @returns {{text:string, badge:string|null, tone:string|null, warn:boolean,
 *            typeClass:string, typeLabel:string}}
 *   text      display text ('—' for null/empty/missing values)
 *   badge     value-level chip class — 'chip' (categorical), 'badge-ok',
 *             'badge-warn', 'badge-fail', 'badge-neutral' (binary/boolean
 *             states); null = plain unadorned text
 *   tone      'ok' | 'fail' | 'warn' — semantic coloring of the value, or null
 *   warn      true when a categorical value falls outside the declared enum
 *             (caller renders a subtle warning outline)
 *   typeClass TYPE_CHIP_CLASSES[type], or 'badge-neutral' for unknown types
 *   typeLabel the declared type name, or 'raw' when undeclared/unknown
 */
export function formatFieldValue(value, type, enumVals) {
  const typeClass = TYPE_CHIP_CLASSES[type] || 'badge-neutral';
  const typeLabel = TYPE_CHIP_CLASSES[type] ? type : 'raw';
  const empty = { text: '—', badge: null, tone: null, warn: false, typeClass, typeLabel };
  if (value === null || value === undefined || value === '') return empty;
  switch (type) {
    case 'percentage':
      return { ...empty, text: formatPercentage(value) };
    case 'duration':
      // C3: coerced duration values are seconds → seconds-based human display
      // (legacy formatDuration(minutes) superseded; helper kept for RunDetail).
      return { ...empty, text: formatDurationSeconds(value) };
    case 'datetime':
      return { ...empty, text: formatDateTimeValue(value) };
    case 'date':
      return { ...empty, text: formatDateValue(value) };
    case 'time':
      return { ...empty, text: formatTimeValue(value) };
    case 'number':
      return { ...empty, text: typeof value === 'number' ? String(Math.round(value * 100) / 100) : String(value) };
    case 'boolean':
      if (value === true) return { text: 'true', badge: 'badge-ok', tone: 'ok', warn: false, typeClass, typeLabel };
      if (value === false) return { text: 'false', badge: 'badge-fail', tone: 'fail', warn: false, typeClass, typeLabel };
      return { ...empty, text: String(value) };
    case 'binary': {
      const label = formatBinaryLabel(value);
      if (label === 'Yes') return { text: label, badge: 'badge-ok', tone: 'ok', warn: false, typeClass, typeLabel };
      if (label === 'No') return { text: label, badge: 'badge-warn', tone: 'warn', warn: false, typeClass, typeLabel };
      return { ...empty, text: label };
    }
    case 'categorical': {
      const label = String(value).trim();
      const inEnum = !Array.isArray(enumVals) || enumVals.length === 0 || enumVals.includes(label);
      return { text: label, badge: 'chip', tone: null, warn: !inEnum, typeClass, typeLabel };
    }
    case 'string':
      return { ...empty, text: String(value) };
    default:
      return { ...empty, text: String(value) }; // undeclared/unknown type → raw + neutral chip
  }
}

/**
 * R4 item 8 — command filter: keep only rows whose `command` equals the
 * pinned command. Falsy `pinned` → rows returned unchanged (no copy); rows
 * whose command is ''/missing are dropped when a pin is set.
 */
export function filterRowsByCommand(rows, pinned) {
  if (!pinned) return rows;
  const target = String(pinned);
  return rows.filter(r => r.command === target);
}

/** KPI summary over result rows: counts + averages for the KPI strip. */
export function summarizeRows(rows) {
  const ok = rows.filter(r => r.status);
  return {
    total: rows.length,
    succeeded: ok.length,
    failed: rows.length - ok.length,
    successRate: rows.length ? Math.round((ok.length / rows.length) * 100) : null,
    avgCpu: average(rows, rowCpu),
    avgRamPct: average(rows, rowRamUsedPct),
    avgUptimeMin: average(rows, rowUptimeMinutes),
    avgUptimeSec: (() => {
      // C3-correct: prefer the coerced seconds value; fall back to the legacy
      // minutes helper (×60) only when no numeric seconds value exists.
      const numeric = rows.map(r => (typeof r.metrics?.['System Uptime'] === 'number' ? r.metrics['System Uptime'] : null)).filter(v => v != null);
      if (numeric.length) return average(numeric, x => x);
      return null;
    })()
  };
}