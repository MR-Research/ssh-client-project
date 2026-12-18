# MODIFICATIONS PLAN — ROUND 6

Status: **PLANNED — awaiting "go"** (12 user items)
Baselines: worktree `carnelian-cameo` @ `33d7684` (20 suites / 354 tests green).
Supersedes (pie slice set only): the R5-3 donut definition in ROUND-5 §R5-3 —
item 8 removes the `received` slice; everything else in ROUND-5 stands.
ROUND-4/5 docs remain append-only history; this doc is the contract source.

---

## Conventions (carried from Rounds 3–5)

- Parallel lanes, STRICT disjoint file ownership; agents never commit; parent
  integrates + commits at the wave gate.
- Mirrored modules (`lib/*.js` ↔ `frontend/src/lib/*.js`) keep byte-parity —
  no lane in this round touches a mirrored module (all changes are
  frontend-only except server.js comments), so no parity work is expected.
- **README.md and docs/ are PARENT-ONLY this round** (two lanes would
  otherwise clobber the same file: R6-12 deprecation note + the R5-3 pie
  quote). Lanes report the exact intended hunks; parent applies them.
- Tests never touch real fleet hosts; PROBE scripts live in /tmp and are
  cleaned up; mock topology only (`servers.test.json` / loopback / MOCK_MODE).
- `npm run frontend:build` after every lane; full `npx jest --forceExit
  --runInBand` at the gate.

---

## Item → contract map

| # | User item | Contract ID | Lane |
|---|-----------|-------------|------|
| 1 | Sidebar: hide username when collapsed + bigger compact icons | R6-1 | A |
| 2 | `.chip-link` styled like other buttons | R6-2 | A |
| 3 | `.rc-picker-body` left padding 12px → 30px | R6-3 | A |
| 4 | Remove ~16 verbose UI strings | R6-4 | A,B,C,D,F |
| 5 | Calendar list matches calendar height | R6-5 | E |
| 6 | Day-cell max height + click-to-filter-day into list | R6-6 | E |
| 7 | Results table BELOW results chart (runs + dashboard) | R6-7 | C |
| 8 | Summary pie: drop `received`; slices = succeeded/failed | R6-8 | D |
| 9 | Duration y-axis: unit-true values per selector | R6-9 | D |
| 10 | Filter-chip (✕) padding — all selection/filters | R6-10 | A (+B inline if any) |
| 11 | Public share runs: no sidebar / topbar / login | R6-11 | A |
| 12 | Remove summarize toggle + endpoint usage; deprecate endpoint | R6-12 | B |

---

## R6-1 — Sidebar collapsed state (Lane A — `frontend/src/layouts/Base.astro`)

Current facts (verified):
- Desktop toggle flips `.sb-collapsed` on `#app-shell` AND sets
  `aria-expanded` on `.sb-toggle:not(.is-mobile)` (Base.astro ~:130-145).
- `.sb-user-name` hide rule EXISTS (~:260) under `.app-shell.sb-collapsed` —
  yet the user still sees the name with `aria-expanded="false"`. Suspects:
  the mobile offcanvas path (`aria-expanded` mirrors offcanvas state, no
  `.sb-collapsed` involved), or late hydration clobbering. Lane A must make
  the guarantee structural, not selector-dependent.

Contract:
- Whenever the toggle button has `aria-expanded="false"` (desktop collapsed
  AND mobile offcanvas hidden), `.sb-user .sb-user-name` is `display:none`.
  Implement belt-and-braces: keep the CSS rule, extend it to
  `[aria-expanded="false"]` sibling/scoped selectors where possible, and
  have `setCollapsed()` + the offcanvas handlers also set
  `data-collapsed="1|0"` on `#app-shell` with a matching CSS rule.
- Compact view icon size: the collapsed sidebar's nav item icons become
  visibly larger (target: current icon box grows ≥ 25%; lane measures the
  current computed size and picks the smallest change that removes the
  "too small" complaint; no clipping, no tooltip overlap, labels still
  hidden when collapsed).
- Acceptance (headless): at 1440px — collapsed: username hidden, icon
  bounding boxes larger than expanded-state icons; expanded: username
  visible. Mobile offcanvas hidden state: username hidden.

## R6-2 — `.chip-link` button styling (Lane A — Base.astro CSS only)

- `.chip-link` (currently a bare 11px text link, Base.astro ~:300; used by
  `#logout-btn`, the sidebar sign-in link, RunPicker "All"/"None", RunConsole
  "reset filters") gets the shared button treatment: same padding / border /
  radius / hover feel as the other small buttons in the shell (derive from
  the existing `.btn`-family CSS already in Base.astro — no new design
  language, no new dependencies).
- Inline `style` overrides on the instances (e.g. logout's
  `font-size:12px;color:#6c757d`) are REMOVED where they fight the new class
  (Base.astro-owned script lines) — JSX-side instances keep their classes;
  the CSS change styles them uniformly. Contract: one visual chip-link
  style everywhere; focus-visible ring retained.

## R6-3 — Picker body padding (Lane A — Base.astro CSS only)

- `.rc-picker-body { padding: 8px 12px 12px; }` → `padding: 8px 12px 12px 30px;`
  (left 30px exactly, per user; other edges unchanged). Checkbox column then
  sits inside the viewport as requested. No other picker geometry changes.

## R6-4 — Verbose-string removals (exact list; ownership split by file)

Remove the enumerated strings (titles/functional labels stay; a meta span
that would end up EMPTY is removed entirely — no stray separators):

Lane A (Base.astro script/CSS):
- `read-only · no credentials stored` (`.sb-foot`, ~:60)

Lane B (RunConsole.jsx):
- `one snapshot per stream line` — the rc-summarize switch label/title
  disappears anyway with R6-12; ensure no other stray occurrence remains.

Lane C (RunDetail.jsx, RunList.jsx):
- RunDetail card-head meta: `Runs / <id> · most recent recorded run ·
  read-only` (~:374) — remove (keep the card title "Run Detail" and the
  KPI row); also `· read-only` fragments around it.
- Results Table meta: `<n> row(s) … frozen snapshot from results.ndjson`
  (~:430) — remove the meta span (row count stays visible nowhere? → keep
  NOTHING in that meta; the table itself speaks).
- Sites in Run widget: the chip LEGEND listing every site/OS value (~:495
  area) — remove the legend strip; keep the widget title + its real content.
- RunList: `· retention: ≤ {RETENTION_CAP} runs / 7 days (backend-pruned)`
  (~:185) — remove the retention fragment (keep the header + filters).

Lane D (ChartHost.jsx):
- Summary meta line: `summary view (all commands) — received / succeeded /
  failed donut` — remove (R6-8 makes it stale anyway).
- Chart card meta: `/run · command: <cmd> · summary view (all commands)` /
  `live console run · command: …` metas — strip the `summary view …`
  fragments and the endpoint id; keep at most `command: <cmd>` when pinned?
  → Contract: REMOVE both meta strings entirely (titles carry identity).

Lane F (dashboard widgets):
- KpiHero subs: `<n> site group(s) in servers.json`,
  `windows + linux across all sites` (~:61,66) — remove subs (keep KPI
  values + labels).
- OsPie meta: `<n> servers · from server OS field|detected from server
  naming` (~:71) — remove meta span (title stays).
- RecentRuns: Quick Actions meta `read-only dashboard — actions only start
  & view runs` (~:115) + the legend strips UNDER the three action buttons
  + the legend under the last-run info (run-id fragment like
  `-32-689Z-squq · 49/49 servers`) + the commands-available legend
  (`get_server_stats, multi_cmd_demo, …`) — remove all three legends/meta;
  the widgets keep titles + content.
- SiteList meta: `<n> servers` (~:38) — remove meta span.
- index.astro WorldMap meta: `pin = site · GPS from servers.json, fallback
  site-coords.json` (~:31) — remove meta span.

Acceptance: grep the frontend for each frozen string → zero matches;
dashboard + run detail render clean (parent Playwright pass).

## R6-5 + R6-6 — Calendar panel (Lane E — CalendarWidget.jsx + CalendarListView.jsx)

R6-5 (height parity):
- Today the list scroll region is capped at `maxHeight = bodyH` (fixed)
  while the calendar column grows with events → mismatch. Contract: the
  `.row` columns share one height (flex stretch — current default); the
  list's scroll region fills its column (`flex-grow:1`, `min-height:0`,
  NO fixed maxHeight cap; keep `overflowY:auto`), so the list box is
  exactly as tall as the calendar column. Column `h-100` root stays.

R6-6 (day-cell cap + click-to-filter):
- Day cells keep `minHeight:74` and gain `maxHeight: 112px` +
  `overflow:hidden`; when a day holds more chips than fit, the last visible
  slot becomes a non-interactive `+N more` marker (computed in render:
  fit ≈ 2 chips at current metrics; lane may tune to keep the aspect
  ratio reasonable — frozen contract is the MECHANISM, not the exact N).
- Clicking a day cell that has ≥1 event sets `dayFilter = dayKey` on
  CalendarWidget state:
  - the list shows ONLY that day's events (intersected with the navigator
    site/name filters and the list's own segment/site selects),
  - CalendarListView header gains an active-day chip `day: YYYY-MM-DD ✕`
    (click ✕ or the widget's existing Clear clears it),
  - the clicked cell gets an accent ring; keyboard-accessible (the cell
    becomes a button-like element with role/aria when it has events),
  - `Clear` (navigator) additionally clears `dayFilter`; month navigation
    does NOT clear it; re-clicking the same cell toggles it off.
- `filtered` pipeline order: navigator → dayFilter → list segments.
- No backend changes; events derivation untouched.

## R6-7 — Table below chart (Lane C — RunDetail.jsx)

- Swap the two cards in the shared body (past runs AND dashboard share the
  same component — one edit covers both): **Results Chart card first,
  Results Table card second** (previously table above chart). Card internals
  (selectors, frames, `contain:'paint'` capped table scroll) unchanged.

## R6-8 — Summary pie without `received` (Lane D — chart-summary.js + ChartHost.jsx + `__tests/summary-pie.test.js`)

- `PIE_SLICES` → `[['succeeded','Succeeded',SUCCESS_COLOR],
  ['failed','Failed',ERROR_COLOR]]`; `summaryQuartet` keeps its export name
  and now keeps ONLY the two pie keys (non-pie keys incl. `received`/
  `expected` drop as unknowns). Call sites (RunDetail summary object) keep
  passing the 4-key shape — do NOT edit RunDetail for this (lane C/D
  boundary: ChartHost reads `summary` prop; RunDetail's object is ignored
  keys-tolerant).
- Donut: 2 slices; center label/value — DECISION D1 (see below): center
  shows the plotted total with label `results`.
- Color/named-palette rules unchanged; empty semantics unchanged.
- Test pins rewritten for the 2-slice world (lane owns the file); the
  ROUND-5 `received`-center pin from R5-3 is superseded HERE.
- README quote hunk (`**summary donut** (Received / Succeeded / Failed)…`)
  → PARENT applies: "(Succeeded / Failed)".

## R6-9 — Duration y-axis unit truth (Lane D — ChartHost.jsx durbar branch)

Current bug (verified): series data is divided by the unit factor, the axis
TITLE carries the unit, but tick/tooltip formatters call
`formatDurationSeconds(v * factor)` — i.e. they re-expand to seconds and
print a HUMAN duration ("30d"), so selecting `yr` shows day-scale labels.

Contract:
- Ticks: plain unit-space numbers with the unit's compact suffix — e.g.
  `yr` → `0.37 yr`, `day` → `14 d`, `hr` → `6.5 hr`; rounding: ≤2 decimals,
  trailing zeros trimmed (helper local to ChartHost or metrics? —
  ChartHost-local pure function; NO mirrored-module churn; parity gate
  untouched).
- Axis title keeps `(<unitPlural>)`; tooltip: `value + unit suffix` only
  (no double-formatted seconds).
- `auto` unit behavior unchanged (Auto still picks largest unit ≥1).
- Sanity matrix the lane verifies headless: uptime ≈ 127d → Auto shows
  `day` ticks (`127 d`), `yr` shows `0.35 yr`, `min` shows `182880 min`.

## R6-10 — Filter-chip padding (Lane A Base.astro CSS; Lane B ONLY if inline styles exist)

- The removable filter/selection chips (picker chips with ✕, results-tab
  filter chips, Quick-run facet chips) get real padding: frozen targets —
  chip `padding: 4px 10px`, ✕ glyph gets `margin-left: 6px` (no crowding),
  `min-height: 28px`, border-radius consistent with `.chip` family; hover/
  focus rings unchanged.
- Where chip styling is inline in RunPicker/RunConsole JSX (if any), Lane B
  edits those instances to class-driven styling (files disjoint from A).
- Acceptance: headless probe — every chip's ✕ clickable area ≥ its current
  one, chip height ≥28px, no chip clipped by its container.

## R6-11 — Public-share chrome removal (Lane A — Base.astro)

- Mechanism (frozen): early inline script in Base.astro `<head>`:
  `if (/^#\/?[a-f0-9]{32}$/.test(location.hash))
   document.documentElement.setAttribute('data-public-chrome','1');`
  plus a `hashchange` listener setting/clearing the attribute (SPA hash
  navigation between a run and a share token).
- CSS under `html[data-public-chrome="1"]`: hide `.topbar`, `.sidebar`,
  the mobile offcanvas + its toggle, the sidebar user block (sign-in /
  sign-out chip-links), and reset the content margin to full width.
- Result: an anonymous recipient of `/runs#<token>` sees ONLY the shared
  run view — no nav, no login affordances, no sidebar.
- Note (decision D4): a LOGGED-IN owner opening a share link also loses the
  chrome (the attribute is hash-driven, role-blind) — accepted per the
  user's wording ("users opening those do not need … sidebar links").

## R6-12 — Summarize removal + endpoint deprecation (Lane B)

Current facts (verified): UI switch `#rc-summarize` (RunConsole ~:591)
drives `?summarize=true` on `/run` (+aliases) → server `createSummarizeWriter`
(8 call sites); `__tests/summarize.test.js` pins endpoint behavior; the
results tab also has a client-side `view: 'summarized'|'raw'` table switch.

Contract (interpretation locked — override at "go" if wrong, D2):
- RunConsole: REMOVE the `#rc-summarize` switch and its state plumbing;
  every run request goes to the NON-summarized endpoint (no `summarize`
  query param ever sent). The streamMode `'summarize'` handling branch is
  removed (raw path only).
- The results-tab **summarized/raw view toggle STAYS** — it is the
  client-side presentation switch over the raw (non-summarized) stream,
  exactly "the toggle but only for the non-summarized endpoint".
- server.js: **endpoint untouched**; the `?summarize` handling +
  `createSummarizeWriter` get `@deprecated R6-12: kept for compatibility —
  the UI no longer calls it` comments (comment-only lane authority).
- `__tests/summarize.test.js` stays GREEN unchanged (endpoint still works).
- README: PARENT adds a deprecation note to the summarize API entry.

---

## Lanes & file ownership (STRICT — disjoint)

| Lane | Files owned | Items |
|------|-------------|-------|
| **A — shell/chrome** | `frontend/src/layouts/Base.astro` | R6-1, R6-2, R6-3, R6-4(A part), R6-10(CSS), R6-11 |
| **B — console/picker** | `frontend/src/components/RunConsole.jsx`, `frontend/src/components/RunPicker.jsx`, `server.js` (COMMENT-ONLY: summarize deprecation), `__tests/api-endpoints.test.js` (ONLY if a pin breaks from R6-12; expected: none) | R6-4(B part), R6-10(inline chips), R6-12 |
| **C — run detail** | `frontend/src/components/RunDetail.jsx`, `frontend/src/components/RunList.jsx` | R6-4(C part), R6-7 |
| **D — charts** | `frontend/src/components/ChartHost.jsx`, `frontend/src/lib/chart-summary.js`, `__tests/summary-pie.test.js` | R6-4(D part), R6-8, R6-9 |
| **E — calendar** | `frontend/src/components/CalendarWidget.jsx`, `frontend/src/components/CalendarListView.jsx` | R6-5, R6-6 |
| **F — dashboard widgets** | `frontend/src/pages/index.astro`, `frontend/src/components/KpiHero.jsx`, `frontend/src/components/OsPie.jsx`, `frontend/src/components/RecentRuns.jsx`, `frontend/src/components/SiteList.jsx`, `frontend/src/components/WorldMap.jsx`, `frontend/src/components/FleetPanels.jsx` | R6-4(F part) |

Cross-lane guard rules:
- No lane edits another lane's files, README.md, docs/, commands.json, or
  any mirrored pair. String removals must not touch props/state other lanes
  own (e.g. D removes ChartHost metas; C removes RunDetail metas — if a
  meta prop crosses the boundary, the OWNING lane changes it and announces).
- Shared components consumed by others (chartableFieldsOf export, etc.) are
  frozen this round — D may ADD exports, never remove/rename.

## Wave plan

- **Wave 1 (single wave, 6 parallel lanes)** — all files disjoint; no
  dependencies between items (R6-4 splits per file, not per feature).
- **Gate (parent)**: `npx jest --forceExit --runInBand` (expect ≥354,
  summary-pie pins replaced) + `npm run frontend:build` + headless Playwright
  matrix: sidebar collapsed/expanded (username + icon sizes), chip padding,
  picker padding, table-below-chart on /runs#run/<id> AND dashboard, pie =
  2 slices + center, duration unit matrix (s/min/hr/day/yr), calendar
  height parity + day-click filtering + Clear interaction, share-token page
  chrome-free (topbar/sidebar/login absent, content full-width),
  no summarize switch + runs still stream + summarize tests green, grep-zero
  for every R6-4 string. Then independent reviewer over the diff; user
  browser verification.

## Decision points (flagged, defaults assumed unless user overrides)

- **D1 (R6-8 center)**: donut center keeps a total — label `results`,
  value = succeeded+failed plotted sum (equals `expected` for complete
  stored runs, per the user's "sum matches expected command count"). The
  KPI Expected card is untouched.
- **D2 (R6-12 reading)**: toggle removed = the SERVER-side summarize switch;
  the remaining summarized/raw table-view toggle is the client-side one over
  the raw endpoint (as written above).
- **D3 (R6-6)**: day-click filters the LIST only (grid shows the month as
  before, clicked cell ringed); `Clear` clears it; re-click toggles off.
- **D4 (R6-11)**: chrome removal is hash-driven and role-blind — a logged-in
  user opening a share link also sees the stripped view.

## Verification evidence required per lane (report format)

1. Files changed (list) + one-line rationale each.
2. Frozen-string grep results (before/after) for the lane's R6-4 slice.
3. Headless/mocked evidence for the lane's behavioral contract (idle KPI
   numbers, rect measurements, unit matrices — same standard as R5).
4. Deviations + anything the parent must reconcile (README hunks verbatim).