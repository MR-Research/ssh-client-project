# Modifications Plan — Round 2 (multi-command readiness, type system, UI fixes)

> Scope: 9 requested modifications across the schema/type system (backend +
> frontend mirrors), the Run Console / Run Detail widgets, and chart coverage.
> **Status: COMPLETE** — all phases executed (Phase A in-parent; B–E via two
> parallel agents with disjoint file ownership + frozen GenericResultsTable
> contract; F integration in-parent). Verified: **158/158 jest**, 20/20
> Playwright acceptance checks (twice, zero console errors), build clean.
> Open questions resolved: selector-driven mode (confirmed); per-field
> categorical enums implemented (`{type, enum}` + `enums` map); `multi_cmd_demo`
> demo command kept permanently.
> Integration fixes applied post-agent: missing `fieldsFor` import (RunConsole),
> ChartHost time-only epoch anchoring + invalid-point filtering, per-(renderer,
> field, command) remount keys (react-apexcharts instance-reuse crosstalk on
> renderer changes), idle field-selector placeholder for all zero-row cases.

## Current-state facts shaping the plan (verified in code)

- Type support today: `string | number | boolean` (backend `lib/schema.js`,
  frontend mirror). `"8.42 %"` and `"127 Days, 3 Hours…"` are coerced/parsed
  ad-hoc in `lib/metrics.js` — not part of the declared type system.
- `ServerTable` hardcodes CPU % / RAM % / Uptime columns → wrong for any
  command other than `get_server_stats` (breaks the multi-command goal).
- Run Console control row is `row g-2` with two `col-12 col-md` selects + two
  un-wrapped `col-auto` items; the long Summarize switch label collides with
  the Command select at mid widths (the reported overlap).
- KPI strip has 6 cards incl. Avg CPU/RAM/Uptime (command-specific).
- Run Detail row: 360px min-height; chart insertion currently shifts layout;
  field selector has no placeholder when idle.
- `flattenSnapshot` already groups summarize rows by command; display rows
  carry `command` and are coerced per-row via `commandCharts` — a strong
  foundation for the generic table in modification 3.

---

## Phase A — Type system: percentage, duration, and general-purpose parsers
*(items 1, 5, 8)*

### A1. Backend `lib/schema.js`
Extend `coerceValue` and the supported-types set:
| Type | Accepts | Coerces to | Unconvertible |
|---|---|---|---|
| `percentage` | `"44.27 %"`, `44.27`, `"44.27"` | number (unit stripped, context = %) | original |
| `duration` | `"127 Days, 3 Hours, 42 Minutes"`, minutes number, `"2d 3h"` | minutes (number) | original |
| `datetime` | ISO strings, `"2026-06-11T14:30:05Z"`, epoch ms | normalized ISO-8601 string + helper epoch | original |
| `date` | ISO date, `"2026-06-11"` | `YYYY-MM-DD` | original |
| `time` | `"14:30:05"`, `"2:30 PM"` | `HH:mm:ss` | original |
| `categorical` | any scalar | normalized trimmed string (reserved for enum grouping/chips; see Phase D) | original |
| `binary` | `true/false`, `"0/1"`, `"yes/no"`, `"enabled/disabled"`, `"on/off"`, `"true"/"false"` | boolean | original |

Constants export: `SUPPORTED_TYPES = ['string','number','boolean','percentage','duration','datetime','date','time','categorical','binary']`.
`chart_type` enum untouched. Duration reuses the per-unit regex approach proven
in `frontend/src/lib/metrics.js` (port it backend-side rather than rewriting).

### A2. `commands.json` — `get_server_stats` field types
```json
"fields": {
  "CPU Usage (%)": "percentage",
  "RAM Total (GB)": "number",
  "RAM Used (GB)": "number",
  "RAM Free (GB)": "number",
  "RAM Usage (%)": "percentage",
  "System Uptime": "duration"
}
```
(validate pipeline preserves explicit types — no validate.js change needed.)

### A3. Frontend mirror `frontend/src/lib/schema.js`
Identical coercion table (keep 1:1 parity; add a shared-parity test approach:
node-side parity script comparing both modules on a fixture matrix).

### A4. Tests
- `__tests/schema.test.js`: extend with percentage/duration/datetime/binary/
  categorical matrix incl. unconvertible passthrough.
- New parity test: `__tests/schema-parity.test.js` runs the same fixture
  matrix through `lib/schema.js` and the frontend module (importable via
  dynamic esm import) and asserts identical outputs.

---

## Phase B — Format/display utilities
*(supports 5 + 7 + 9)*

`frontend/src/lib/metrics.js` (and backend export where useful):
- `formatPercentage(n)` → `"44.3%"`, `formatDuration(minutes)` → `"2d 3h 42m"`,
  `formatDateTime/date/time` (locale-aware, table-safe), `formatBinary(b)` →
  `"true"/"false"` badge text, `typeOfFieldType(schemaType)` helper for table
  cell rendering decisions.
- ServerTable/cell renderer switch: percentage→right-aligned 1dp + %,
  duration→`formatDuration`, datetime→localized, binary→OK/NO badge chip,
  categorical→text chip, unknown schema→raw.

---

## Phase C — Generic, schema-driven results table + multi-command controls
*(items 3, 4 core)*

### C1. New `GenericResultsTable` (replaces hardcoded columns in ServerTable)
Two modes, chosen exactly as specified:
- **Mode ALL (no command pinned / summarize view of a mixed run):**
  columns = `Command | Server | Site | OS | Status | ⓘ expand`.
  No command-specific metric columns. The expand toggle (chevron button,
  `aria-expanded`) opens a per-row sub-panel (dynamically built) listing
  **every field name → coerced/formatted value** returned by that row's
  command (from `coerceResult(fieldsFor(command, …), metrics)`), rendered as a
  two-column key/value mini-table with type badges.
- **Mode PINNED (command selector specifies a command):**
  columns = `Server | Site | OS | Status | <field…>` where `<field…>` are
  **that command's schema field names in declared order**, each rendered via
  the Phase B formatters ("like it is now", but schema-driven instead of
  hardcoded). Falls back to Mode ALL rows for any row whose command ≠ pinned
  (shouldn't occur when filtered; defensive).
- `/runs#run/<id>` RunDetail reuses the same component (stored runs benefit
  automatically).

### C2. Command filter selector (Run Console + Run Detail)
- Run Console results area: explicit **"Results by command"** select
  (All commands / each command present in current results / discovery
  commands). Selection drives table mode + CHARTS (chartCmd already derives
  this — wire it to the same state).
- Run Detail panel keeps its `#rd-command` selector (already exists); it
  becomes the single source (`detailCmd`) for both table mode and widget.
- Keep existing multi-select filter chips as-is (search/facet layer), but the
  pinned-command select takes precedence for table column mode.

---

## Phase D — Multi-command considerations (item 4 — analysis + changes)

Reference reading: item 3 shows the pattern — *anything that assumes a single
command's field names must become schema-driven or per-command-GROUPED*.
Proposed changes (each traced to why):

1. **KPI strip → counts only** (also mandated by item 7): total/succeeded/
   failed are schema-agnostic; averages aren't. (Phase E.)
2. **Charts (ChartHost)**: already per-command via `commandCharts` — extend so
   the pinned/derived command drives BOTH chart config and table columns from
   one state; field selector lists only that command's numeric-ish fields
   (percentage/number/duration), grouped with type badges; units respected
   (don't axes-mix % with GB).
3. **Plots for new types** (item 9): categorical → value-count histogram bar
   (+ optional pie); binary → true/false donut; datetime/date/time → time-axis
   line/scatter (ApexCharts `xaxis.type:'datetime'`); duration → horizontal
   bar with `formatDuration` labels; percentage → 0–100-scaled bar (existing
   upgraded). Field selector grouping ensures a duration field never lands on
   a % axis.
4. **Activity log**: already command-agnostic; prefix lines already carry
   command — no change.
5. **Past runs (`/runs`)**: manifest `query.commandName='all'` runs may now
   contain several commands — RunDetail automatically benefits via
   GenericResultsTable; add the same pinned-command selector for parity.
6. **Recent Runs**: add a Commands cell (distinct commands from
   `manifest.query.commandName` / expected counts) so mixed runs are visible
   at a glance.
7. **Validation/pre-flight**: console command select stays
   `all | known`; nothing new needed server-side.

---

## Phase E — Run Console widget fixes
*(items 2, 6, 7)*

### E1. Control-row overlap (item 6)
Root cause: `col-auto` switch with long label + `col-12 col-md` selects share
one `row` with no wrap guarantee at mid widths. Fix: control row →
`row g-2 gy-3` with selects `col-12 col-md-4`, Summarize switch
`col-12 col-md-4 text-md-end text-nowrap` (or move label under switch),
Start/Stop `col-12 col-md-2`; verify no overlap at 768/1024/1280/1440 via the
Playwright check script (bounding-box intersection assertions).

### E2. KPI cards (item 7)
Remove Avg CPU / Avg RAM / Avg Uptime cards. Keep **Total / Succeeded /
Failed** and relocate them **above the Activity Log**, same column width,
grouped in one card/stack (right column: 3 compact KPI cards → Activity Log).

### E3. Run Detail row stability (item 2)
- Fixed height row (e.g. 460px incl. header+controls) — charts/tables render
  inside fixed-size sub-frames (`position: relative` boxes, `overflow:
  hidden`), so populating never reflows the page; empty state placeholder in
  the chart frame.
- Field selector: render a disabled placeholder option **"— no fields yet —"**
  (idle) and **"select a field"** (data but unselected) instead of an empty
  control; chips likewise placeholder-disabled (already) but visually muted.

---

## Phase F — Validation & docs

- Jest: schema matrices + parity test (green ≥ existing 152 + new).
- Playwright acceptance script (extends `/tmp/ui-check` pattern): overlap
  assertions at 4 widths, Run Detail height constant before/after a live run
  (bounding-box diff = 0), Mode-ALL table shows Command + expand rows,
  Mode-PINNED shows schema field columns, new KPI trio placement, pie/plots
  render for each new type via a mock fixture (add a temporary second command
  fixture `mock_data/<plat>/multi_cmd_demo.json` + `servers.json` mock_error
  free entry — **test-only**, removed or kept per preference).
- README: rendering-contract section updated with the full type table +
  examples; IMPLEMENTATION_PLAN.md round-2 section appended when done.

---

## Delegation plan (implementation stage, parallel-safe ownership)

| Agent | Files | Phases |
|---|---|---|
| Backend | `lib/schema.js`, `commands.json`, `__tests/schema.test.js`, new parity test | A1, A2, A4 |
| Frontend-core | `frontend/src/lib/{schema,metrics}.js`, new `GenericResultsTable.jsx`, `ServerTable.jsx` (retire/absorb), `RunDetail.jsx` | A3, B, C |
| RunConsole | `frontend/src/components/{RunConsole,ChartHost,KpiHero? (no),RecentRuns}.jsx`, `pages/index.astro` (minor) | D1–D5, E1–E3, plot wiring |
| Verification | Playwright script + builds + smoke (parent runs integration) | F |

Ownership is disjoint; stages A → (C,E in parallel) → F. Parent integrates:
single build, full jest, acceptance script, reviewer pass as usual.

## Open questions (defaults chosen if unanswered)

1. Mode-ALL table default when summarize toggle is OFF (raw envelopes, single
   command typical)? **Default: same Mode ALL logic regardless of toggle —
   mode is driven by the pinned-command selector only** (item 3's "summarize
   enabled" read literally vs. functionally; selector-driven is strictly more
   general).
2. Categorical enums: declare per-field value lists in commands.json now?
   **Default: no — reserved; grouping works on observed values.**
3. Keep a demo second-command mock fixture permanently for charts of new
   types? **Default: yes, small, clearly named (`multi_cmd_demo`).**