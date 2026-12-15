# Wireframe Design System — SSH Ops Dashboard

Single source of truth for all wireframes. Every wireframe MUST use these exact
shared elements. Canvas: `viewBox="0 0 1440 900"`, white background,
`font-family="sans-serif"`. XML-safe entities only (numeric refs like `&#8212;`,
never named ones like `&mdash;`).

## 1. Shell (identical on every page)

### Sidebar (x=0, w=220, h=900, fill #212529)
- Logo block: rect x=16 y=16 w=28 h=28 rx=6 fill #495057 stroke #6c757d
  (3 stacked light bars inside); title "SSH Ops Dashboard" at x=54 y=35,
  14px bold #ffffff. Divider line y=60 stroke #343a40.
- Section label "MAIN" 10px letter-spacing 2 fill #6c757d at x=16 y=84.
- Nav items (13px), y baselines 119 / 156 / 201 / 245 / 289 / 337:
  1. Dashboard · 2. Sites · 3. Servers · 4. Commands · 5. Runs (past results)
  · 6. Home — each with a tiny gray outline icon at x≈20–33.
- **Active item**: rect x=8 width=204 height=36 rx=6 fill #495057 plus a
  3px-wide #0d6efd bar on its left edge (x=8); icon+label #ffffff bold.
  Exactly ONE active item per page (Dashboard / Runs depending on page).
- Inactive item label fill #dee2e6, icon stroke #adb5bd.
- Sidebar footer: divider y=830 (#343a40); user card rect x=8 y=840 w=204
  h=44 rx=6 fill #2b3035; avatar circle cx=28 cy=862 r=12; "ops-admin"
  12px #dee2e6, "read-only viewer" 10px #6c757d.

### Top bar (x=220, w=1220, h=56, fill #ffffff)
- Bottom border: line y=56 stroke #dee2e6 width 2.
- Breadcrumb at x=240 y=34, 13px: `Home / <Section> / <Current>` —
  trail in #6c757d, separators `  /  ` in #adb5bd, current crumb #343a40 bold.
- Global filter group labeled "Filters" (11px #6c757d at x=758 y=30), three
  dropdowns at y=14 h=30 rx=5 fill #f8f9fa stroke #adb5bd, each with a
  6px chevron (`path d="M<x> 26 l6 6 6 -6"` stroke #6c757d):
  - Command: All   x=800 w=150
  - Site: All      x=960 w=120
  - OS: All        x=1090 w=110
- Primary button: rect x=1216 y=12 w=104 h=32 rx=5 fill #0d6efd,
  "+ New Run" 13px bold #ffffff centered.

### Page footer
- Text x=1420 y=894, 10px #adb5bd, text-anchor=end:
  `wireframe 0N · <view name> · 1440×900 · read-only`

## 2. Content area
- Region: x=240 → 1420 (1180 wide), starts y=76, ends y=880.
- **Panels**: rect fill #f8f9fa stroke #dee2e6 rx=6.
  - Panel title: 14px bold #343a40 at +16 x / +26 y from panel origin.
  - Panel meta (right): 11px #6c757d text-anchor=end, same baseline.
- **KPI card row**: cards w=223, x = 240 / 479 / 718 / 957 / 1196.
  Height 76 (content pages) or 92 (main dashboard hero).
  - Label: 11px uppercase letter-spacing 1 #6c757d at +16/+26.
  - Value: 24–26px bold #343a40 (or semantic: success #146c43, danger #842029,
    warn #997404).
  - Sub-line (optional): 11px #6c757d.

## 3. Tables
- Header strip: fill #e9ecef h=26; column captions 11px bold uppercase #495057.
- Rows: h=32–34, alternating #ffffff / #f8f9fa, bottom stroke #dee2e6.
- Cell text 11px #495057; muted values #adb5bd; monospace run ids.
- Status badges: rect h=16–20 rx=8–10, centered 10–11px bold text:
  - OK/success  fill #d1e7dd text #146c43
  - fail/error  fill #f8d7da text #842029
  - running/warn fill #fff3cd text #997404
  - pending/neutral fill #e9ecef text #495057
- Selected/highlighted row: fill #cfe2ff. Streaming row (live view only):
  fill #e7f1ff stroke #0d6efd dashed 5 3.
- Pagination (list views): right-aligned `« Prev / 1 2 3 / Next »` small
  buttons h=26 rx=6; active page fill #0d6efd; meta line left 11px #6c757d.

## 4. Widgets
- **Buttons**: primary fill #0d6efd, 13px bold #ffffff; secondary fill
  #ffffff stroke #6c757d 1.5, 13px bold #343a40.
- **Progress bars**: track fill #e9ecef (stroke #dee2e6), fill #6c757d or
  #0d6efd, h=10–14, rx halves.
- **Bar charts**: track rect fill #e9ecef w=280 h=10 right of a 46px label.
- **Donut**: stroke-width 26, segment colors #495057 / #ced4da on #e9ecef.
- **Map**: stylized continents — ellipse blobs fill #dee2e6 stroke #ced4da on
  an #eef2f5 inner rect; site pins = white circle r=7 stroke #495057 1.5 +
  center dot r=3 + 10px label; legend box white 0.95 opacity.
- **Console/log**: rect fill #212529, title #dee2e6, lines 10.5px monospace,
  normal #adb5bd, recent #dee2e6, error #ff8787, block cursor `&#9612;` #495057.
- **Filter chips** (live view): rect h=28 rx=14 fill #e9ecef stroke #ced4da,
  11px #495057, ✕ in #6c757d; "Clear all" link #0d6efd.
- **Charts axes**: grid lines #dee2e6; data series #0d6efd (solid) and
  #6610f2 (dashed 6 3); failure marker circle fill #dc3545.

## 6. Plot-type idiom (per-field rendering context — R4-a)

Since Round 4 (contract R4-a) there is **no command-level `chart_type`** —
`command_settings[name].chart_type` was removed from `commands.json`. Every
FIELD declares its own `chart_type` (`"type": ... , "chart_type": ...` object
form; values **barplot | scatter | pie | calendar**), exposed by `GET /` →
`commandCharts[<cmd>].fieldsDetailed[<field>].chart_type` (always present;
undeclared fields resolve to `barplot`). A field additionally supports
`hidden: true` (absent from the chart-field picker and pinned table columns;
still shown, muted, in ALL-mode row breakdowns) and grouped barplots via
`grouping_var` (sibling field or reserved row token site|server|platform|os)
+ `grouping_agg` (`sum` default | `mean`). Every chart panel in the wireframes
that visualizes run results MUST indicate this per-field drive:

- The active widget type derives from the SELECTED FIELD's `chart_type` in
  `fieldsDetailed` (field → `barplot`), not from any command-level value.
- **⚠ Chip group pending removal (Wave 2):** the plot-type chip group shown in
  the existing wireframes (three small chips `barplot / scatter / pie` — h=20
  rx=10, 10px text; active fill #0d6efd with #ffffff text, inactive fill
  #e9ecef stroke #ced4da with #495057 text) is a Round-3 idiom and is REMOVED
  from the chart widget in the Round-4 Wave-2 UI pass (chart type is now fixed
  per field; only the field `<select>` remains). Wireframes keep the chip glyph
  as the current-shape reference until that pass lands; new wireframes should
  omit it.
- One-line meta under or beside the chart title, 10px #6c757d:
  `chart type from field chart_type (barplot | scatter | pie | calendar) — per field`.
- The example wireframes always show a barplot active (get_server_stats);
  `get_server_stats` additionally demonstrates the R4-a grouping keys
  (`RAM Used (GB)` barplot grouped by `site`, summed) and `hidden: true`
  (`RAM Total (GB)` — absent from the picker, muted badge in row breakdowns);
  the caption notes that other fields of the same command may render the same
  run as scatter/pie/calendar independently.

## 7. Run Detail panel idiom (shared across pages)

The **Run Detail panel** (from wireframe 03 Panel B) is the canonical
read-only result viewer and is reused on every page that shows run results:
panel title `Run Detail` + mono run id + status badge + `GET /api/results/:id`
meta; compact KPI card row; time-series chart (plot-type chips §6 — chip
glyph pending Wave-2 removal) + frozen
results table; optional map thumbnail when width allows.

## 5. Wireframe 3 reference idiom (structure to reuse on all pages)
Wireframes are organized as stacked full-width panels inside the content area:
- A list/browse panel (Panel A style): panel header + inline filter row
  (3–4 dropdown inputs h=32 rx=6 fill #ffffff stroke #adb5bd + Apply/Clear
  buttons) + table + pagination footer meta.
- A detail panel (Panel B style): breadcrumb/meta line + status badge,
  KPI card row, then a split: chart panel left / frozen table + map thumbnail
  right.
Content may differ per page but every panel, card, table and button must use
the shared visual language above.

Current page compositions (post-harmonization):
- **01 Main Dashboard**: KPI hero row → map + Servers by Site + Servers by OS →
  Recent Runs (left) + Quick Actions (right) → **Run Detail row** (full-width,
  §7 idiom, showing the most recent run; §6 plot-type chip pending removal).
- **02 Live Run**: run header → KPI strip → filter chips → **Live Results
  (left) + Live Activity Log (right), side-by-side** → **Run Detail row**
  (full-width, §7). There are NO per-server "CPU by Server" / "RAM Usage by
  Server" chart panels — result plots live in the Run Detail row and are
  driven per field by the field's `chart_type` in `fieldsDetailed` (§6).