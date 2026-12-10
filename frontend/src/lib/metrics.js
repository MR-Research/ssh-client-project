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

/** Minutes → "127d 3h 42m" (compact table display). */
export function formatUptime(totalMinutes) {
  if (totalMinutes === null || totalMinutes === undefined || isNaN(totalMinutes)) return '—';
  const d = Math.floor(totalMinutes / 1440);
  const h = Math.floor((totalMinutes % 1440) / 60);
  const m = Math.round(totalMinutes % 60);
  return `${d}d ${h}h ${m}m`;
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
        rows.push({
          command,
          platform,
          host,
          site: leaf.site || '',
          status: leaf._ssh_status === true,
          error: leaf._ssh_error || null,
          metrics: (leaf.json_response && typeof leaf.json_response === 'object') ? leaf.json_response : {}
        });
      }
    }
  }
  return rows;
}

/** Flatten raw stream envelopes into display rows (same shape as flattenSnapshot rows). */
export function flattenEnvelopes(envelopes) {
  return (envelopes || []).map(env => ({
    command: env.commandName || '',
    platform: (env.server && env.server.platform) || '',
    host: (env.server && env.server.host) || '',
    site: (env.server && env.server.site) || '',
    status: env._ssh_status === true,
    error: env._ssh_error || null,
    metrics: (env.json_response && typeof env.json_response === 'object') ? env.json_response : {}
  }));
}

/** Convenience getters over a row's metrics map (coerced values assumed). */
export function rowCpu(row) { return parsePercent(row.metrics['CPU Usage (%)']); }
export function rowRamUsedPct(row) { return parsePercent(row.metrics['RAM Usage (%)']); }
export function rowRamUsedGb(row) { return coerceNumber(row.metrics['RAM Used (GB)']); }
export function rowRamTotalGb(row) { return coerceNumber(row.metrics['RAM Total (GB)']); }
export function rowUptimeMinutes(row) { return parseUptimeToMinutes(row.metrics['System Uptime']); }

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
    avgUptimeMin: average(rows, rowUptimeMinutes)
  };
}