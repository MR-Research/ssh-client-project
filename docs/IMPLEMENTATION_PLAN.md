# Implementation Plan — Read-Only Dashboard Frontend

> Status: **COMPLETE** — all six phases done (backend persistence, GPS +
> rendering contract, frontend scaffold, shared libs, pages & islands,
> docs/validation). Independent review passed (fix-then-ship → all findings
> fixed & re-verified). **152/152 tests green**; e2e 11/12 with one
> pre-existing baseline flake (see Phase 6).
> Design system: `docs/wireframes/STYLE.md`. Wireframes: `docs/wireframes/0[1-3]-*.svg`.

## What has been done so far (progress log)

### Backend — past-runs persistence (Phase 1) ✅
- `lib/results.js` — run recorder: `results/<runId>/run-manifest.json` +
  `results.ndjson` (raw stream envelopes), runId
  `<ISO-compact>-<rand4>` (path-traversal-safe regex), pruning beyond
  **200 runs / 7 days** (`RESULTS_MAX_RUNS` / `RESULTS_RETENTION_DAYS` /
  `RESULTS_DIR` / `RESULTS_ENABLED` env), lifecycle hooks (completed/aborted)
- `server.js` — all **7 stream branches** wrap their writer with
  `results.trackRun`; new read-only `GET /results[?limit]` and
  `GET /results/:id` (exempt from `?format=json`); prune at startup;
  `results` exported for tests
- `.gitignore` — `results/`, frontend artifacts
- `__tests/results.test.js` — 9 tests (record/list/detail, failed-run counters,
  404 + traversal rejection, format-gate exemption, lib unit checks)

### Backend — GPS + rendering contract (Phase 2) ✅
- `servers.json` optional `site.lat` / `site.lon` (example updated);
  surfaced through `GET /` site identifiers (only when present — no shape break)
- `commands.json` — `command_settings.<cmd>.chart_type` (enum
  `barplot|scatter|pie`) **and** `.fields` (one entry per returned property →
  data type, seeded from the `mock_data` fixtures)
- `lib/schema.js` — `getSchema` / `buildSchemas` / `coerceValue` /
  `coerceResult`: tolerant string→number (`"8.42 %"` → 8.42, `"1,234"` → 1234),
  boolean/string coercion, undeclared fields pass through, no mutation
- `GET /` → `commandCharts: { <cmd>: { chart_type, fields } }` (single source
  of the rendering contract for the frontend)
- `__tests/schema.test.js` — 15 tests incl. end-to-end coercion of the real
  mock fixture

### Validate-pipeline integration ✅
- `validate.js` — verified pre-existing: auto-connection (`testserver.js`),
  real-SSH result gathering (`connectAndExecute`), mock JSON generation
  (`saveMockResponse`). **Added** `inferFieldType` + `updateCommandsConfig`:
  every successful run and skipped-valid re-sync registers the command name,
  creates `chart_type` with an **empty default** (never overwrites user
  values) and fills field→type entries (inferred; `""`/missing filled;
  explicit types kept as overrides)
- `__tests/validate.test.js` — +5 tests; `docs/VALIDATION_GUIDE.md` and
  README `Adding New Scripts` rewritten to the current 7-step workflow

### Wireframe prototypes ✅ (pre-implementation deliverable)
- `docs/wireframes/STYLE.md` — shared design system: shell geometry, palette
  tokens, table/badge/chart idioms, **§6 plot-type chips**, **§7 Run Detail
  panel idiom**, page compositions
- `01-main-dashboard.svg`, `02-live-run.svg`, `03-past-runs.svg` — fully
  harmonized (shared sidebar/topbar/footer/KPI grid), restructured per review
  (Live Results + Log side-by-side; CPU/RAM-by-server panels replaced by the
  Run Detail row; per-command plot types indicated); SVG charts are layout
  placeholders — implemented equivalents will be ApexCharts (see Phase 3)

### Frontend scaffold (Phase 3) ✅
- `frontend/` Astro app scaffolded from the official `minimal` template —
  **resolved stack**: astro **7.5.0**, @astrojs/react **7.1.10**, react
  **19.3.1**, bootstrap **5.3.9**, apexcharts **8.10.0** + react-apexcharts
  **2.2.1**, leaflet **1.9.4**, express **5.3.0**, http-proxy-middleware
  **4.2.2** (Node ≥22 for the frontend; backend unchanged)
- `astro.config.mjs` — react integration, `output: 'static'`, `/api` proxy →
  `BACKEND_URL` (default `http://localhost:3000`, rewrite strips `/api`)
- `frontend/server.js` — prod server (ESM, due to template's
  `"type": "module"`): `/api` proxy via hpm v4 + static `dist/` + SPA fallback;
  `FRONTEND_PORT` default 8080
- `src/layouts/Base.astro` (bootstrap css wired), `src/pages/index.astro` +
  `runs.astro` stubs, `src/components/ScaffoldProbe.jsx` React island
  (API probe + commandCharts table + ApexCharts sanity bar)
- Root npm scripts: `frontend:install` / `frontend:dev` / `frontend:build` /
  `frontend` (build + serve); frontend scripts `dev/build/preview/start`
- Smoke-verified end-to-end: `npm run frontend:build` → prod server :8080 +
  mock backend :3000 — static pages 200, `GET /api/` discovery (with site
  `lat/lon`) through the proxy, NDJSON stream through the proxy, run recorded
  and visible via `GET /api/results` (1 succeeded / 1 failed via error fixture)
- Backend suite unaffected: 152/152 green

### Still remaining
- Nothing blocking. Optional follow-ups: investigate the pre-existing e2e
  flake (05/12 ERR_EMPTY_RESPONSE, reproduced on baseline) separately; the
  `/health` page if ever wanted.

### Shared client libs (Phase 4) ✅
- `frontend/src/lib/{schema,ndjson-stream,metrics,api}.js` — coercion mirror
  (`coerceEnvelope` per envelope `commandName`), incremental NDJSON stream
  reader (fetch + ReadableStream, trailing-line flush, 32MB buffer guard),
  metric parsing (uptime per-unit extraction; snapshot/envelope flattening;
  `summarizeRows`), API surface (`discover`, `runUrl` scope builder with
  explicit first-server-quirk labels, `listRuns`/`getRun`, client-side
  `validateCommandName` mirroring backend rules)
- `frontend/src/data/site-coords.json` fallback GPS; `.env.example` frontend
  vars; node-level sanity checks for every lib

### Pages & islands (Phase 5) ✅ (reviewed, all findings fixed)
- Independent reviewer verdict: **ship**; findings resolved in place:
  - MAJOR: `HashChangeEvent` constructor unavailable in Firefox → close-run
    now dispatches plain `Event('hashchange')` (use-hash-route.js)
  - FleetPanels error state unreachable → error-before-data render order +
    stale-data retention with "refresh failed" meta
  - dead duplicate NDJSON parser removed; RunList pagination made real
    (20/page, working Prev/Next, reset on filter change); quick-run during
    active run now logs a warning; RecentRuns double-fetch removed; ChartHost
    class churn; WorldMap inner marker non-interactive; prod fallback
    404s asset-suffixed misses instead of serving HTML; dev-proxy matcher
    strict (`/api`, `/api/`, `/api?` only — `/apixyz` → 404 verified)
- Verified after fixes: build 0 errors; `/`, `/runs/` 200; `/missing.js` 404;
  dev.Proxy serves discovery; backend suite 152/152
- `Base.astro` full shell per STYLE.md §1 (dark sidebar nav w/ active state,
  topbar breadcrumb, ops-admin user card, offcanvas <lg, STYLE.md tokens)
- `/` = wireframes 01+02 combined: `KpiHero`, `WorldMap` (Leaflet
  client:only + fallback coords), `FleetPanels` (by-site bars + OS Apex
  donut), `RunConsole` (scope/command/summarize, Start/Stop, Summarized|Raw
  tabs, KPI strip, filter chips + id search, results table, activity log,
  Run Detail chart row), `RecentRuns` + Quick Actions
- `/runs` = `RunList` (Panel A: filters, pagination, retention meta) +
  hash-routed `RunDetail` (Panel B: KPI row, `ChartHost`, frozen table, map
  thumbnail) via SSR-safe `use-hash-route`
- `ChartHost` + Apex bar/scatter/donut per `chart_type` (barplot default),
  §6 plot-type chips w/ preview, numeric-field selector; `ServerTable`
  shared; additive libs `theme.js`/`geo.js`/`use-hash-route.js`
- **Dev-proxy fix**: Astro 7 removed `server.proxy` — `astro.config.mjs`
  now mounts http-proxy-middleware via a Vite `configureServer` plugin;
  verified `/api/` discovery + stream through :4321 dev and :8080 prod
- Evidence: build 0 errors; Playwright pass at :8080 with zero console
  errors incl. live run detail; backend suite 152/152; deviations noted:
  OS-by-name heuristic (WIN/LIN tokens), Raw tab only for non-summarized
  streams, react-apexcharts v2 default export only

### Still untouched (by design)
- Phase 6 docs polish (README dashboard section, NDJSON framing
  clarification note) — final stretch

## Locked decisions

| Area | Decision |
|---|---|
| Stream format | Plain NDJSON lines (chunked-transfer is transparent to browsers) |
| Live mode | `?summarize=true` snapshots (view-replace) + raw-stream toggle |
| Persistence | Backend `lib/results.js` records every run to shared `results/<runId>/` (manifest + `results.ndjson`); `GET /results`, `GET /results/:id` |
| App location | `frontend/` subfolder, own package.json; prod served by frontend Express 5 + `/api` proxy (http-proxy-middleware) |
| CORS | None needed — same-origin via proxy in dev (Astro `server.proxy`) and prod |
| CSS | Bootstrap 5.3 for widgets/layout **+ ApexCharts** (`apexcharts` + `react-apexcharts`) for all charts — rendered inside React islands |
| Map | Leaflet 1.9 `client:only="react"` island; GPS from `servers.json` `site.lat`/`site.lon` (surfaced by `GET /`) + frontend fallback coord table |
| Run detail URLs | Hash-routed `/runs#run/<id>` (static output); `/health` skipped |
| Rendering contract | `GET /` → `commandCharts: { <cmd>: { chart_type, fields } }` — chart_type ∈ barplot/scatter/pie ('' = barplot default), fields = { name → string/number/boolean/object/array } from `commands.json` (auto-synced by `npm run validate`) |

## Rendering contract (NEW — drives chart widgets)

- Backend: `lib/schema.js` (`getSchema`, `buildSchemas`, `coerceValue`, `coerceResult`) — exported via `GET /` and for tests; tolerant numeric parse (`"8.42 %"` → `8.42`).
- Frontend mirror: `frontend/src/lib/schema.js` (same logic, JS) applied to every
  result object BEFORE it reaches a widget or table, using the schema of the
  command that produced it (from `commandCharts`; raw envelopes carry `commandName`).
- **Widgets — one per supported chart type**, rendered conditionally per the
  command's `chart_type` in `commands.json`, all built on **ApexCharts** via
  `react-apexcharts` inside React islands (typed options per type, dark-grid
  theme variables mapped from STYLE.md palette: grid #dee2e6, series #0d6efd /
  #6610f2 / #495057 / #ced4da, error markers #dc3545):
  - `BarplotWidget` — ApexCharts `type: 'bar'` (horizontal bars per server);
    coerced numeric fields (e.g. `CPU Usage (%)` → 8.42); percent-formatted x-axis.
  - `ScatterWidget` — ApexCharts `type: 'scatter'`; x = server index or a second
    numeric field, y = coerced numeric field; used when a command opts in.
  - `PieWidget` — ApexCharts `type: 'donut'` (STYLE.md §4 donut proportions);
    share-of-total fields (e.g. RAM used vs free from the `RAM Used (GB)` /
    `RAM Free (GB)` numeric pair); center label shows the fleet total.
  - Data-type awareness: numeric fields (declared `number`, whether arrived as
    number or `"12.34 %"` string) feed ApexCharts series/axes; `string` fields
    render as labels/table cells only; unspecified (`''`) types fall back to
    barplot with best-effort detection.
  - `ChartHost` island picks the widget by `commandCharts[commandName]`, showing
    the §6 plot-type chips active state = the command's configured type; charts
    re-render reactively as summarize snapshots/raw rows stream in
    (`ApexCharts` update methods rather than full remounts where practical).
  - Static markup fallbacks stay non-Apex: Bootstrap progress bars for inline
    KPI gauges and the wireframe-style micro-visualizations in tables; the
    timezone/site **map remains Leaflet** (not a chart).
- `chart_type: ""` (default, auto-generated by validate) ⇒ barplot fallback.

## Phases

### Phase 1 — Backend persistence (DONE)
`lib/results.js` (runId `<ISO-compact>-<rand4>`, manifest + NDJSON envelopes,
pruning 200 runs / 7 days via `RESULTS_*` env); writer hooks in all 7 stream
branches; `GET /results[?limit]`, `GET /results/:id` (format-gate exempt);
`.gitignore`; `__tests/results.test.js` (9 tests).

### Phase 2 — GPS + rendering contract (DONE)
Optional `site.lat`/`site.lon` in `servers.json` surfaced by `GET /`;
`commands.json` `command_settings[name].chart_type` + `.fields`; `lib/schema.js`
coercion; `GET /` → `commandCharts`; `validate.js` auto-generates command
entries, empty-default `chart_type`, and field→type schemas (preserves user
values); `__tests/schema.test.js` + validate tests. Suite: 152 tests green.

### Phase 3 — Scaffold frontend app (DONE — see progress log above)
Resolved actuals: astro ^7.5, @astrojs/react ^7.1, react ^19.3, bootstrap
^5.3.9, apexcharts ^8.10 + react-apexcharts ^2.2 (client-side only), leaflet
^1.9.4, express ^5.3, http-proxy-middleware ^4.2; `astro.config.mjs` static +
`/api` proxy; `frontend/server.js` prod server (:8080); root scripts
`frontend:install/dev/build/frontend`. NOTE: plan originally pinned astro ^5 /
react 18.3 — the registry's current compatible set above was adopted instead
(create-astro `react` template no longer exists; `minimal` + integration used).

### Phase 4 — Shared client libs (pending)
`api.js` (discovery incl. `commandCharts`, run scope→URL builder, results API);
`ndjson-stream.js` (incremental line parser + fetch-stream reader);
`metrics.js` (uptime parsing, summarize-snapshot flattener);
`schema.js` (mirror of lib/schema.js).

### Phase 5 — Pages & islands (pending)
Per wireframes 01–03 + STYLE.md:
- `/` : shell layout + KPI hero + map + by-site/by-OS (ApexCharts donut) +
  Recent Runs + Quick Actions + **Run Detail row** (last run; `ChartHost` picks
  the ApexCharts widget by chart_type)
- `/runs` : RunList island (shared past runs)
- `/runs#run/<id>` : RunDetail hash route (Panel B: chips, ApexCharts time
  series, frozen table, map thumbnail); live view embeds a Run Detail row
  under Live Results + Log (ApexCharts live series)
- Islands: `RunConsole`, `WorldMap` (client:only, Leaflet), `KpiStrip`,
  `ServerTable`, `ChartHost` + `BarplotWidget`/`ScatterWidget`/`PieWidget`
  (all ApexCharts/react-apexcharts), `RunList`, `RunDetail`.
- Read-only everywhere; filters (command/site/server/id) client-side; scope
  selector honors the `site/:id` = first-server API quirk with explicit labels.

### Phase 6 — Docs & validation (pending)
README dashboard section + NDJSON framing clarification; `.env.example`
frontend vars (`BACKEND_URL`, `PUBLIC_API_BASE`, `FRONTEND_PORT`, `RESULTS_*`);
document the ApexCharts theming (STYLE.md palette tokens) and that wireframe
SVG charts are layout placeholders whose implemented equivalents are
ApexCharts renders; full `npm test` + e2e + manual smoke vs `npm run mock`;
production smoke (`npm run frontend` → :8080).

### Docs & validation (Phase 6) ✅
- README: new **Dashboard Frontend** section (stack, quick start, env vars,
  persistence/rendering-contract pointers); `GET /results[/:id]` documented
  under API Endpoints; NPM Scripts table corrected (frontend scripts, real
  test count, `npm start` script actually added to package.json)
- NDJSON framing clarified: wire = plain LF-terminated JSON lines; the
  "hex-length" wording explained as chunked-transfer encoding (README
  convention section + How-It-Works step 8)
- Final validation: **152/152 jest**; `frontend:build` clean; prod smoke
  (:8080 serves, `/missing.js` 404, `/api` proxy + recorded runs live)
- Playwright e2e note: 11/12 pass consistently; the one rotating failure
  (05/12, `ERR_EMPTY_RESPONSE`) **reproduced identically on the unmodified
  baseline** (verified via git-stash A/B) → pre-existing environment/timing
  flake, not a regression from this work; tracker-worthy separately

## Validation workflow integration
`npm run validate` now syncs `commands.json` (names, `chart_type` empty default,
field types) from captured mocks; new commands need only a script file + test
server run — see `docs/VALIDATION_GUIDE.md`.