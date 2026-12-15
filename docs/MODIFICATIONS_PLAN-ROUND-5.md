# MODIFICATIONS PLAN — ROUND 5

Status: **PLANNED — awaiting user "go"**
Scope: 3 items — (1) sites∩servers run selection (containment replaces R4-b mutual exclusion), (2) bottom-bar strip/panel overlap fix, (3) drop the Expected slice from the summary donut.
Inputs: Wave-5 design report (root-caused, file:line evidence); consolidated here.
Baseline: 19 jest suites / 329 tests green (branch HEAD `3a4bb78`+).

⚠️ Standing constraint: sanctioned test hosts only (10.0.0.x / 127.0.0.1 / mock mode); no real-fleet connections in tests.

---

## 0. Frozen contract deltas

### R4-b-2 — selection containment (amends R4-b; Round-4 doc §0 stays as frozen history, this supersedes its exclusion rule)

- `selection.mutually_exclusive` is **REMOVED** (not aliased) from the fail-closed code family.
- NEW code (emitted inside `planSelection`, after spec resolution so `ambiguous_server` keeps priority):
  - code: `selection.sites_not_covering`
  - message: `Server(s) not on a selected site: <list> — servers must be a subset of the selected sites' servers` (`<list>` = unresolved specs in selection order, bare `name` or qualified `siteId/name`)
  - details: `{ servers: [specs], sites: [selected ids], covered: [[siteId,name] resolved-ok pairs in resolution order] }`
- Semantics: `sites` + explicit `servers` = **run exactly these servers** (sites act as guard + `manifest.selection` audit metadata); `servers` empty + `sites` set = all servers of the sites (unchanged). Containment key is the `(siteId, name)` pair; a bare duplicate name across sites still fails `ambiguous_server` FIRST. Frozen stage priority: `too_large` → `command_conflict` → `invalid_server_spec` → `unknown_command`/`no_commands_configured` → `unknown_site` → `ambiguous_server`/`unknown_server` → `sites_not_covering`.
- `togglePicker` becomes a **pure per-facet toggle** (cross-clear lines deleted in both mirrors); coexistence invariant is enforced visually in RunPicker: the Servers section lists only servers of selected sites (plus checked-but-hidden picks, which the plan rejects with the frozen error → Start stays disabled, footer shows it).
- `selectionLabel`/`selectionQuery` wording unchanged (facets already serialize independently); banner comments updated.
- Spec-resolution loop lifted into a private shared helper in BOTH mirrors (zero behavior change for the servers-only path; parity-gated).

### R5-2 — `--app-bottombar-h` becomes the measured strip height (user-directed simplification)

- `--app-bottombar-h` is no longer a static design token: RunConsole writes the strip's **measured** height into it (`document.documentElement.style --app-bottombar-h = <strip>.offsetHeight px`) on mount and via ResizeObserver + window resize. The static `:root` literals (124px / 58px ≥768px) remain only as the pre-JS / no-JS fallback.
- **De-circularize**: the strip itself must NOT derive its height from the var (`.bottombar-strip` drops `height: calc(var(--app-bottombar-h) - 2px)` → natural `height:auto`), and the `height:'auto'` inline override dies with it. Strip height is measured; every consumer reads it.
- Consumers automatically get the fix: `.bottombar-drawer` + `.rc-picker` `bottom: var(--app-bottombar-h)`, the <768px `max-height: calc(100vh - var(--app-bottombar-h) - 70px)` calcs, and `.main-col.has-bottombar` padding — all already reference the var.
- Guard `typeof ResizeObserver !== 'undefined'` (falls back to resize-listener + a set() on warning-row state change).
- Root cause documented: panels anchored to a static height token while the strip grew dynamically (blocked-pair warning row, <768px wrap).

### R5-3 — 3-slice summary donut

- `chart-summary.js`: `PIE_SLICES` = Received (`#6610f2`), Succeeded (`#198754`), Failed (`#dc3545`) — named colors retained, no re-indexing of `#0d6efd`. `summaryQuartet` drops non-pie keys (incl. `expected`) — `RunDetail` call site unchanged (the drop happens at the pie layer; the remount key now covers plotted values only).
- ChartHost: donut center label `'servers'` → `'received'`; meta line → `summary view (all commands) — received / succeeded / failed donut`; header comment updated.
- **KPI cards keep the Expected metric** (pie-only removal, per item wording). Manifest `expected` plumbing untouched.

---

## 1. Lanes (collision-free; all three parallel-safe, contract-first)

| Lane | Item | Files (exclusive ownership) |
|---|---|---|
| **L8 selection-rules** | 1 | `lib/selection.js`, `frontend/src/lib/selection.js`, `__tests/selection.test.js`, `__tests/selection-parity.test.js` |
| **L9 selection-console** | 1 UI + 2 | `server.js` (comment-only §:989-999), `__tests/api-endpoints.test.js`, `frontend/src/components/RunPicker.jsx`, `frontend/src/components/RunConsole.jsx`, `frontend/src/layouts/Base.astro` |
| **L10 chart** | 3 | `frontend/src/lib/chart-summary.js`, `frontend/src/components/ChartHost.jsx`, `frontend/src/components/RunDetail.jsx` (comment-only), `__tests/summary-pie.test.js`, `README.md` |

Parent applying: this plan doc + R4-b-2 addendum line in `docs/MODIFICATIONS_PLAN-ROUND-4.md` (append-only note, no §0 rewrite) + integration reconciliation + commits.

## 2. Test-pin inventory (from the design report)

- `selection.test.js`: cross-clear/mixed-toggle/`mutually_exclusive` pins REWRITE; new containment success + `sites_not_covering` (frozen message/details) + qualified-spec-not-covered + ambiguous-priority cases + combined query/label fixtures.
- `selection-parity.test.js`: toggle fixtures re-commented (equality pins stay valid); NEW plan fixtures `{sites:['S2'],servers:['WIN-A']}` (not covered) and `{sites:['S1'],servers:['WIN-A','S2/WIN-B']}` (mixed); existing `{sites:['S1'],servers:['WIN-A']}` fixture auto-re-pins to ok.
- `api-endpoints.test.js`: the old `sites+servers → 400` pin FLIPS to a contained-OK assumption; new 400 pin moves to the 2-site mock topology (`sites=RUN-A&servers=RUN-B/WB` → `selection.sites_not_covering`, deterministic, fails at planning — no SSH).
- `summary-pie.test.js`: 4→3 slice order pins, colors `['#6610f2','#198754','#dc3545']`, allZero `[0,0,0]`, expected-null case collapses, NEW intent pin "summaryQuartet drops `expected`".
- Cross-lane frozen handoffs (from the design report, as amended above): code `sites_not_covering` + message/details (§R4-b-2), `togglePicker` independence, **measured `--app-bottombar-h`** (R5-2, user-directed), 3-slice donut + `'received'` center label (R5-3).

## 3. Parent resolutions of the report's open questions (vetoable)

1. **`mutually_exclusive` removal (not alias)** — CONFIRMED, yes. Clean break; Round-4 doc carries the superseding addendum.
2. **New 400 pin on the 2-site mock topology (RUN-A/RUN-B)** — CONFIRMED: the old TEST001/T1 combo becomes legitimately contained, so the pin must live where a non-contained combo exists.
3. **KPI Expected card stays** — CONFIRMED (item text: "Remove expected from the pie chart"; KPI/manifest untouched).
4. **70px topbar allowance cleanup** — SKIPPED (out of minimal scope; noted as future cosmetic).
5. **Item 2 implementation shape** — user-directed: re-use `--app-bottombar-h` itself as the measured height (no second `--bar-top-offset` var); strip height measured, never derived from the var. Supersedes the design report's §2.2 measured-top-variable proposal.

## 4. Verification gates

- Item 2: no jest pins exist (grep-clean); measured-var behavior verified via Playwright only.
- `npx jest --forceExit --runInBand` green (329 baseline ± pin rewrites + new cases).
- `npm run frontend:build` clean.
- Playwright acceptance (mock topology, sanctioned hosts): picker shows Servers filtered under a selected site; combined run executes exactly the subset (manifest `selection` records both facets); invalid combo (server picked outside sites via direct API) → frozen 400 surfaced as `reason — message`; panel flush with strip in all four states (drawer/picker × warning on/off, ≥768px and 375px); summary donut renders 3 slices, center = received, KPI Expected intact; zero console errors.
- Independent reviewer over the diff before completion.