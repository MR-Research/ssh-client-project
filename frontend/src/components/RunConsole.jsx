// RunConsole — the live-run island for the main dashboard (wireframe 02),
// round-3 bottom-bar layout (item 3) + Round-4 selection redesign
// (items 11/12, contract R4-b). The console lives in Base.astro's FIXED
// BOTTOM BAR (sibling of the sticky top bar; shell + --app-bottombar-h live
// there).
//
//   • COLLAPSED STRIP (`.bottombar-strip`, always visible): Start (N)/Stop
//     where N = planSelection(selection, ctx).expected (the frontend mirror
//     of the backend plan — preview.ok gates Start, 0 pairs → disabled with
//     a "no executable pairs" title), the three selection triggers
//     #rc-cmd "⌘ Cmds · all|N", #rc-sites "⌂ Sites · all|N",
//     #rc-servers "⇄ Servers · all|N" (R4-b: #rc-scope retired — the old
//     scope/command <select>s and their options builder are gone), the
//     blocked-pair warning, live status dot/text, compact
//     Total/Succeeded/Failed counters, and a chevron that expands/collapses
//     the details panel. Wraps to two rows <md.
//   • SELECTION PANEL (Round-4 item 11, #rc-picker, RunPicker): a fixed panel
//     reusing the drawer geometry, with the three facet sections (Commands /
//     Sites / Servers) and search + per-section All/None. R4-b-2:
//     sites and servers are CO-ENABLED — the picker enforces the containment
//     invariant visually (Servers lists only servers of the selected sites
//     ∪ the chosen specs' sites; an uncovered combo surfaces the frozen
//     sites_not_covering hint and the plan error in the footer), and Start
//     stays disabled while the plan fails. Mutually exclusive with the
//     details drawer (panel exclusivity) — a single `panel` state (null |
//     'selection' | 'details') guarantees only one panel is open.
//   • DETAILS DRAWER (#rc-drawer, `.bottombar-drawer`, above the strip,
//     ≤45vh with internal scrolling; near-full-height on small screens): the
//     full results area — Summarized/Raw tabs, the item-4 SELECTOR FILTERS
//     (#rc-results-cmd, #rc-filter-site, #rc-filter-server + id search),
//     GenericResultsTable — plus the Summarize switch and the Activity Log,
//     keeping today's col-8/col-4 grouping.
//
// EXECUTION SELECTION vs DISPLAY FILTERS: the `selection` state
// ({ commands, sites, servers } — the frontend mirror of lib/selection.js;
// togglePicker is a pure per-facet toggle; sites⊆servers containment is
// enforced at plan time (R4-b-2: selection.sites_not_covering)) drives WHAT IS
// EXECUTED: Start builds the URL via api.runSelectionUrl(selection) →
// GET /run, which streams NDJSON exactly like the legacy /sites endpoints
// (400 bodies { success:false, reason, message, details? } surface through
// streamNdjson's onError as "reason — message"). The filters state
// (item-4 selector filters) is DISPLAY-ONLY — it narrows the results table
// and never affects what the backend executes.
//
// Cross-island:
//   • IN  — 'dashboard:quick-run' (RecentRuns "Run All Servers"): clears
//     EVERY facet (empty selection = run everything, matching the label —
//     Round-4 decision 5), starts the run, opens the details panel; the
//     in-progress guard is preserved.
//   • OUT — 'dashboard:live-run': publishes the console's current-run state
//     { hasRun, running, aborted, runError, rows, commandCharts,
//     commandName, commandNames, startedAt, finishedAt } so the
//     (separate-island) dashboard RunDetail can follow the current run —
//     same DOM-event pattern as 'dashboard:quick-run' / 'dashboard:refresh'.
//     commandName keeps its meaning (the single command, else 'all' —
//     manifest compat); commandNames (additive, R4-b) carries the planned
//     command list for the RunDetail owner to consume later.
//
// Summarize-mode rows are snapshot leaves keyed by host (no server name on
// the wire); when the leaf's (site, platform) group resolves to exactly one
// known server from discovery.availableServersDetailed, serverId is
// back-mapped so the table shows the server name and the server filter can
// match it (raw-mode envelopes already carry server.name).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { discover, runSelectionUrl } from '../lib/api';
import { streamNdjson } from '../lib/ndjson-stream';
import { emptySelection, planSelection, togglePicker } from '../lib/selection';
import { flattenSnapshot, envelopeRows, summarizeRows } from '../lib/metrics';
import { coerceResult, fieldsFor } from '../lib/schema';
import GenericResultsTable from './GenericResultsTable';
import RunPicker from './RunPicker';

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

  // Round-4 item 12: the execution selection (replaces scopeSel + command).
  // { commands: [], sites: [], servers: [] } — empty facet = all. R4-b-2:
  // sites and servers COEXIST (containment, not exclusion) — togglePicker is
  // a pure per-facet toggle; containment is a PLANNING rule (planSelection
  // fails selection.sites_not_covering when a chosen server is not on any
  // selected site) that the picker surfaces, not a state invariant.
  const [selection, setSelection] = useState(emptySelection());
  // One panel at a time above the strip: null | 'selection' | 'details'
  // (panel exclusivity only — the picker and the details drawer never open
  // together; the sites/servers FACETS are independent, R4-b-2).
  const [panel, setPanel] = useState(null);
  const [pickerTrigger, setPickerTrigger] = useState(null); // strip trigger id that opened the picker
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
  // C4 — selector-only filter state, exactly { command, site, server, search }.
  // DISPLAY-ONLY: these narrow the results table (item-4 selector filters) —
  // they are distinct from the execution `selection` above (which drives the
  // /run request) and never change what the backend executes.
  const [filters, setFilters] = useState({ command: '', site: '', server: '', search: '' });
  const abortRef = useRef(null);
  const logRef = useRef(null);
  // Manifest-equivalent skip data for the current run: the plan's skipped
  // pairs (identical to what the backend records as manifest.skippedPairs)
  // plus the _skipped envelopes observed on the wire in raw mode.
  const skippedRef = useRef({ wire: 0, reasons: new Set(), plan: [] });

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

  // Raw mode: display rows derive from the accumulated envelopes. Each
  // envelope is EXPANDED per-envelope (lib/metrics.envelopeRows — array
  // json_response / _items become one row per element), so multi-row
  // envelopes keep their rows aligned with the envelope's server (the old
  // index-parallel build misaligned row i with envelope i once any envelope
  // expanded to more than one row).
  useEffect(() => {
    if (streamMode === 'raw' && envelopes.length) {
      setRows(envelopes.flatMap(e => envelopeRows(e).map(r => ({
        ...r,
        serverId: e?.server?.name,
        updatedAt: Date.now()
      }))));
    }
  }, [envelopes, streamMode]);

  // Plan context for the frontend mirror (R4-b): the same fleet knowledge
  // shape the backend planSelection takes, derived from discovery — allowed
  // sets mirror how the console has always derived them
  // (discovery.serverCommands by server name, the detailed entry's own
  // allowedCommands as fallback).
  const planCtx = useMemo(() => {
    if (!discovery) return null;
    const serverCmds = discovery.serverCommands || {};
    return {
      knownSites: (discovery.siteIdentifiers || []).map(s => ({ id: s.id, name: s.name })),
      knownCommands: discovery.availableCommands || [],
      servers: (discovery.availableServersDetailed || []).map(s => ({
        name: s.name,
        siteId: s.siteId,
        siteName: s.site,
        platform: s.platform,
        allowedCommands: s.allowedCommands || []
      })),
      isAllowed: (server, cmd) =>
        (serverCmds[server.name] || (server.allowedCommands || [])).includes(cmd)
    };
  }, [discovery]);

  // Client-side plan preview (frontend mirror of lib/selection.js): expected
  // = planned (server, command) pairs, skipped = not-allowed pairs. Gates
  // Start, feeds the picker footer, the blocked-pair warning and the strip
  // label — and matches the backend plan field-for-field (frozen R4-b).
  const preview = useMemo(
    () => (planCtx ? planSelection(selection, planCtx) : null),
    [planCtx, selection]
  );

  // Distinct selected servers on which at least one selected command is not
  // allowed (the strip warning; the pair-level count lives in the picker
  // footer).
  const blockedServers = preview?.ok
    ? new Set(preview.skipped.map(s => `${s.siteId}\u0000${s.server}`)).size
    : 0;

  // ── R5-2: --app-bottombar-h = the MEASURED .bottombar total height ──────
  // The strip renders at its natural height (Base.astro no longer enforces
  // a height, and the old inline height:'auto' override is gone with it), so
  // the bar's real extent is whatever the content needs — 2px border-top +
  // strip padding + one row per wrapped line + the blocked-pair warning row
  // when shown. Every consumer (drawer/picker bottom anchor, <768px
  // max-height calcs, .main-col padding) reads the var, so the var must
  // track the measured bar or they overlap it (Round-5 root cause — see the
  // Base.astro shell comment for the measured breakdown).
  // Measurement anchor: the .bottombar ELEMENT's offsetHeight (the border
  // box — includes the 2px border-top, i.e. the WHOLE bar, not just the
  // strip box). Written on mount; a ResizeObserver on the bar tracks
  // content-driven growth/shrink (warning row toggling, viewport wrap);
  // without ResizeObserver the window-resize listener plus a re-measure on
  // blockedServers (warning row) state change cover the same transitions.
  // The static :root literals (Base.astro) remain the pre-JS fallback.
  const measureBar = useCallback(() => {
    const bar = document.querySelector('.bottombar');
    if (!bar) return;
    const h = bar.offsetHeight;
    if (h > 0) document.documentElement.style.setProperty('--app-bottombar-h', `${h}px`);
  }, []);
  useEffect(() => {
    const bar = document.querySelector('.bottombar');
    if (!bar) return;
    measureBar();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measureBar);
      ro.observe(bar);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measureBar);
    return () => window.removeEventListener('resize', measureBar);
  }, [measureBar]);
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') measureBar();
  }, [blockedServers, measureBar]);

  const openPicker = useCallback((triggerId) => {
    setPickerTrigger(triggerId);
    setPanel('selection'); // mutually exclusive with the details drawer
  }, []);
  const closePicker = useCallback(() => setPanel(p => (p === 'selection' ? null : p)), []);
  const onToggle = useCallback((facet, value) => {
    setSelection(s => togglePicker(s, facet, value));
  }, []);
  const onSetFacet = useCallback((facet, values) => {
    setSelection(s => {
      const n = {
        commands: Array.isArray(s.commands) ? s.commands.slice() : [],
        sites: Array.isArray(s.sites) ? s.sites.slice() : [],
        servers: Array.isArray(s.servers) ? s.servers.slice() : []
      };
      // R4-b-2: per-facet set only — NO cross-clear (the old sites/servers
      // mutual exclusion is gone; containment is enforced by planSelection
      // + the picker's filtering/hint, never by state clearing).
      n[facet] = (values || []).slice();
      return n;
    });
  }, []);
  const onClearAll = useCallback(() => setSelection(emptySelection()), []);

  const startRun = useCallback((selectionOverride) => {
    if (running) return;
    const sel = selectionOverride || selection;
    const { url, label } = runSelectionUrl(sel, { summarize });
    const mode = summarize ? 'summarize' : 'raw';
    // Preflight with the frontend mirror of the frozen R4-b rules: a plan
    // rejected here is rejected by GET /run with the same code/message
    // (400 { success:false, reason, message }) — fail fast before any request.
    const plan = planCtx ? planSelection(sel, planCtx) : null;
    if (plan && !plan.ok) {
      pushLog('err', `selection rejected — ${plan.code}: ${plan.message}`);
      setRunError(`${plan.code} — ${plan.message}`);
      return;
    }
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
    skippedRef.current = { wire: 0, reasons: new Set(), plan: plan?.ok ? plan.skipped : [] };
    setPanel('details'); // a started run opens the details panel (closes the picker — the two panels are mutually exclusive)
    setRunning(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    pushLog('info', `run started — ${label} — ${url}`);
    streamNdjson(url, {
      signal: ctrl.signal,
      onMessage: (msg) => {
        setReceived(c => c + 1);
        if (msg?._skipped) {
          // Skip envelope (R4-b): pair planned but the command is not
          // allowed on the server — no SSH attempt, the run still streams
          // 200. Raw mode: count it for the post-run manifest-equivalent
          // warning and show it in the raw table.
          skippedRef.current.wire += 1;
          skippedRef.current.reasons.add(msg._skip_reason || 'not_allowed');
          pushLog('warn', `skipped — ${msg.commandName} @ ${msg.server?.name || '?'} (${msg._skip_reason || 'not_allowed'}: ${msg._ssh_error || 'not authorized'})`);
          if (mode === 'raw') setEnvelopes(prev => [...prev, msg]);
          return;
        }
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
        // R4-c: session missing/expired (auth engaged) — bounce to the login
        // page preserving where we were, instead of rendering an error panel.
        if (res.status === 401) {
          const next = encodeURIComponent(window.location.pathname + window.location.search + window.location.hash);
          window.location.replace('/login?next=' + next);
          return;
        }
        // Pre-stream failure: /run answers a rejected selection with a single
        // 400 JSON object { success:false, reason, message, details? }
        // (frozen R4-b shape) — surface "reason — message".
        const detail = body
          ? (body.reason ? `${body.reason} — ${body.message || 'selection rejected'}` : (body.message || `HTTP ${res.status}`))
          : `HTTP ${res.status}`;
        pushLog('err', `request rejected — ${detail}`);
        setRunError(detail);
      }
    })
      .then(res => {
        setFinishedAt(Date.now());
        // Post-run: manifest-equivalent warning from the skip data — in raw
        // mode the _skipped envelopes arriving on the wire (count + reasons);
        // summarize mode aggregates them away, so fall back to the plan's
        // skipped list (the same numbers the backend records in the manifest).
        const sk = skippedRef.current;
        const skippedCount = mode === 'raw' ? (sk.wire || sk.plan.length) : sk.plan.length;
        if (skippedCount > 0) {
          const reasons = sk.reasons.size ? [...sk.reasons] : 'not_allowed';
          pushLog('warn', `manifest-equivalent — ${skippedCount} pair(s) skipped (${reasons.join(', ')}): command not authorized on the target server, no SSH attempt made`);
        }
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
  }, [running, selection, summarize, planCtx, pushLog]);

  // Quick Actions card ("Run All Servers") triggers the console across
  // islands. Preserved mechanism: it pokes 'dashboard:quick-run'; here we
  // clear EVERY facet (empty selection = run everything, matching the
  // label) and start the run with the details panel open to watch it.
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
        const sel = emptySelection();
        setSelection(sel);
        setPanel('details'); // watch the (possibly in-flight) run
        startRef.current(sel);
      }
    };
    window.addEventListener('dashboard:quick-run', h);
    return () => window.removeEventListener('dashboard:quick-run', h);
  }, []);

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
  // commandName keeps its meaning (the single planned command, else 'all' —
  // manifest compat); commandNames (additive, R4-b) carries the full planned
  // command list for the RunDetail owner to consume later.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('dashboard:live-run', {
      detail: {
        hasRun: running || displayRows.length > 0,
        running,
        aborted,
        runError,
        rows: displayRows,
        commandCharts,
        commandName: preview?.commands?.length === 1 ? preview.commands[0] : 'all',
        commandNames: preview?.commands || [],
        startedAt,
        finishedAt,
      }
    }));
  }, [running, aborted, runError, displayRows, commandCharts, preview, startedAt, finishedAt]);

  // ── Item 4: selector filters (replace the chip row) ──────────────────
  // DISPLAY-ONLY: these narrow the results table for the viewer. They are
  // distinct from the execution selection (the `selection` state driving
  // /run) — changing a filter never changes what the backend executes.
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
    // eslint-disable-next-line react/hooks/exhaustive-deps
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

  // Strip status: the old badge derivation, plus the aborted distinction.
  const status = runError ? 'ERROR' : running ? 'RUNNING' : aborted ? 'ABORTED' : displayRows.length ? 'COMPLETED' : 'IDLE';
  const dotClass = { RUNNING: 'running', COMPLETED: 'completed', ABORTED: 'aborted', ERROR: 'error' }[status] || 'idle';

  // Selection trigger label: explicit count, or 'all' when the facet is empty.
  const facetLabel = (facet) => (selection[facet].length ? selection[facet].length : 'all');

  return (
    <>
      {/* Selection panel (Round-4 item 11) — fixed above the strip, reusing
          the drawer geometry; mutually exclusive with the details drawer. */}
      {panel === 'selection' && discovery && (
        <RunPicker
          discovery={discovery}
          selection={selection}
          preview={preview}
          triggerId={pickerTrigger || 'rc-cmd'}
          onToggle={onToggle}
          onSetFacet={onSetFacet}
          onClearAll={onClearAll}
          onClose={closePicker}
        />
      )}

      {/* Details drawer — above the strip, ≤45vh, internal scrolling
          (near-full-height on small screens). Full results area + Activity
          Log, keeping today's col-8/col-4 grouping. */}
      {panel === 'details' && (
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
                    {/* Item 4: selector filters — DISPLAY-ONLY (narrow the
                        results table; distinct from the execution selection).
                        Command (the pre-existing pinned-command select, id
                        preserved), site, server (dependent on site +
                        command's allowedCommands), plus the id search input.
                        No chip row. */}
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
                        <div className="table-responsive" style={{ maxHeight: RC_FRAME_MAX_H, overflowY: 'auto', contain: 'paint' }}>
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
                      <div style={{ maxHeight: RC_FRAME_MAX_H, overflowY: 'auto', contain: 'paint' }}>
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
                      style={{ minHeight: 120, maxHeight: RC_FRAME_MAX_H, overflowY: 'auto', contain: 'paint' }}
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
          z-index above content/map, below modals). R5-2: the strip height is
          always NATURAL — when a selected command is blocked on a selected
          server the warning row wraps to its own line and the bar grows, and
          the measured height is written back to --app-bottombar-h (see the
          R5-2 effect above) so the drawer/picker/main-col keep their flush
          anchoring. Wraps to two rows <md. */}
      <div className="bottombar-strip" role="toolbar" aria-label="Run console">
        <div className="rc-strip-main" style={{ flexWrap: 'wrap' }}>
          {running ? (
            <button type="button" className="btn btn-outline-danger btn-sm" onClick={() => abortRef.current?.abort()}>
              ■ Stop
            </button>
          ) : (
            <button type="button" className="btn btn-primary btn-sm"
              disabled={!discovery || !preview?.ok || preview.expected === 0}
              title={!discovery ? 'Waiting for discovery data…' : !preview?.ok ? `selection invalid: ${preview?.code}` : preview.expected === 0 ? 'no executable pairs' : `Start the run: ${preview.expected} server-command pair(s)`}
              onClick={() => startRun()}>
              ▶ Start ({preview ? preview.expected : '…'})
            </button>
          )}
          <button
            id="rc-cmd"
            type="button"
            className="btn btn-outline-secondary btn-sm rc-trigger"
            aria-haspopup="dialog"
            aria-expanded={panel === 'selection'}
            aria-controls="rc-picker"
            disabled={running || !discovery}
            onClick={() => openPicker('rc-cmd')}
          >
            ⌘ Cmds · {facetLabel('commands')}
          </button>
          <button
            id="rc-sites"
            type="button"
            className="btn btn-outline-secondary btn-sm rc-trigger"
            aria-haspopup="dialog"
            aria-expanded={panel === 'selection'}
            aria-controls="rc-picker"
            disabled={running || !discovery}
            onClick={() => openPicker('rc-sites')}
          >
            ⌂ Sites · {facetLabel('sites')}
          </button>
          <button
            id="rc-servers"
            type="button"
            className="btn btn-outline-secondary btn-sm rc-trigger"
            aria-haspopup="dialog"
            aria-expanded={panel === 'selection'}
            aria-controls="rc-picker"
            disabled={running || !discovery}
            onClick={() => openPicker('rc-servers')}
          >
            ⇄ Servers · {facetLabel('servers')}
          </button>
          {/* Blocked-pair warning (R4-b: skips, not errors): shown while the
              current selection has a command not allowed on a selected
              server; the pairs are skipped with a warning, the run streams
              200. */}
          {blockedServers > 0 && (
            <div className="small rc-blocked-note" style={{ flexBasis: '100%' }} aria-live="polite">
              ⚠ not allowed on {blockedServers} selected server{blockedServers === 1 ? '' : 's'} — those pairs will be skipped
            </div>
          )}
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
            aria-expanded={panel === 'details'}
            aria-controls="rc-drawer"
            onClick={() => setPanel(p => (p === 'details' ? null : 'details'))}
          >
            {panel === 'details' ? '▴ Hide' : '▾ Details'}
          </button>
        </div>
      </div>
    </>
  );
}
