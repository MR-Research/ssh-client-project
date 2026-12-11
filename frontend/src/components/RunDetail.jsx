// RunDetail — wireframe 03 Panel B / STYLE.md §7 idiom, hash-routed at
// /runs#run/<id> (client-side only, no navigation): breadcrumb + mono run id
// + status badge over "GET /api/results/:id", a compact KPI card row (manifest
// counters + summarizeRows averages over the stored envelopes), a ChartHost
// row (plot-type chips + ApexCharts per the command's chart_type, envelopes
// coerced via coerceResult against each row's command schema), a
// GenericResultsTable ("Results by command" selector drives its all/pinned
// mode), and a small Leaflet map thumbnail of the included sites. ✕ returns
// to the list.
import { useEffect, useState } from 'react';
import { discover, getRun } from '../lib/api';
import { coerceResult, fieldsFor } from '../lib/schema';
import { summarizeRows, formatUptime } from '../lib/metrics';
import { useRunHash } from '../lib/use-hash-route';
import ChartHost from './ChartHost.jsx';
import GenericResultsTable from './GenericResultsTable.jsx';
import WorldMap from './WorldMap.jsx';

export default function RunDetail({ fallback = {} }) {
  const { runId, closeRun } = useRunHash();
  const [disc, setDisc] = useState(null);
  const [run, setRun] = useState(null);
  const [error, setError] = useState(null);
  const [pinnedCmd, setPinnedCmd] = useState('');

  // Discovery once (commandCharts + site coords for the map thumbnail).
  useEffect(() => {
    if (disc) return;
    let alive = true;
    discover().then(d => alive && setDisc(d)).catch(() => {});
    return () => { alive = false; };
  }, [disc]);

  // Load the run whenever the hash route target changes.
  useEffect(() => {
    if (!runId) {
      setRun(null);
      setError(null);
      return;
    }
    let alive = true;
    setRun(null);
    setError(null);
    setPinnedCmd('');
    getRun(runId)
      .then(r => alive && setRun(r))
      .catch(e => alive && setError(String(e?.message || e)));
    return () => { alive = false; };
  }, [runId]);

  if (!runId) return null;

  const cc = disc?.commandCharts || {};
  // Stored envelopes → display rows; each envelope is coerced against the
  // schema of ITS OWN command before flattening (multi-command runs).
  const rows = (run?.results || []).map(env => {
    const command = env?.commandName || '';
    return {
      command,
      platform: env?.server?.platform || '',
      host: env?.server?.host || '',
      serverId: env?.server?.name || '',
      site: env?.server?.site || '',
      status: env?._ssh_status === true,
      error: env?._ssh_error || null,
      metrics: coerceResult(fieldsFor(cc, command), env?.json_response || {})
    };
  });
  // Commands actually present in this run's results, in order of appearance —
  // options for the "Results by command" selector.
  const presentCommands = [...new Set(rows.map(r => r.command).filter(Boolean))];

  const m = run?.manifest;
  const sum = summarizeRows(rows);
  const chartCmd = m?.query?.commandName && m.query.commandName !== 'all'
    ? m.query.commandName
    : rows[0]?.command || disc?.availableCommands?.[0] || '';
  const siteNames = [...new Set(rows.map(r => r.site).filter(Boolean))];
  const duration = m?.startedAt && m?.finishedAt
    ? `${((new Date(m.finishedAt) - new Date(m.startedAt)) / 1000).toFixed(1)} s`
    : '—';

  const expected = m?.expected ?? sum.total;
  const received = m?.received ?? sum.total;
  const ok = m ? m.succeeded ?? sum.succeeded : sum.succeeded;
  const fail = m ? m.failed ?? sum.failed : sum.failed;

  const statusBadge = !m
    ? ['LOADING', 'badge-neutral']
    : m.status === 'aborted'
      ? ['ABORTED', 'badge-warn']
      : fail > 0 && ok > 0
        ? ['PARTIAL', 'badge-warn']
        : fail > 0
          ? ['FAILED', 'badge-fail']
          : ['OK', 'badge-ok'];

  return (
    <div className="dash-card">
      <div className="dash-card-head">
        <div className="d-flex align-items-center gap-2 flex-wrap">
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={closeRun} aria-label="Close run detail, return to list">
            ✕
          </button>
          <span className="dash-card-title">Run Detail</span>
          <span className="font-monospace small">{runId}</span>
          <span className={`badge rounded-pill ${statusBadge[1]}`}>{statusBadge[0]}</span>
        </div>
        <span className="dash-card-meta">
          <a className="chip-link" href="/runs">Runs</a> / {runId.slice(-14)} · GET /api/results/{runId} · read-only
        </span>
      </div>

      <div className="px-3 pb-3">
        {error && (
          <div className="alert alert-danger" role="alert">
            Could not load run {runId}: {error}
          </div>
        )}
        {!run && !error && <div className="text-secondary small">Loading run…</div>}

        {run && (
          <>
            {/* Compact KPI card row (§7) */}
            <div className="row g-2 mb-3">
              {[
                ['Duration', duration],
                ['Expected', expected],
                ['Received', received],
                ['Succeeded', ok, 'text-success'],
                ['Failed', fail, 'text-danger'],
                ['Avg CPU', sum.avgCpu != null ? `${sum.avgCpu.toFixed(1)}%` : '—'],
                ['Avg RAM', sum.avgRamPct != null ? `${sum.avgRamPct.toFixed(1)}%` : '—'],
                ['Avg Uptime', formatUptime(sum.avgUptimeMin)]
              ].map(([label, value, cls]) => (
                <div className="col-6 col-md-3 col-xxl" key={label}>
                  <div className={`dash-card px-3 py-2 ${cls || ''}`}>
                    <div className="kpi-label">{label}</div>
                    <div className="kpi-value-sm">{value}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Chart row (plot-type chips + ApexCharts per chart_type) */}
            <div className="dash-card mb-3">
              <div className="dash-card-head">
                <span className="dash-card-title">Results Chart</span>
                <span className="dash-card-meta">
                  {m?.endpoint || ''} · command: {m?.query?.commandName || 'all'}
                </span>
              </div>
              <div className="px-3 pb-3">
                <ChartHost rows={rows} commandName={chartCmd} commandCharts={cc} height={300} />
              </div>
            </div>

            {/* Results table (GenericResultsTable): mode ALL when the
                "Results by command" selector is on All commands, mode PINNED
                (one column per declared field of the picked command) otherwise. */}
            <div className="dash-card mb-3">
              <div className="dash-card-head">
                <span className="dash-card-title">Results Table</span>
                <span className="dash-card-meta">{rows.length} row(s) · frozen snapshot from results.ndjson</span>
              </div>
              <div className="d-flex align-items-center gap-2 px-3 pb-2">
                <label className="small" htmlFor="rd-table-command" style={{ color: '#6c757d' }}>Results by command</label>
                <select
                  id="rd-table-command"
                  className="form-select form-select-sm"
                  style={{ width: 'auto' }}
                  value={pinnedCmd}
                  onChange={e => setPinnedCmd(e.target.value)}
                  aria-label="Show results for all commands or a single command"
                >
                  <option value="">All commands</option>
                  {presentCommands.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div className="px-3 pb-3">
                <div className="overflow-auto" style={{ maxHeight: 340 }}>
                  <GenericResultsTable
                    rows={rows}
                    commandCharts={cc}
                    pinnedCommand={pinnedCmd || null}
                    showUpdated={false}
                  />
                </div>
              </div>
            </div>

            {/* Map thumbnail of the included sites */}
            {siteNames.length > 0 && (
              <div className="dash-card">
                <div className="dash-card-head">
                  <span className="dash-card-title">Sites in Run</span>
                  <span className="dash-card-meta">{siteNames.join(', ')}</span>
                </div>
                <div className="px-3 pb-3">
                  <WorldMap fallback={fallback} siteFilter={siteNames} height={240} />
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
