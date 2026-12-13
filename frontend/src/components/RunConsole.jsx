// RunConsole — the live-run island for the main dashboard (wireframe 02),
// round-3 layout (item 3): the console now lives in Base.astro's FIXED BOTTOM
// BAR (sibling of the sticky top bar; shell + --app-bottombar-h live there).
//
//   • COLLAPSED STRIP (`.bottombar-strip`, always visible): Start/Stop,
//     scope + command selectors (#rc-scope, #rc-cmd — ids preserved), live
//     status dot/text, compact Total/Succeeded/Failed counters, and a
//     chevron that expands/collapses the drawer. Wraps to two rows <md.
//   • EXPANDED DRAWER (`.bottombar-drawer`, above the strip, ≤45vh with
//     internal scrolling; near-full-height on small screens): the full
//     results area — Summarized/Raw tabs, item-4 SELECTOR FILTERS
//     (#rc-results-cmd, #rc-filter-site, #rc-filter-server + id search),
//     GenericResultsTable — plus the Summarize switch and the Activity Log,
//     keeping today's col-8/col-4 grouping.
//
// All pre-round-3 run state/logic is unchanged (discovery refetch on
// 'dashboard:refresh', scope select with the /sites/site/:id "first server
// only" API quirk labeled, client-side validateCommandName, summarize
// toggle, Start/Stop via AbortController, "n results received" progress,
// streamNdjson over runUrl()).
//
// Cross-island:
//   • IN  — 'dashboard:quick-run' (RecentRuns "Run All Servers"): starts the
//     run AND expands the drawer (pre-existing mechanism, preserved).
//   • OUT — 'dashboard:live-run' (new, item 5): publishes the console's
//     current-run state { hasRun, running, aborted, runError, rows,
//     commandCharts, commandName, startedAt, finishedAt } so the
//     (separate-island) dashboard RunDetail can follow the current run —
//     same DOM-event pattern as 'dashboard:quick-run' / 'dashboard:refresh'.
//
// Summarize-mode rows are snapshot leaves keyed by host (no server name on
// the wire); when the leaf's (site, platform) group resolves to exactly one
// known server from discovery.availableServersDetailed, serverId is
// back-mapped so the table shows the server name and the server filter can
// match it (raw-mode envelopes already carry server.name).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { discover, runUrl, validateCommandName } from '../lib/api';
import { streamNdjson } from '../lib/ndjson-stream';
import { flattenSnapshot, flattenEnvelopes, summarizeRows } from '../lib/metrics';
import { coerceResult, fieldsFor } from '../lib/schema';
import GenericResultsTable from './GenericResultsTable';

const toTime = t => new Date(t).toLocaleTimeString('en-GB', { hour12: false });
// Equal max height for the results-table frame and the activity-log frame
// (Round-4 item 2): equal to each other and below the largest size the
// expanding drawer showed before (results 300 / log 220).
const RC_FRAME_MAX_H = 240;

const uniq = a => [...new Set(a.filter(Boolean))];
const normPlatform = p => {
  const x = String(p || '').toLowerCase();
  return /win/.test(x) ? 'windows' : /lin/.test(x) ? 'linux' : x;
};

export default function RunConsole() {
  const [discovery, setDiscovery] = useState(null);
  const [discoveryError, setDiscoveryError] = useState(null);

  const [scopeSel, setScopeSel] = useState('all');
  const [command, setCommand] = useState('all');
  const [summarize, setSummarize] = useState(true);
  const [running, setRunning] = useState(false);
  const [aborted, setAborted] = useState(false);
  const [startedAt, setStartedAt] = useState(null);
  const [finishedAt, setFinishedAt] = useState(null);
  const [streamMode, setStreamMode] = useState(null); // 'summarize' | 'raw'
  const [view, setView] = useState('summarized');     // table tab
  const [rows, setRows] = useState([]);
  const [envelopes, setEnvelopes] = useState([]);
  const [received, setReceived] = useState(0);
  const [runError, setRunError] = useState(null);
  const [log, setLog] = useState([]);
  // C4 — selector-only filter state, exactly { command, site, server, search }
  // (the old chip arrays are gone; "Reset filters" replaces "Clear all").
  const [filters, setFilters] = useState({ command: '', site: '', server: '', search: '' });
  // Item 3: the drawer above the strip is collapsed by default; any started
  // run (including quick-run) opens it.
  const [drawerOpen, setDrawerOpen] = useState(false);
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
    setFilters({ command: '', site: '', server: '', search: '' });
    setAborted(false);
    setStartedAt(Date.now());
    setFinishedAt(null);
    setDrawerOpen(true); // item 3: a started run opens the results drawer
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
        setFinishedAt(Date.now());
        pushLog(res.status === 200 && res.received ? 'ok' : 'warn',
          `stream ended — HTTP ${res.status}, ${res.received} line(s) received`);
        if (res.status !== 200) setRunError(`Stream ended with HTTP ${res.status}.`);
      })
      .catch(e => {
        setFinishedAt(Date.now());
        if (e?.name === 'AbortError') {
          setAborted(true);
          pushLog('warn', 'stopped by user (aborted)');
        } else {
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
  // Preserved mechanism: it pokes 'dashboard:quick-run'; here we start the
  // run AND auto-open the expanded drawer (item 3 requirement).
  const startRef = useRef(null);
  const runningRef = useRef(false);
  const pushLogRef = useRef(null);
  useEffect(() => { startRef.current = startRun; }, [startRun]);
  useEffect(() => { runningRef.current = running; }, [running]);
  useEffect(() => { pushLogRef.current = pushLog; }, [pushLog]);
  useEffect(() => {
    const h = e => {
      if (e?.detail?.scope) {
        setDrawerOpen(true); // watch the (possibly in-flight) run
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

  // Summarize-mode snapshot leaves are keyed by host; back-map the server
  // name when the (site, platform) group is unambiguous.
  const nameIndex = useMemo(() => {
    const idx = new Map();
    (discovery?.availableServersDetailed || []).forEach(s => {
      if (!s?.name) return;
      const k = `${s.site || ''}\u0000${normPlatform(s.platform)}`;
      if (!idx.has(k)) idx.set(k, []);
      idx.get(k).push(s.name);
    });
    return idx;
  }, [discovery]);

  const displayRows = useMemo(
    () => rows.map(r => {
      const d = { ...r, metrics: coerceResult(fieldsFor(commandCharts, r.command), r.metrics) };
      if (!d.serverId) {
        const names = nameIndex.get(`${r.site || ''}\u0000${normPlatform(r.platform)}`);
        if (names && names.length === 1) d.serverId = names[0];
      }
      return d;
    }),
    [rows, commandCharts, nameIndex]
  );

  // Item 5: publish the console's current-run state for the (separate-island)
  // dashboard RunDetail. Fires on mount (hasRun=false → idle) and on every
  // state change afterwards — the detail island renders progressively.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('dashboard:live-run', {
      detail: {
        hasRun: running || displayRows.length > 0,
        running,
        aborted,
        runError,
        rows: displayRows,
        commandCharts,
        commandName: command === 'all' ? 'all' : command,
        startedAt,
        finishedAt,
      }
    }));
  }, [running, aborted, runError, displayRows, commandCharts, command, startedAt, finishedAt]);

  // ── Item 4: selector filters (replace the chip row) ──────────────────
  const uCommands = uniq(displayRows.map(r => r.command));
  const siteOptions = useMemo(() => uniq([
    ...(discovery?.siteIdentifiers || []).map(s => s.name).filter(Boolean),
    ...displayRows.map(r => r.site).filter(Boolean)
  ]), [discovery, displayRows]);

  // Server options = the selected site's servers (all sites when no site is
  // chosen), further restricted to servers allowed to run the pinned command
  // per discovery.serverCommands. Edge: a site with no allowed servers →
  // empty list (only the "Any server" option remains, table shows the
  // no-match empty state). Servers observed in the current results but
  // missing from discovery are offered defensively.
  const serverCmds = discovery?.serverCommands || {};
  const optionsFor = (site, cmd) => {
    const base = (discovery?.availableServersDetailed || []).filter(s => !site || s.site === site);
    const allowed = cmd
      ? base.filter(s => (serverCmds[s.name] || s.allowedCommands || []).includes(cmd))
      : base;
    return allowed.map(s => s.name).filter(Boolean);
  };
  const serverOptions = useMemo(() => {
    const observed = uniq(displayRows
      .filter(r => (!filters.site || r.site === filters.site) && (!filters.command || r.command === filters.command))
      .map(r => r.serverId)
      .filter(Boolean));
    return uniq([
      ...optionsFor(filters.site, filters.command),
      ...observed
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [discovery, serverCmds, filters.site, filters.command, displayRows]);

  // A site/command change (or a new run) can invalidate the selected server
  // → clear it when the current options no longer offer it.
  useEffect(() => {
    if (filters.server && !serverOptions.includes(filters.server)) {
      setFilters(f => ({ ...f, server: '' }));
    }
  }, [serverOptions, filters.server]);

  const onFilterCommand = e => {
    const cmd = e.target.value;
    setFilters(f => ({
      ...f,
      command: cmd,
      // picking a command excludes servers not allowed to run it
      server: f.server && optionsFor(f.site, cmd).includes(f.server) ? f.server : ''
    }));
  };
  const onFilterSite = e => {
    const site = e.target.value;
    setFilters(f => ({
      ...f,
      site, // selecting a site narrows the server options
      server: f.server && optionsFor(site, f.command).includes(f.server) ? f.server : ''
    }));
  };
  // Selecting a server "resets to it": pin the site selector to that
  // server's own site (from discovery) so the two selectors always agree.
  const onFilterServer = e => {
    const v = e.target.value;
    const known = (discovery?.availableServersDetailed || []).find(s => s.name === v);
    setFilters(f => ({
      ...f,
      server: v,
      site: v
        ? (known ? (known.site || '') : (f.site && optionsFor(f.site, f.command).includes(v) ? f.site : ''))
        : f.site
    }));
  };
  const resetFilters = () => setFilters({ command: '', site: '', server: '', search: '' });

  const hasFilters = !!(filters.command || filters.site || filters.server || filters.search.trim());
  const q = filters.search.trim().toLowerCase();
  // A server matches a row when it IS the row's server (raw mode), when its
  // name equals the row's host, or when it is one of the discovery servers
  // at the row's (site, platform) group — the summarize snapshot collapses
  // same-host/same-platform servers into one leaf, so group membership is
  // the best-available attribution.
  const serverMatches = (r, v) =>
    r.serverId === v ||
    r.host === v ||
    (nameIndex.get(`${r.site || ''}\u0000${normPlatform(r.platform)}`) || []).includes(v);
  const filtered = displayRows.filter(r =>
    (!filters.command || r.command === filters.command) &&
    (!filters.site || r.site === filters.site) &&
    (!filters.server || serverMatches(r, filters.server)) &&
    (!q || [r.serverId, r.host, r.site, r.command].some(x => String(x || '').toLowerCase().includes(q)))
  );

  const sum = summarizeRows(displayRows);

  const scopeOptions = [{ value: 'all', label: 'All servers — all sites' }];
  (discovery?.siteIdentifiers || []).forEach(s => {
    scopeOptions.push({ value: `siteFirst|${s.id}`, label: `Site "${s.name}" — first server only (API quirk: /sites/site/:id runs one server)` });
    scopeOptions.push({ value: `site|${s.id}`, label: `Site "${s.name}" — all servers` });
    (s.servers || []).forEach(n =>
      scopeOptions.push({ value: `server|${s.id}|${n}`, label: `Site "${s.name}" → server ${n}` }));
  });

  // Strip status: the old badge derivation, plus the aborted distinction.
  const status = runError ? 'ERROR' : running ? 'RUNNING' : aborted ? 'ABORTED' : displayRows.length ? 'COMPLETED' : 'IDLE';
  const dotClass = { RUNNING: 'running', COMPLETED: 'completed', ABORTED: 'aborted', ERROR: 'error' }[status] || 'idle';

  return (
    <>
      {/* Expanded drawer — above the strip, ≤45vh, internal scrolling
          (near-full-height on small screens). Full results area + Activity
          Log, keeping today's col-8/col-4 grouping. */}
      {drawerOpen && (
        <div className="bottombar-drawer" id="rc-drawer" role="region" aria-label="Run console details — results and activity log">
          <div className="d-flex align-items-center gap-2 flex-wrap px-3 pt-2 pb-1">
            <span className="dash-card-title small">Console details</span>
            <span className="dash-card-meta">
              {discovery
                ? (streamMode === 'raw' ? 'raw envelope per server' : 'one snapshot per stream line')
                : 'discovery unavailable'}
            </span>
            <div className="form-check form-switch ms-auto ps-0">
              <input
                className="form-check-input"
                type="checkbox"
                role="switch"
                id="rc-summarize"
                checked={summarize}
                disabled={running || !discovery}
                onChange={e => setSummarize(e.target.checked)}
              />
              <label className="form-check-label small" htmlFor="rc-summarize" title="On: one snapshot per stream line · Off: one raw envelope per server (applies to the next run)">
                Summarize
              </label>
            </div>
          </div>
          {discoveryError && (
            <div className="alert alert-danger py-2 small mx-3 mb-2" role="alert">
              <strong>Backend unreachable</strong> — cannot load sites/commands: {discoveryError}
            </div>
          )}
          {runError && (
            <div className="alert alert-warning py-2 small mx-3 mb-2" role="alert">{runError}</div>
          )}
          {!discovery && !discoveryError && (
            <div className="alert alert-warning py-2 small mx-3 mb-2" role="alert">Waiting for discovery data from the backend…</div>
          )}

          <div className="p-3 pt-2">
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
                    {/* Item 4: selector filters — command (the pre-existing
                        pinned-command select, id preserved), site, server
                        (dependent on site + command's allowedCommands),
                        plus the id search input. No chip row. */}
                    <div className="d-flex align-items-center gap-1 flex-wrap">
                      <label className="small mb-0" htmlFor="rc-results-cmd" style={{ color: '#6c757d' }}>Command</label>
                      <select
                        id="rc-results-cmd"
                        className="form-select form-select-sm"
                        style={{ width: 'auto' }}
                        value={filters.command}
                        disabled={running}
                        onChange={onFilterCommand}
                        aria-label="Filter the results table by a single command (its schema columns)"
                      >
                        <option value="">All commands</option>
                        {uniq([...uCommands, ...(discovery?.availableCommands || [])].filter(c => c)).map(c => <option key={c} value={c}>{c}</option>)}
                      </select>
                      <label className="small mb-0" htmlFor="rc-filter-site" style={{ color: '#6c757d' }}>Site</label>
                      <select
                        id="rc-filter-site"
                        className="form-select form-select-sm"
                        style={{ width: 'auto' }}
                        value={filters.site}
                        disabled={running}
                        onChange={onFilterSite}
                        aria-label="Filter results by site"
                      >
                        <option value="">Any site</option>
                        {siteOptions.map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                      <label className="small mb-0" htmlFor="rc-filter-server" style={{ color: '#6c757d' }}>Server</label>
                      <select
                        id="rc-filter-server"
                        className="form-select form-select-sm"
                        style={{ width: 'auto' }}
                        value={filters.server}
                        disabled={running}
                        onChange={onFilterServer}
                        aria-label="Filter results by server"
                      >
                        <option value="">Any server</option>
                        {serverOptions.map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                      <input
                        type="search"
                        className="form-control form-control-sm"
                        style={{ width: 150 }}
                        placeholder="search by id…"
                        aria-label="Search results by server id"
                        value={filters.search}
                        onChange={e => setFilters(f => ({ ...f, search: e.target.value }))}
                      />
                      {hasFilters && (
                        <button type="button" className="chip-link" onClick={resetFilters} aria-label="Reset all result filters">
                          Reset filters
                        </button>
                      )}
                    </div>
                    <span className="dash-card-meta">
                      {filtered.length} of {displayRows.length} row(s){streamMode === 'summarize' ? ' · view-replace snapshots' : ''}
                    </span>
                  </div>
                  <div className="px-3 pb-3">
                    {view === 'raw' ? (
                      envelopes.length ? (
                        <div className="table-responsive" style={{ maxHeight: RC_FRAME_MAX_H, overflowY: 'auto', contain: 'paint', overscrollBehavior: 'contain' }}>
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
                      <div style={{ maxHeight: RC_FRAME_MAX_H, overflowY: 'auto', contain: 'paint', overscrollBehavior: 'contain' }}>
                        <GenericResultsTable rows={filtered} commandCharts={commandCharts} pinnedCommand={filters.command || null} />
                      </div>
                    )}
                  </div>
                </div>
              </div>
              <div className="col-12 col-lg-4 d-flex flex-column">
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
                  <div className="dash-card d-flex flex-column mt-2 flex-grow-1" style={{ minHeight: 0 }}>
                    <div className="dash-card-head">
                      <span className="dash-card-title" style={{ color: '#dee2e6' }}>Activity Log</span>
                      <span className="dash-card-meta">{log.length} event(s)</span>
                    </div>
                    <div
                      ref={logRef}
                      className="console-card flex-grow-1 p-2 mt-0"
                      style={{ minHeight: 120, maxHeight: RC_FRAME_MAX_H, overflowY: 'auto', contain: 'paint', overscrollBehavior: 'contain' }}
                      role="log"
                      aria-live="polite"
                      aria-label="Run activity log"
                    >
                      {log.length === 0 && <div className="log-line dim">— waiting for activity: start a run —</div>}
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
          </div>
        </div>
      )}

      {/* Collapsed strip — always visible; the fixed positioning itself comes
          from Base.astro's .bottombar shell (position:fixed; bottom:0;
          z-index above content/map, below modals; height
          var(--app-bottombar-h)). Wraps to two rows <md. */}
      <div className="bottombar-strip" role="toolbar" aria-label="Run console">
        <div className="rc-strip-main">
          {running ? (
            <button type="button" className="btn btn-outline-danger btn-sm" onClick={() => abortRef.current?.abort()}>
              ■ Stop
            </button>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" disabled={!discovery} onClick={() => startRun()}>
              ▶ Start
            </button>
          )}
          <select
            id="rc-scope"
            className="form-select form-select-sm"
            value={scopeSel}
            disabled={running || !discovery}
            onChange={e => setScopeSel(e.target.value)}
            aria-label="Run scope"
          >
            {scopeOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <select
            id="rc-cmd"
            className="form-select form-select-sm"
            value={command}
            disabled={running || !discovery}
            onChange={onCommandChange}
            aria-label="Command"
          >
            <option value="all">all</option>
            {(discovery?.availableCommands || []).map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="rc-strip-side">
          <span className="rc-status d-inline-flex align-items-center gap-1 small" role="status" title={runError || ''}>
            <span className={`rc-dot ${dotClass}`} aria-hidden="true"></span>
            {status === 'RUNNING' ? `RUNNING — ${received} line(s)` : status}
          </span>
          <span className="rc-counters small d-inline-flex align-items-center gap-2" aria-label={`Total ${sum.total}, succeeded ${sum.succeeded}, failed ${sum.failed}`}>
            <span title="Total results">T <b>{sum.total}</b></span>
            <span className="text-success" title="Succeeded">✓ <b>{sum.succeeded}</b></span>
            <span className="text-danger" title="Failed">✗ <b>{sum.failed}</b></span>
          </span>
          <button
            type="button"
            className="btn btn-outline-secondary btn-sm"
            aria-expanded={drawerOpen}
            aria-controls="rc-drawer"
            onClick={() => setDrawerOpen(o => !o)}
          >
            {drawerOpen ? '▴ Hide' : '▾ Details'}
          </button>
        </div>
      </div>
    </>
  );
}
