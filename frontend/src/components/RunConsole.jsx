// RunConsole — the live-run island for the main dashboard (wireframe 02).
// Controls: scope select (the /sites/site/:id "first server only" API quirk is
// labeled explicitly), command select (client-validated via validateCommandName),
// summarize toggle (default on), Start/Stop (AbortController), "n results
// received" progress. Streams via streamNdjson over runUrl().
// Below: filter chips (command/site/server + search-by-id, all client-side),
// Live Results table (Summarized/Raw tabs, GenericResultsTable,
// "Results by command" pinned-command select) in a col-8/col-4 row with the
// KPI trio (4+4+4 inside the col-4), Activity Log full-width below — the trio
// (Total/Succeeded/Failed)
// Activity Log console — the compact KPI trio (Total/Succeeded/Failed)
// sits on top of the log column. Then the Run Detail row: a CONSTANT 460px
// box (no page reflow when a run populates it) — ChartHost schema-type
// plots (bar/scatter/donut per field type) over a fixed-height table frame.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { discover, runUrl, validateCommandName } from '../lib/api';
import { streamNdjson } from '../lib/ndjson-stream';
import { flattenSnapshot, flattenEnvelopes, summarizeRows } from '../lib/metrics';
import { coerceResult, fieldsFor } from '../lib/schema';
import ChartHost from './ChartHost.jsx';
import GenericResultsTable from './GenericResultsTable';

const toTime = t => new Date(t).toLocaleTimeString('en-GB', { hour12: false });

export default function RunConsole() {
  const [discovery, setDiscovery] = useState(null);
  const [discoveryError, setDiscoveryError] = useState(null);

  const [scopeSel, setScopeSel] = useState('all');
  const [command, setCommand] = useState('all');
  const [summarize, setSummarize] = useState(true);
  const [running, setRunning] = useState(false);
  const [streamMode, setStreamMode] = useState(null); // 'summarize' | 'raw'
  const [view, setView] = useState('summarized');     // table tab
  const [rows, setRows] = useState([]);
  const [envelopes, setEnvelopes] = useState([]);
  const [received, setReceived] = useState(0);
  const [runError, setRunError] = useState(null);
  const [log, setLog] = useState([]);
  const [filters, setFilters] = useState({ commands: [], sites: [], servers: [], search: '' });
  const [detailCmd, setDetailCmd] = useState(''); // Run Detail row: command to visualize
  const [resultsCmd, setResultsCmd] = useState(''); // Results table: '' = ALL, else pinned command
  const abortRef = useRef(null);
  const logRef = useRef(null);

  const pushLog = useCallback((kind, text) => {
    setLog(p => [...p.slice(-299), { ts: Date.now(), kind, text }]);
  }, []);

  // Discovery (sites/commands/commandCharts) — refetch on 'dashboard:refresh'.
  useEffect(() => {
    let alive = true;
    const load = () => {
      discover()
        .then(d => alive && (setDiscovery(d), setDiscoveryError(null)))
        .catch(e => alive && setDiscoveryError(String(e?.message || e)));
    };
    load();
    window.addEventListener('dashboard:refresh', load);
    return () => {
      alive = false;
      window.removeEventListener('dashboard:refresh', load);
    };
  }, []);

  // Auto-scroll the activity log.
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log]);

  // Raw mode: display rows derive from the accumulated envelopes.
  useEffect(() => {
    if (streamMode === 'raw' && envelopes.length) {
      setRows(flattenEnvelopes(envelopes).map((r, i) => ({
        ...r,
        serverId: envelopes[i]?.server?.name,
        updatedAt: Date.now()
      })));
    }
  }, [envelopes, streamMode]);

  const parseScopeSel = v => {
    if (v === 'all') return { type: 'all' };
    const [kind, id, name] = v.split('|');
    return kind === 'server' ? { type: 'server', id, name } : { type: kind, id };
  };

  const startRun = useCallback((scopeOverride) => {
    if (running) return;
    const scope = scopeOverride || parseScopeSel(scopeSel);
    const v = validateCommandName(command, discovery?.availableCommands);
    if (!v.valid) {
      setRunError(`Command "${command}" was rejected client-side (${v.reason}) — pick a known command.`);
      return;
    }
    const { url, label } = runUrl(scope, {
      commandName: command === 'all' ? 'all' : command,
      summarize
    });
    const mode = summarize ? 'summarize' : 'raw';
    // Reset state for the new run.
    setRunError(null);
    setRows([]);
    setEnvelopes([]);
    setReceived(0);
    setStreamMode(mode);
    setView('summarized');
    setDetailCmd('');
    setResultsCmd('');
    setRunning(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    pushLog('info', `run started — ${label} — ${url}`);
    streamNdjson(url, {
      signal: ctrl.signal,
      onMessage: (msg) => {
        setReceived(c => c + 1);
        if (mode === 'summarize') {
          // summarize=true lines are full aggregates → view-replace.
          const rs = flattenSnapshot(msg).map(r => ({ ...r, updatedAt: Date.now() }));
          setRows(rs);
          pushLog('ok', `snapshot received — ${rs.length} row(s): ${rs.filter(r => r.status).length} ok, ${rs.filter(r => !r.status).length} failed`);
        } else {
          const ok = msg._ssh_status === true;
          pushLog(
            ok ? 'ok' : 'err',
            `result — ${msg.commandName} @ ${msg.server?.name || msg.server?.host || '?'} — ${ok ? 'ok' : `failed: ${msg._ssh_error || 'ssh error'}`}`
          );
          setEnvelopes(prev => [...prev, msg]);
        }
      },
      onError: (res, body) => {
        const detail = body ? JSON.stringify(body).slice(0, 300) : `HTTP ${res.status}`;
        pushLog('err', `stream error — ${detail}`);
        setRunError(`Request failed: ${detail}`);
      }
    })
      .then(res => {
        pushLog(res.status === 200 && res.received ? 'ok' : 'warn',
          `stream ended — HTTP ${res.status}, ${res.received} line(s) received`);
        if (res.status !== 200) setRunError(`Stream ended with HTTP ${res.status}.`);
      })
      .catch(e => {
        if (e?.name === 'AbortError') pushLog('warn', 'stopped by user (aborted)');
        else {
          pushLog('err', `stream failed — ${e?.message || e}`);
          setRunError(`Stream failed: ${e?.message || e}`);
        }
      })
      .finally(() => {
        setRunning(false);
        abortRef.current = null;
      });
  }, [running, scopeSel, command, summarize, discovery, pushLog]);

  // Quick Actions card ("Run All Servers") triggers the console across islands.
  const startRef = useRef(null);
  const runningRef = useRef(false);
  const pushLogRef = useRef(null);
  useEffect(() => { startRef.current = startRun; }, [startRun]);
  useEffect(() => { runningRef.current = running; }, [running]);
  useEffect(() => { pushLogRef.current = pushLog; }, [pushLog]);
  useEffect(() => {
    const h = e => {
      if (e?.detail?.scope) {
        if (runningRef.current) {
          if (pushLogRef.current) pushLogRef.current('warn', 'run already in progress — quick run ignored');
          return;
        }
        setScopeSel('all');
        startRef.current({ type: 'all' });
      }
    };
    window.addEventListener('dashboard:quick-run', h);
    return () => window.removeEventListener('dashboard:quick-run', h);
  }, []);

  // Command select — validated client-side on change (mirrors backend rules).
  const onCommandChange = e => {
    const val = e.target.value;
    setCommand(val);
    const v = validateCommandName(val, discovery?.availableCommands);
    setRunError(v.valid ? null : `Command "${val}" is not allowed (${v.reason}).`);
  };

  const commandCharts = discovery?.commandCharts || {};
  const displayRows = useMemo(
    () => rows.map(r => ({ ...r, metrics: coerceResult(fieldsFor(commandCharts, r.command), r.metrics) })),
    [rows, commandCharts]
  );

  const uniq = a => [...new Set(a.filter(Boolean))];
  const uCommands = uniq(displayRows.map(r => r.command));
  const uSites = uniq(displayRows.map(r => r.site));
  const uServers = uniq(displayRows.map(r => r.serverId || r.host));

  const hasFilters = filters.commands.length > 0 || filters.sites.length > 0 ||
    filters.servers.length > 0 || filters.search.trim() !== '';
  const q = filters.search.trim().toLowerCase();
  const filtered = displayRows.filter(r =>
    (!filters.commands.length || filters.commands.includes(r.command)) &&
    (!filters.sites.length || filters.sites.includes(r.site)) &&
    (!filters.servers.length || filters.servers.includes(r.serverId || r.host)) &&
    (!q || [r.serverId, r.host, r.site, r.command].some(x => String(x || '').toLowerCase().includes(q)))
  );

  const toggleFilter = (key, val) =>
    setFilters(f => ({ ...f, [key]: f[key].includes(val) ? f[key].filter(x => x !== val) : [...f[key], val] }));

  // Pinned command for the charts — the explicit "Results by command" select
  // takes precedence, then the Run Detail selector, then a single/derived one.
  const pinnedCmd = resultsCmd || detailCmd || (command !== 'all' ? command : (uCommands[0] || discovery?.availableCommands?.[0] || ''));
  // Run Detail row (always rendered): disabled/idle until a run delivers data;
  // Stop keeps the last results, so chips stay enabled once data has arrived.
  const detailDisabled = displayRows.length === 0;
  // The results-area pin drives the detail row's command (same state, one
  // source of truth for table mode + charts).
  useEffect(() => { setDetailCmd(resultsCmd); }, [resultsCmd]);
  const detailRows = detailCmd ? filtered.filter(r => r.command === detailCmd) : filtered;
  const detailBadge = runError
    ? ['ERROR', 'badge-fail']
    : running
      ? ['RUNNING', 'badge-warn']
      : displayRows.length
        ? ['COMPLETED', 'badge-ok']
        : ['IDLE', 'badge-neutral'];
  const sum = summarizeRows(displayRows);

  const scopeOptions = [{ value: 'all', label: 'All servers — all sites' }];
  (discovery?.siteIdentifiers || []).forEach(s => {
    scopeOptions.push({ value: `siteFirst|${s.id}`, label: `Site "${s.name}" — first server only (API quirk: /sites/site/:id runs one server)` });
    scopeOptions.push({ value: `site|${s.id}`, label: `Site "${s.name}" — all servers` });
    (s.servers || []).forEach(n =>
      scopeOptions.push({ value: `server|${s.id}|${n}`, label: `Site "${s.name}" → server ${n}` }));
  });

  const chipRow = (title, values, key) => values.map(v => (
    <button
      key={`${key}:${v}`}
      type="button"
      className={filters[key].includes(v) ? 'chip active' : 'chip'}
      onClick={() => toggleFilter(key, v)}
      aria-pressed={filters[key].includes(v)}
    >
      {title}: {v} <span className="x" aria-hidden="true">✕</span>
    </button>
  ));

  return (
    <section aria-label="Run console" className="d-flex flex-column gap-3">
      {discoveryError && (
        <div className="alert alert-danger" role="alert">
          <strong>Backend unreachable</strong> — cannot load sites/commands: {discoveryError}
        </div>
      )}

      {/* Console controls */}
      <div className="dash-card">
        <div className="dash-card-head">
          <span className="dash-card-title">Run Console</span>
          <span className="dash-card-meta">
            {running
              ? <span className="badge badge-warn rounded-pill">● Running — {received} results received</span>
              : displayRows.length
                ? <span className="badge badge-ok rounded-pill">Completed — {received} line(s) · {displayRows.length} row(s)</span>
                : <span className="text-secondary">idle — pick a scope &amp; command, then Start</span>}
          </span>
        </div>
        <div className="px-3 pb-3">
          <div className="row g-2 gy-3 align-items-end">
            <div className="col-12 col-md-4">
              <label className="form-label small mb-1" htmlFor="rc-scope">Scope</label>
              <select
                id="rc-scope"
                className="form-select form-select-sm w-100"
                value={scopeSel}
                disabled={running || !discovery}
                onChange={e => setScopeSel(e.target.value)}
              >
                {scopeOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            <div className="col-12 col-md-4">
              <label className="form-label small mb-1" htmlFor="rc-cmd">Command</label>
              <select
                id="rc-cmd"
                className="form-select form-select-sm w-100"
                value={command}
                disabled={running || !discovery}
                onChange={onCommandChange}
              >
                <option value="all">all (every saved command)</option>
                {(discovery?.availableCommands || []).map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="col-12 col-md-3">
              <label className="form-label small mb-1" htmlFor="rc-summarize" title="On: one snapshot per stream line · Off: one raw envelope per server">
                Summarize
              </label>
              <div className="form-check form-switch ps-0">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="rc-summarize"
                  role="switch"
                  checked={summarize}
                  disabled={running || !discovery}
                  onChange={e => setSummarize(e.target.checked)}
                />
                <label className="form-check-label visually-hidden" htmlFor="rc-summarize">Summarize</label>
                <span className="d-block small text-secondary">{summarize ? 'snapshot per line' : 'raw envelope per server'}</span>
              </div>
            </div>
            <div className="col-12 col-md-3 text-md-end">
              {running ? (
                <button type="button" className="btn btn-outline-danger btn-sm" onClick={() => abortRef.current?.abort()}>
                  ■ Stop
                </button>
              ) : (
                <button type="button" className="btn btn-primary btn-sm" disabled={!discovery} onClick={() => startRun()}>
                  ▶ Start Run
                </button>
              )}
            </div>
          </div>
          {(runError || !discovery && !discoveryError) && (
            <div className="alert alert-warning py-2 small mt-2 mb-0" role="alert">
              {runError || 'Waiting for discovery data from the backend…'}
            </div>
          )}
        </div>
      </div>

      {/* Live Results (col-8) grouped with the KPI trio (col-4, split 4+4+4);
          Activity Log spans full width below. */}
      <div className="row g-3">
        <div className="col-12 col-lg-8">
          <div className="dash-card h-100">
            <div className="dash-card-head">
              <span className="dash-card-title">{running ? 'Live Results' : 'Results'}</span>
              <div className="nav nav-pills nav-sm gap-1 flex-wrap" role="group" aria-label="Result view">
                <button type="button" className={`btn btn-sm ${view === 'summarized' ? 'btn-primary' : 'btn-outline-secondary'}`}
                  onClick={() => setView('summarized')} aria-pressed={view === 'summarized'}>
                  Summarized
                </button>
                <button type="button" className={`btn btn-sm ${view === 'raw' ? 'btn-primary' : 'btn-outline-secondary'}`}
                  disabled={streamMode !== 'raw'}
                  title={streamMode !== 'raw' ? 'Raw envelopes stream only when Summarize is off' : ''}
                  onClick={() => setView('raw')} aria-pressed={view === 'raw'}>
                  Raw
                </button>
              </div>
              <div className="d-flex align-items-center gap-1">
                <label className="small mb-0" htmlFor="rc-results-cmd" style={{ color: '#6c757d' }}>Results by command</label>
                <select
                  id="rc-results-cmd"
                  className="form-select form-select-sm"
                  style={{ width: 'auto' }}
                  value={resultsCmd}
                  disabled={running}
                  onChange={e => setResultsCmd(e.target.value)}
                  aria-label="Filter the results table by a single command (its schema columns)"
                >
                  <option value="">All commands</option>
                  {uniq([...uCommands, ...(discovery?.availableCommands || [])].filter(c => c)).map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <span className="dash-card-meta">
                {filtered.length} of {displayRows.length} row(s){streamMode === 'summarize' ? ' · view-replace snapshots' : ''}
              </span>
            </div>
            <div className="px-3 pb-2">
              {(uCommands.length > 1 || uSites.length > 1 || uServers.length > 1 || hasFilters) && (
                <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
                  {uCommands.map(v => chipRow('cmd', [v], 'commands'))}
                  {uSites.map(v => chipRow('site', [v], 'sites'))}
                  {uServers.map(v => chipRow('server', [v], 'servers'))}
                  <input
                    type="search"
                    className="form-control form-control-sm"
                    style={{ maxWidth: 190 }}
                    placeholder="search by server id…"
                    aria-label="Search results by server id"
                    value={filters.search}
                    onChange={e => setFilters(f => ({ ...f, search: e.target.value }))}
                  />
                  {hasFilters && (
                    <button type="button" className="chip-link" onClick={() => setFilters({ commands: [], sites: [], servers: [], search: '' })}>
                      Clear all
                    </button>
                  )}
                </div>
              )}
              {view === 'raw' ? (
                envelopes.length ? (
                  <div className="table-responsive" style={{ maxHeight: 420, overflowY: 'auto' }}>
                    <table className="table table-sm align-middle server-table" aria-label="Raw stream envelopes">
                      <thead>
                        <tr>
                          <th scope="col">#</th>
                          <th scope="col">Command</th>
                          <th scope="col">Server</th>
                          <th scope="col">Site</th>
                          <th scope="col">Status</th>
                          <th scope="col">Payload</th>
                        </tr>
                      </thead>
                      <tbody>
                        {envelopes.map((e, i) => (
                          <tr key={i}>
                            <td className="text-secondary">{i + 1}</td>
                            <td>{e.commandName || '—'}</td>
                            <td className="font-monospace">{e.server?.name || e.server?.host || '—'}</td>
                            <td>{e.server?.site || '—'}</td>
                            <td>
                              {e._ssh_status === true
                                ? <span className="badge badge-ok rounded-pill">OK</span>
                                : <span className="badge badge-fail rounded-pill">FAIL</span>}
                            </td>
                            <td>
                              <details>
                                <summary className="small text-secondary" style={{ cursor: 'pointer' }}>JSON</summary>
                                <pre className="small mb-0 p-2 rounded" style={{ background: '#ffffff', border: '1px solid #dee2e6', maxHeight: 160, overflow: 'auto', fontSize: 10 }}>{JSON.stringify(e, null, 1)}</pre>
                              </details>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="p-3 text-secondary small">No raw envelopes yet — enable Raw view on a non-summarized run.</div>
                )
              ) : (
                <div style={{ maxHeight: 420, overflowY: 'auto' }}>
                  <GenericResultsTable rows={filtered} commandCharts={commandCharts} pinnedCommand={resultsCmd || null} />
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="col-12 col-lg-4">
          {/* KPI trio (counts only — schema-agnostic): the col-4 split 4+4+4 */}
          <div className="row g-2">
            {[
              ['Total', sum.total, ''],
              ['Succeeded', sum.succeeded, 'text-success'],
              ['Failed', sum.failed, 'text-danger']
            ].map(([label, value, cls]) => (
              <div key={label} className="col-4">
                <div className={`dash-card px-2 py-2 h-100 ${cls}`}>
                  <div className="d-flex justify-content-between align-items-center">
                    <div className="kpi-label">{label}</div>
                    <div className={`kpi-value-sm ${cls}`}>{value}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="col-12">
          <div className="dash-card flex-grow-1 d-flex flex-column" style={{ minHeight: 0 }}>
            <div className="dash-card-head">
              <span className="dash-card-title" style={{ color: '#dee2e6' }}>Activity Log</span>
              <span className="dash-card-meta">{log.length} event(s)</span>
            </div>
            <div
              ref={logRef}
              className="console-card flex-grow-1 p-2 mt-0"
              style={{ minHeight: 160, maxHeight: 420, overflowY: 'auto' }}
              role="log"
              aria-live="polite"
              aria-label="Run activity log"
            >
              {log.length === 0 && <div className="log-line dim">— waiting for activity: start a run above —</div>}
              {log.map((l, i) => (
                <div key={i} className={`log-line ${l.kind}${i === log.length - 1 ? ' recent' : ''}`}>
                  {toTime(l.ts)} {l.text}
                </div>
              ))}
              <span className="console-cursor" aria-hidden="true">▊</span>
            </div>
          </div>
        </div>
      </div>

      {/* Run Detail row (STYLE.md §7) — ALWAYS rendered as a fixed-height row.
          Before/without a run: fully drawn but disabled — idle status badge,
          run id placeholder, ChartHost schema-type plot (chips + field
          selector), empty-state chart + table areas — all inside CONSTANT
          sub-frames so populating the row never reflows the page.
          When a run starts/completes: populated from the console's tracked
          rows; new runs replace contents, Stop keeps the last results.
          The command is pinned via the Results-area "Results by command"
          select (pinnedCmd = resultsCmd || detailCmd || derived). */}
      <div className="dash-card d-flex flex-column" style={{ height: 460, minHeight: 460, overflow: 'hidden' }}>
        <div className="dash-card-head">
          <span className="dash-card-title">Run Detail</span>
          <span className={`badge rounded-pill ${detailBadge[1]}`}>{detailBadge[0]}</span>
          <span className="dash-card-meta">
            <span className="font-monospace">{detailDisabled ? '—' : 'live run'}</span>
            {' · command: '}{pinnedCmd || '—'} · {displayRows.length} result(s) — recorded by the backend, full history under Runs
          </span>
        </div>
        <div className="px-3 pb-3 flex-grow-1 d-flex flex-column" style={{ minHeight: 0 }}>
          {runError && (
            <div className="alert alert-danger py-2 small" role="alert">Run error: {runError}</div>
          )}
          {/* Chart: ChartHost owns the §6 plot-type chips + field selector.
              Fixed 230px frame (≈54px of controls/hint + 170px plot) →
              the whole row stays a constant 460px regardless of data. */}
          <div style={{ height: 230, overflow: 'hidden' }}>
            <ChartHost
              rows={detailRows}
              commandName={pinnedCmd}
              commandCharts={commandCharts}
              height={170}
              disabled={detailDisabled}
              discoveryError={discoveryError}
            />
          </div>
          {/* Table area: fixed ~150px scroll frame (empty-state row when idle;
              shrinks when the run-error alert is occupying the row). */}
          <div className="border-top mt-2 flex-grow-1" style={{ borderColor: '#dee2e6', minHeight: 0, maxHeight: runError ? 110 : 150, overflowY: 'auto' }}>
            {detailDisabled
              ? <div className="p-3 text-secondary small" style={{ opacity: 0.7 }}>No results table yet — start a run to populate it.</div>
              : <GenericResultsTable rows={detailRows} commandCharts={commandCharts} pinnedCommand={detailCmd || null} showUpdated={false} emptyText="No results match the current command — pick another above." />}
          </div>
        </div>
      </div>
    </section>
  );
}
