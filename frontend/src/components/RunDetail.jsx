// RunDetail — the UNIFIED run-detail widget (round 3, item 5). One component
// serves both:
//
//   • STORED runs — the pre-existing /runs hash-routed view (useRunHash,
//     `GET /api/results/:id`): breadcrumb + mono run id + status badge,
//     compact KPI card row (manifest counters + summarizeRows averages),
//     Sites-in-Run card FIRST (R6: moved above the chart), then the Results
//     Chart card (ChartHost), then the Results Table card SECOND (R6-7);
//     the "Results by command" selector filters BOTH panels — pinned mode
//     shows one command's table + that command's per-field chart, unpinned
//     mode ("All commands") shows the full table + the summary quartet
//     donut (R4 item 9; live mode unified the same way).
//     /runs#run/<id> default (unpinned) behaviour is summary-donut + full
//     table; pinning a command switches the chart to field mode.
//     /runs#run/<id> behaviour is UNCHANGED (no `dashboard`/`live` props
//     there → the stored code path runs exactly as before).
//
//   • LIVE runs — dashboard mode (`dashboard` prop): no hash routing (avoids
//     /runs#run/<id> collisions); in-page state only. Follows the
//     RunConsole island via the 'dashboard:live-run' DOM event (the same
//     cross-island pattern as 'dashboard:quick-run' / 'dashboard:refresh'):
//     renders progressively as the NDJSON stream delivers snapshots, shows
//     COMPLETED/ABORTED/ERROR when the run finishes, and — once the backend
//     has persisted the finished run (listRuns(1) shows a newer id) —
//     promotes to the stored view for full manifest KPIs. When idle it
//     shows the most recent stored run; with no runs recorded it shows a
//     hint card.
//
// Prop contract: { runId?, live?, dashboard?, fallback? }
//   runId     — explicit stored-run id (overrides the hash when set);
//   live      — live-run handle for same-tree embeds: { status
//               ('running'|'completed'|'aborted'|'error'), rows (coerced
//               display rows), commandCharts, commandName, startedAt,
//               finishedAt };
//   dashboard — true on the main dashboard: event-following mode above;
//   fallback  — site-coords fallback for the WorldMap thumbnail.
import { useEffect, useMemo, useRef, useState } from 'react';
import { discover, getPublicRun, getRun, listRuns } from '../lib/api';
import { coerceResult, fieldsFor } from '../lib/schema';
import { chartableFieldsOf } from './ChartHost.jsx';
import { summarizeRows, formatUptime, formatDurationSeconds, envelopeRows, filterRowsByCommand } from '../lib/metrics';
import { summaryQuartet } from '../lib/chart-summary';
import { useRunHash, parseShareToken } from '../lib/use-hash-route';
import ChartHost from './ChartHost.jsx';
import GenericResultsTable from './GenericResultsTable.jsx';
import WorldMap from './WorldMap.jsx';
import ShareButton from './ShareButton.jsx';

export default function RunDetail({ fallback = {}, runId = null, live: liveProp = null, dashboard = false }) {
  const { runId: hashRunId, shareToken, closeRun } = useRunHash();
  // R4-c SHARE mode: a 32-hex token in the hash (/runs#<token>) renders the
  // run's PUBLIC payload (GET /api/public/results/:token — no cookie) with
  // FULL visualization parity with the authenticated stored view: the public
  // payload carries { manifest, results, commandCharts }, i.e. the same shape
  // as a stored run, so the entire stored-mode body (KPI cards, results
  // table, chart incl. calendar/summary branches, sites-in-run map) runs
  // unchanged — only the commandCharts source switches from discovery to the
  // payload itself. No live-run wiring, no share button inside the public
  // view (it would 401 for an anonymous viewer).
  const isShare = !!shareToken;
  const [disc, setDisc] = useState(null);
  const [run, setRun] = useState(null);
  const [error, setError] = useState(null);
  const [pinnedCmd, setPinnedCmd] = useState('');
  // R7-a: share-viewer default field (seeded from the public payload's
  // defaultChart; '' otherwise → ChartHost falls back to its first field).
  const [shareDefaultField, setShareDefaultField] = useState(null);

  // Dashboard (live) mode state — in-page only, never touches the hash.
  const [live, setLive] = useState(null);
  const [storedId, setStoredId] = useState(null);
  const [listError, setListError] = useState(null);
  const [listChecked, setListChecked] = useState(false);
  const liveRef = useRef(null);
  const baselineRef = useRef(null); // newest run id seen while idle
  useEffect(() => { liveRef.current = live; }, [live]);

  // Discovery once (commandCharts + site coords for the map thumbnail).
  // Share mode skips it: the public payload carries its own commandCharts
  // (resolved server-side), and the cookie-gated discovery endpoint would
  // 401 for an anonymous share viewer. `parseShareToken()` covers the first
  // mount effect (hook state not synced yet — see use-hash-route).
  useEffect(() => {
    if (disc || isShare || parseShareToken()) return;
    let alive = true;
    discover().then(d => alive && setDisc(d)).catch(() => {});
    return () => { alive = false; };
  }, [disc, isShare]);

  // The stored target: dashboard → in-page state; /runs → explicit prop (if
  // any) or the hash route. On /runs (no props) this is the hash id, so the
  // fetch flow below is byte-identical to the pre-round-3 component.
  const storedTarget = dashboard ? storedId : (runId ?? hashRunId);

  // Load the run whenever the target changes. R4-c: a share-token hash
  // targets the PUBLIC endpoint instead (same payload shape — `run` below is
  // reused verbatim); 404 (unknown / revoked token) lands in `error` with the
  // backend message, rendered by the not-found card below.
  // `parseShareToken()` on the first run: the hook's shareToken is still null
  // there (SSR-safe initial state), and going straight to the public fetch
  // keeps the anonymous page from ever firing a cookie-gated request. The
  // hook sync then re-runs this effect for the SAME token — the fetchedRef
  // guard skips the duplicate, and the cleanup keeps the in-flight fetch
  // alive when the hash still points at the same token (invalidating it
  // would drop the only result and leave the public view blank).
  const fetchedRef = useRef(null);
  useEffect(() => {
    let alive = true;
    const shareNow = shareToken || parseShareToken();
    if (shareNow && fetchedRef.current === shareNow) return undefined;
    if (!shareNow && !storedTarget) {
      fetchedRef.current = null;
      setRun(null);
      setError(null);
      return () => { alive = false; };
    }
    fetchedRef.current = shareNow || null;
    setRun(null);
    setError(null);
    setPinnedCmd('');
    if (shareNow) {
      getPublicRun(shareNow)
        .then(r => alive && setRun(r))
        .catch(e => alive && setError(String(e?.message || e)));
    } else {
      getRun(storedTarget)
        .then(r => alive && setRun(r))
        .catch(e => alive && setError(String(e?.message || e)));
    }
    return () => {
      if (shareNow) {
        // same-token re-run (hook sync) keeps the fetch; any real route change
        // invalidates it.
        if (parseShareToken() !== shareNow) alive = false;
      } else {
        alive = false;
      }
    };
  }, [storedTarget, shareToken, isShare]);

  // R7-a: PUBLIC viewers land on the sharer's default plot when the payload
  // carries one AND it names a command actually recorded in the run (the
  // server validated it at mint time; this is the render-side guard). The
  // field itself is seeded into ChartHost via initialField below.
  useEffect(() => {
    if (!isShare || !run || !run.defaultChart) return;
    const dc = run.defaultChart;
    const cmds = new Set((run.results || []).map(r => r && r.commandName).filter(Boolean));
    if (cmds.has(dc.command)) {
      setPinnedCmd(dc.command);
      setShareDefaultField(dc.field);
    }
  }, [isShare, run]);

  // Dashboard mode: follow the RunConsole island.
  useEffect(() => {
    if (!dashboard) return undefined;
    let alive = true;

    // A finished (or client-aborted) run has been persisted by the backend
    // before the stream closed → switch to the stored view (full manifest
    // KPIs) when a newer run id appears; otherwise keep the live view.
    const promoteLatest = () => {
      listRuns(1).then(r => {
        const latest = (r.runs || [])[0] || null;
        if (latest && latest.id !== baselineRef.current) {
          baselineRef.current = latest.id;
          setLive(null);
          setStoredId(latest.id);
        }
      }).catch(() => { /* keep the live view */ });
    };

    // Idle start: most recent stored run (listRuns(1)) if any.
    const loadLatest = () => {
      listRuns(1)
        .then(r => {
          if (!alive) return;
          const latest = (r.runs || [])[0] || null;
          baselineRef.current = latest ? latest.id : null;
          setListError(null);
          setListChecked(true);
          if (!liveRef.current) setStoredId(baselineRef.current);
        })
        .catch(e => {
          if (alive) { setListChecked(true); setListError(String(e?.message || e)); }
        });
    };
    loadLatest();

    const h = e => {
      const d = e?.detail;
      if (!d) return;
      if (d.hasRun) {
        setLive({
          status: d.running ? 'running' : (d.runError ? 'error' : d.aborted ? 'aborted' : 'completed'),
          rows: d.rows || [],
          commandCharts: d.commandCharts || {},
          commandName: d.commandName || '',
          startedAt: d.startedAt || null,
          finishedAt: d.finishedAt || null,
        });
        if (!d.running) promoteLatest();
      } else if (liveRef.current) {
        setLive(null);
        promoteLatest(); // a persisted zero-result run would still be newest
      }
    };
    window.addEventListener('dashboard:live-run', h);
    return () => {
      alive = false;
      window.removeEventListener('dashboard:live-run', h);
    };
  }, [dashboard]);

  // A new live run (new startedAt token) resets the table's pin — mirrors the
  // stored-target reset above.
  const liveToken = live ? live.startedAt : null;
  useEffect(() => { if (liveToken) setPinnedCmd(''); }, [liveToken]);

  if (!live && !storedTarget && !isShare && !dashboard) return null;

  // Dashboard idle state: nothing live, no stored run selected → hint card.
  if (dashboard && !live && !storedTarget && !isShare) {
    return (
      <div className="dash-card">
        <div className="dash-card-head">
          <span className="dash-card-title">Run Detail</span>
          <span className="badge rounded-pill badge-neutral">IDLE</span>
        </div>
        <div className="px-3 pb-3">
          {listError
            ? <div className="alert alert-danger py-2 small mb-0" role="alert">Could not load run history: {listError}</div>
            : !listChecked
              ? <div className="text-secondary small">Loading run history…</div>
              : <div className="text-secondary small">No runs recorded yet — start a run from the Run Console bar and it will appear here as the stream delivers results.</div>}
        </div>
      </div>
    );
  }

  // ── Shared body: stored data or live data feed the same frames ─────────
  const isLive = !!live;
  // commandCharts source: live → the console's discovery; share → the PUBLIC
  // payload's server-resolved commandCharts (R4-c full-parity requirement);
  // stored → discovery.
  const cc = isLive ? (live.commandCharts || {}) : isShare ? (run?.commandCharts || {}) : (disc?.commandCharts || {});
  // Stored envelopes → display rows; each envelope is coerced against the
  // schema of ITS OWN command before flattening (multi-command runs).
  // Array json_responses (multiple records per server, e.g. the AD user list
  // from get_pw_expiry_dates) expand into one row per element
  // (metrics.envelopeRows).
  const rows = isLive
    ? (live.rows || [])
    : (run?.results || []).flatMap(env => {
      const command = env?.commandName || '';
      const fields = fieldsFor(cc, command);
      return envelopeRows(env).map(row => ({ ...row, metrics: coerceResult(fields, row.metrics || {}) }));
    });
  // Commands actually present in this run's results, in order of appearance —
  // options for the "Results by command" selector (from UNFILTERED rows:
  // pinning must not remove the other options — R4 item 8).
  const presentCommands = [...new Set(rows.map(r => r.command).filter(Boolean))];

  // R7-a: (command · field) options for the ShareButton default-plot
  // selector — the SAME key space ChartHost offers (expanded rows: r.command
  // × metric keys), deduped per command and label-sorted. null → the
  // selector stays hidden (run-list rows keep the old one-button UI).
  // NOTE: plain computation, NOT useMemo — this sits AFTER the conditional
  // early returns above, where hooks would violate hook order (React #310).
  const shareChartOptions = (() => {
    if (!rows.length) return null;
    const byCmd = new Map();
    for (const r of rows) {
      const cmd = r.command;
      if (!cmd) continue;
      if (!byCmd.has(cmd)) byCmd.set(cmd, []);
      byCmd.get(cmd).push(r);
    }
    const opts = [];
    for (const [cmd, cmdRows] of byCmd) {
      // EXACT viewer rule: chartableFieldsOf (schema-declared set minus
      // `hidden`, else auto-detected numeric metrics) — a pick must always
      // name a field the public field <select> actually offers.
      for (const f of chartableFieldsOf(cmdRows, fieldsFor(cc, cmd))) {
        opts.push({ command: cmd, field: f, label: `${cmd} · ${f}` });
      }
    }
    return opts.length ? opts : null;
  })();
  // R4 item 8: the pinned command filters the table's rows (the component
  // filters too, belt-and-braces — filterRowsByCommand is idempotent).
  const tableRows = filterRowsByCommand(rows, pinnedCmd);

  const m = isLive ? null : run?.manifest;
  const sum = summarizeRows(rows);
  const chartCmdRaw = isLive ? live.commandName : m?.query?.commandName;
  const chartCmd = chartCmdRaw && chartCmdRaw !== 'all'
    ? chartCmdRaw
    : rows[0]?.command || disc?.availableCommands?.[0] || '';
  // R4 item 9 — the unified selector drives BOTH panels: the chart follows
  // the pinned command when set, else the run's primary command; the chart
  // panel's MODE is what changes — pinned → per-field chart, unpinned →
  // summary quartet donut (all commands).
  const activeCmd = pinnedCmd || chartCmd;
  const chartMode = pinnedCmd ? 'field' : 'summary';
  const chartRows = pinnedCmd ? tableRows : rows;
  // R4 item 9 — summary quartet from the existing manifest/sum values;
  // live runs have no `expected` (null → dropped from the donut).
  // R6-8 — summaryQuartet now drops every non-pie key (`received`,
  // `expected`, junk): the donut plots SUCCEEDED / FAILED only and the
  // center shows their plotted sum; the KPI cards below intentionally KEEP
  // Expected/Received (KPI/manifest concepts — never pie slices).
  const summary = summaryQuartet({
    expected: isLive ? null : (m?.expected ?? sum.total),
    received: isLive ? sum.total : (m?.received ?? sum.total),
    succeeded: isLive ? sum.succeeded : (m?.succeeded ?? sum.succeeded),
    failed: isLive ? sum.failed : (m?.failed ?? sum.failed)
  });
  const siteNames = [...new Set(rows.map(r => r.site).filter(Boolean))];
  const duration = isLive
    ? (live.startedAt
      ? (live.finishedAt
        ? `${((new Date(live.finishedAt) - new Date(live.startedAt)) / 1000).toFixed(1)} s`
        : live.status === 'running' ? 'in progress…' : '—')
      : '—')
    : (m?.startedAt && m?.finishedAt
      ? `${((new Date(m.finishedAt) - new Date(m.startedAt)) / 1000).toFixed(1)} s`
      : '—');

  const expected = isLive ? '—' : (m?.expected ?? sum.total);
  const received = isLive ? sum.total : (m?.received ?? sum.total);
  const ok = m ? m.succeeded ?? sum.succeeded : sum.succeeded;
  const fail = m ? m.failed ?? sum.failed : sum.failed;

  const statusBadge = isLive
    ? live.status === 'running'
      ? ['RUNNING', 'badge-warn']
      : live.status === 'error'
        ? ['ERROR', 'badge-fail']
        : live.status === 'aborted'
          ? ['ABORTED', 'badge-warn']
          : ['COMPLETED', 'badge-ok']
    : !m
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
          {!dashboard && !isShare && (
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={closeRun} aria-label="Close run detail, return to list">
              ✕
            </button>
          )}
          <span className="dash-card-title">{isShare ? 'Shared Run' : 'Run Detail'}</span>
          <span className="font-monospace small">{isLive ? 'live run' : isShare ? `${shareToken.slice(0, 8)}…${shareToken.slice(-4)}` : storedTarget}</span>
          <span className={`badge rounded-pill ${statusBadge[1]}`}>{statusBadge[0]}</span>
        </div>
        {/* R6-4: the stored-mode meta construct (Runs / <id> · … breadcrumb,
            dashboard 'most recent' phrasing, trailing permission tag) is
            removed; the span is dropped entirely when it would end up empty.
            Live + share metas survive (share's trailing permission tag
            stripped). */}
        {/* R6: the share-view meta ('public share view — token in the URL
            hash…') is removed — the card title carries identity. The live
            meta stays (it distinguishes progressive snapshots). */}
        {isLive && (
          <span className="dash-card-meta">
            live stream — progressive snapshots from the console
          </span>
        )}
        {/* R4-c: stored mode only — the share action beside the meta line.
            (ShareButton renders nothing on 401/404/503; open-legacy mode
            answers 200 without a cookie, so it works in both auth states.) */}
        {!isLive && !isShare && storedTarget && <ShareButton runId={storedTarget} variant="sm" chartOptions={shareChartOptions} />}
      </div>

      <div className="px-3 pb-3">
        {/* R6-11/L-3: NO sign-in affordance in the public view — anonymous
            recipients get no login links from the shared run. */}
        {isShare && (
          <div className="alert alert-secondary d-flex align-items-center" role="note">
            <span>Shared run — public view</span>
          </div>
        )}
        {error && (
          <div className="alert alert-danger" role="alert">
            {isShare
              ? `Could not open this shared run: ${error}`
              : `Could not load run ${storedTarget}: ${error}`}
          </div>
        )}
        {!isLive && !run && !error && <div className="text-secondary small">{isShare ? 'Loading shared run…' : 'Loading run…'}</div>}

        {(isLive || run) && (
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
                ['Avg Uptime', sum.avgUptimeSec != null ? formatDurationSeconds(sum.avgUptimeSec) : (sum.avgUptimeMin != null ? formatUptime(sum.avgUptimeMin) : '—')]
              ].map(([label, value, cls]) => (
                <div className="col-6 col-md-3 col-xxl" key={label}>
                  <div className={`dash-card px-3 py-2 ${cls || ''}`}>
                    <div className="kpi-label">{label}</div>
                    <div className="kpi-value-sm">{value}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Map thumbnail of the included sites. Share (public) mode keeps
                the card but renders the site list instead of the Leaflet
                map: the map would fire discovery (401 for an anonymous
                viewer — console noise) and external tile requests; the
                names ARE the card's data. Table/chart/calendar parity is
                unaffected (decision 10). */}
            {siteNames.length > 0 && (
              <div className="dash-card mb-3">
                <div className="dash-card-head">
                  <span className="dash-card-title">Sites in Run</span>
                  {/* R6-4: the chip/legend strip listing every site/OS value
                      is removed; the widget keeps its title + real content
                      (map / chips) below. */}
                </div>
                <div className="px-3 pb-3">
                  {isShare ? (
                    <div className="d-flex flex-wrap gap-2">
                      {siteNames.map(s => <span key={s} className="chip">{s}</span>)}
                    </div>
                  ) : (
                    <WorldMap fallback={fallback} siteFilter={siteNames} height={240} />
                  )}
                </div>
              </div>
            )}

            {/* Chart row — R6-7: the Results Chart card renders FIRST (the
                Results Table card moved below it); R4-a per-field
                chart_type renderers + R4 item 9: unpinned → summary
                quartet donut, pinned → per-field chart of the pinned
                command (mode/summary props on ChartHost). The "Results by
                command" selector (in the table card) is the UNIFIED filter:
                ALL (unpinned) → full table + summary donut; PINNED → that
                command's table rows + that command's per-field chart. */}
            <div className="dash-card mb-3">
              <div className="dash-card-head">
                <span className="dash-card-title">Results Chart</span>
                {/* R6-4: the head meta ('live console run · command: …' /
                    '/run · command: … · summary view (all commands)') is
                    removed — the card title carries identity. */}
              </div>
              <div className="px-3 pb-3">
                <ChartHost
                  key={isShare ? `share-field:${shareDefaultField || ''}` : undefined}
                  rows={chartRows}
                  commandName={activeCmd}
                  commandCharts={cc}
                  height={300}
                  mode={chartMode}
                  summary={summary}
                  initialField={isShare ? (shareDefaultField || '') : ''}
                />
              </div>
            </div>

            {/* R4 item 9 — the Results Table card now sits BELOW the chart
                card (R6-7); the "Results by command" selector is the
                UNIFIED filter: ALL (unpinned) → full table + summary
                donut; PINNED → that command's table rows + that
                command's per-field chart. R6-4: the row-count/frozen-
                snapshot meta span is removed (the table itself speaks). */}
            <div className="dash-card mb-3">
              <div className="dash-card-head">
                <span className="dash-card-title">Results Table</span>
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
                <div className="overflow-auto" style={{ maxHeight: 340, contain: 'paint' }}>
                  <GenericResultsTable
                    rows={tableRows}
                    commandCharts={cc}
                    pinnedCommand={pinnedCmd || null}
                    showUpdated={false}
                  />
                </div>
              </div>
            </div>

          </>
        )}
      </div>
    </div>
  );
}
