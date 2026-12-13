# Modifications Plan — Round 3 (fleet accuracy, floating console, per-field charts)

> Scope: 7 user-requested modifications. Executed as **two waves of parallel
> sub-agents** (strict file ownership, frozen cross-agent contracts), followed
> by parent integration & Playwright/jest verification.
> Status: **COMPLETE** — all 7 items implemented (Wave 1: A backend/schema,
> C layout; Wave 2: B charts/duration, D console/filters/detail; parent
> integration incl. C3 backend flip + parity rejoin). Verified: **195/195
> jest**, frontend build clean, Playwright acceptance **21/21 ×3 consecutive**
> (zero console errors), duration coercion hardened in both mirrors
> (fractions/sign/seconds-token/unknown-unit passthrough, parity-pinned).
> Independent review: 1 HIGH (Avg Uptime KPI minutes-scale — fixed via
> `avgUptimeSec`/`formatDurationSeconds`), 1 MEDIUM (pie renderer ignored the
> selected field — now field-driven: numeric → per-server shares, categorical
> → enum-category donut, honest OK/Failed fallback), date-tick formatter
> (YY-MM-DD; degenerate identical-x mocks show no ticks — Apex behaviour),
> stale comments + example-file drift fixed. Review INFO notes (duplicate
> server-name keying, redundant pre-discovery dispatch, 50/50 being within
> the col-lg-5 per request) accepted as-is.

---

## Findings from code inspection (drive the fixes)

**Item 1 root cause (confirmed):** the "Servers by OS" pie never reads the
server OS field. Chain:
- `GET /` (server.js:535) returns `availableServers` as a flat array of
  **names only** — the `platform` field from `servers.json` is dropped.
- `FleetPanels.jsx:18` then *guesses* the OS from the hostname:
  `osOf = name => (/win/i.test(name) ? 'Windows' : /lin/i.test(name) ? 'Linux' : 'Other')`.
- Real fleet hostnames (e.g. `BRAZ039PDMSQL`) match neither pattern → everything
  lands in "Other". Fix requires **both** a backend contract change (expose
  per-server objects incl. `platform`) and a frontend read of the real field.

**Item 2 context:** Quick Actions renders inside `RecentRuns.jsx`
(`col-lg-5` right column of the recent-runs row); the OS pie currently renders
inside `FleetPanels.jsx` (right column of the map row, under "Servers by Site").
The two panels must be un-glued from FleetPanels and re-placed side by side.

---

## Item-by-item design

### 1. OS pie shows "Other" — read the real field
- **Backend:** `GET /` gains `availableServersDetailed: [{ name, site, platform,
  allowedCommands }]` built from servers.json. Flat `availableServers` stays
  (other consumers/tests rely on it) — additive change, no break.
- **Frontend:** `FleetPanels` (later the extracted `OsPie`) computes counts from
  `platform`: normalize case-insensitively — `windows|win → Windows`,
  `linux|bash → Linux`, everything else under an `os`/`platform` label incl.
  missing → `Other`. Add a unit test for the normalizer.

### 2. OS pie moves next to Quick Actions (50/50)
- Split `FleetPanels.jsx` into `SiteList.jsx` (existing "Servers by Site" card)
  and `OsPie.jsx` (extract pie card; own `discover()` + `dashboard:refresh`
  listener per the established cross-island pattern).
- In `RecentRuns.jsx` the Quick Actions column (`col-lg-5`) becomes an inner
  row: `col-6 col-lg-6` Quick Actions | `col-6 col-lg-6` **Servers by OS**
  (stacks on <lg). Map row keeps only the site list + map, unchanged.

### 3. Floating bottom-bar Run Console
- New **fixed bottom bar** (sibling of the sticky topbar; `position: fixed;
  bottom: 0; z-index` above content, `--app-bottombar-h` CSS var; body/app
  shell gets `padding-bottom` so nothing is hidden at scroll-end).
- **Collapsed strip** (default): Run/Stop + scope & command selectors (existing
  `#rc-scope`, `#rc-cmd`), compact **Total / Succeeded / Failed** counters,
  live status dot, and a collapse/expand chevron.
- **Expanded drawer** (above the strip): the existing Results table
  (GenericResultsTable, Summarized/Raw tabs, per-command + site + server
  filters) and the Activity Log, side by side (col-8/col-4 as currently
  grouped). Height ≤ ~45vh with internal scrolling; strip always visible.
- RunConsole state/logic unchanged — only layout host & compaction move.
- Responsive: strip wraps at <md into two rows; drawer full-height-ish on
  small screens.
- A `Run All Servers` quick action still opens the drawer automatically.

### 4. Selector-driven results filtering (no chip rows)
- Remove the chip row (`chipRow` command/site/server buttons) from the Results
  card head/body. Replace with three selects next to "Results by command":
  **Site** (`#rc-filter-site`), **Server** (`#rc-filter-server`, options
  dependent on the selected site + command's `allowed_commands`), plus the
  existing pinned-command select. Keep the id search input.
- Filters state simplifies to `{ command, site, server, search }` (single
  values); `serverCommand` filtering is intersected with existing
  `discovery.serverCommands` so unauthorized pairs are impossible.

### 5. Unify Run Detail — reuse the runs-view widget on the dashboard
- Generalize `RunDetail.jsx` to accept either a stored run (`runId`) or a
  **live run handle** (`{ runId, isLive, state }`) so it renders snapshots as
  results stream in (the runs-view widget is the target quality: fixed-height
  frame, pinned-command select, chart + generic table).
- Dashboard: delete RunConsole's crude inline detail row; add a compact
  "Run Detail" launcher (Recent Runs rows on the dashboard now open the drawer
  detail section / scroll target with the shared widget instead of navigating
  away). `runs.astro` behavior unchanged.
- Contract: `RunDetail { runId?, live? }` + hash routing stays `/runs#run/<id>`
  on the runs page; dashboard uses in-page state (no hash collision).

### 6. `chart_type` becomes a per-field property
- **Schema shape:** `fields.<field>` may be `"type"`, `{ type, enum }`, or
  `{ type, enum, chart_type }`; `{ chart_type }` alone is also legal. Per-field
  `chart_type ∈ barplot | scatter | pie` (validated).
- **Resolution order (frozen):** field `chart_type` → legacy command-level
  `command_settings.<cmd>.chart_type` → `"barplot"` default. Command-level
  remains valid as a fallback for one more round (back-compat), but
  `commands.json` migrates so every demo field declares its own chart type.
- `GET /` → `commandCharts.<cmd>.fields.<field>` gains `chart_type`; top-level
  `chart_type` stays for legacy. Both `lib/schema.js` and
  `frontend/src/lib/schema.js` updated in lockstep; **parity test extended** to
  cover the 3 new forms + resolution order.
- `ChartHost.jsx`: field selector shows the per-field plot type; renderer
  chosen per field (existing renderers reused; `pie` forces donut path).
  `validate.js` keeps explicit `chart_type` when syncing from mocks (same rule
  as explicit types).
- Docs: README schema section, `commands.json.example` `_comment`, STYLE.md §6.

### 7. `duration` = seconds, per-server bar plot with unit summarization
- **Semantics change:** a `duration` field value is **elapsed seconds** (number
  or string). String forms still parsed (`"2d 3h"`, `"127 Days, 3 Hours, 42
  Minutes"` → seconds; `"45"`, `"3600s"` too). Coercion contract in
  `lib/schema.js` returns **seconds** (previously minutes — migration noted in
  parity/tests; `metrics.js` uptime helpers re-derived from seconds).
- **Renderer (ChartHost):** bar plot, x-axis = server name, y-axis = elapsed
  time in seconds; value labels formatted human-readably.
- **Unit summarization:** selector on the chart card — `Auto` (largest unit
  where max ≥ 1), or forced `s / min / hr / day / yr`: axis values and ticks
  divided accordingly, axis title carries the unit (`Uptime (days)` etc.).
- `multi_cmd_demo` gains a `Uptime (s)` `duration` field + mock/ps1/bash script
  update; `get_server_stats.System Uptime` keeps its string mock (parser path).

---

## Wave structure & agent assignment (parallel-safe file ownership)

### Wave 1 (parallel)
| Agent | Items | Files owned (exclusive) | Frozen contracts consumed |
|---|---|---|---|
| **A — backend/schema** | 1a, 6a | `server.js`, `lib/schema.js`, `commands.json(.example)`, `validate.js`, `__tests/**`, README/docs sections it owns | — (defines C1, C2) |
| **C — layout & fleet panels** | 1b(frontend read), 2 | `frontend/src/components/FleetPanels.jsx` (split), **new** `SiteList.jsx`, `OsPie.jsx`, `RecentRuns.jsx`, `pages/index.astro` (top/mid sections only) | C1 (GET / detailed servers) |

### Wave 2 (parallel, after Wave 1 merges)
| Agent | Items | Files owned (exclusive) | Frozen contracts consumed |
|---|---|---|---|
| **B — schema mirror & charts** | 6b, 7 | `frontend/src/lib/schema.js`, `frontend/src/lib/metrics.js`, `frontend/src/components/ChartHost.jsx`, `GenericResultsTable.jsx` (display only) | C2 (per-field resolution), C3 (duration→seconds) |
| **D — console, filters, detail** | 3, 4, 5 | `frontend/src/components/RunConsole.jsx`, **new** `RunConsoleBottomBar` styles in `theme.css`/`Base.astro` (bottom-bar block only), `RunDetail.jsx`, `pages/index.astro` (run-console section only) | C4 (filter state shape), runs-view RunDetail as quality target |

### Dependencies & handoffs
- Wave 2 does not start until Wave 1 trees are merged (index.astro and schema
  mirrors are shared touch points).
- `Base.astro`/shell: only D adds the bottom-bar block + `--app-bottombar-h`;
  C adds nothing to the shell (row/column work only).
- No agent may edit files owned by another; contract changes are raised to the
  parent, never silently applied.

## Frozen cross-agent contracts (defined now to keep waves parallel-safe)
- **C1** `GET /` adds `availableServersDetailed[{name, site, platform, allowedCommands}]`; flat `availableServers` unchanged.
- **C2** per-field chart resolution: `field.chart_type ?? command.chart_type ?? 'barplot'`; schema helpers expose `chartTypeFor(cmd, field)` (field-aware overload; old single-arg call keeps working).
- **C3** duration coercion returns seconds; formatters `formatDurationSeconds(sec)` added (auto unit), legacy `formatUptime` untouched for old tests being migrated.
- **C4** results filters state `{ command: '', site: '', server: '', search: '' }` — selectors only, chips removed everywhere in the Results card.
- react-apexcharts v2 rule (from round 2): every `<ReactApexChart>` keeps an explicit top-level `type` prop + remount key.

## Verification (parent, after waves)
1. `npm run frontend:build` + full `npx jest --forceExit --runInBand` (parity suite extended, expect ≥165).
2. Restart mock :3000 + frontend :8080; Playwright acceptance:
   - OS pie shows correct per-platform counts with real hostnames (item 1);
   - Quick Actions | OS pie 50/50 at lg+, stacked at md (item 2);
   - bottom bar visible at any scroll position, drawer collapse/expand, quick-run auto-open, no content occlusion at scroll end (item 3);
   - site/server/command selects filter the table; dependent options (item 4);
   - dashboard detail renders the unified RunDetail widget, runs page unchanged (item 5);
   - per-field plots + duration seconds/bar/unit toggle on `multi_cmd_demo` (items 6–7).
3. Independent reviewer pass on the full diff; fix findings; update README + STYLE.md + this doc (status → COMPLETE).

## Risk notes
- C3 changes duration semantics → `System Uptime` end-to-end snapshots and two
  existing metric tests must be migrated in the same commit as the parser flip.
- Bottom bar z-index must stay under any modal/alert and above map/pie charts;
  verify against Leaflet pane stacking at 768px.
- Wave-2 index.astro edits touch adjacent regions of Wave-1 output — reconcile
  before dispatching B/D.
---

## Post-review adjustments (Round-3 follow-up, verified)

1. **Activity Log relocated under the KPI trio** in the console drawer: the
   log now lives inside the col-lg-4 directly below the trio, spanning the
   trio's full width (was a separate full-width col-12 row).
2. **Equal frame caps**: results table and activity log share
   `RC_FRAME_MAX_H = 240px` (`RunConsole.jsx`) — equal to each other and
   below the largest pre-change visible size (results 300 / log 220).
3. **Blank-space fixes**:
   - ROOT CAUSE (both complaints): react-apexcharts v2 deep-merges its
     PROPS over `options` and injects `chart.height = 'auto'` (prop default),
     clobbering `options.chart.height` — every bar/scatter chart auto-sized
     to ~586px regardless of the requested 300/280. All `<ReactApexChart>`
     usages now pass an explicit `height` prop (ChartHost ×8, OsPie ×1);
     run-detail section shrank 1577 → 1291px, killing the large blank band
     at the bottom of the dashboard.
   - `.main-col.has-bottombar` padding-bottom reduced from
     `var(--app-bottombar-h) + 16px` to exactly `var(--app-bottombar-h)` —
     the footer now ends flush above the bar (gap 0 measured) with no dead
     scrollable band.
   - Populated drawer: equal 240 caps keep both frames and the right
     column aligned; remaining 70px is functional internal scroll, not
     blank space.

Verified: build clean; Playwright probes — chart heights [170, 300] (were
[144, 586]), footer flush (gap 0), log under trio, frames equal 240 cap,
zero console errors; jest 195/195.
