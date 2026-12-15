# MODIFICATIONS PLAN — ROUND 4

Status: **COMPLETE** — 13/13 items implemented; verifier 28/28 acceptance PASS; reviewer fix-then-ship findings all resolved (419d42b); 19 suites / 329 tests green.
Scope: 13 items (unicode fix, calendar navigation + listview, schema contract R4-a, command-filter bug, layout unification, run-selection redesign + arbitrary combinations, login + public sharing).
Contract naming: Round-3 already froze `C4` (filter state) — Round-4 contracts are named **R4-a … R4-d** to avoid collision.

Inputs: four design reports (S1 bugs/layout, S2 schema, S3 run-selection, S4 auth/sharing), consolidated here.
Baseline: 13 jest suites / 204 tests green; frontend builds; branch `pendant/carnelian-cameo`.

⚠️ Hard constraint (all lanes): tests/ad-hoc verification NEVER touch real fleet hosts (`servers.json`, 11.x). Sanctioned topology only: `servers.test.json` (10.0.0.x), `127.0.0.1`, mock mode (`MOCK_MODE=1`), `__tests/test-safety.test.js` guards.

---

## 0. Frozen contracts

### R4-a — Schema contract (items 6, 7, 10)

Field entry accepted keys: `type`, `enum`, `chart_type`, `hidden` (bool, default false), `grouping_var` (string), `grouping_agg` (`"sum"|"mean"`, default `"sum"`). String shorthand stays legal. `{ chart_type }` alone stays legal.

1. **Command-level `chart_type` is REMOVED.** `getSchema`/`buildSchemas` stop reading `command_settings.<cmd>.chart_type` (warn-once "deprecated, ignored" if present; strip, never echo). Resolution: `field.chart_type ?? 'barplot'` (silent default for legacy files). `chartTypeFor(cc, cmd, field)` keeps its signature; the 2-arg legacy call returns `'barplot'`. `SUPPORTED_CHART_TYPES = ['barplot','scatter','pie','calendar']` remains the validator enum only.
2. **`fieldsDetailed` wire invariants** (`GET /` → `commandCharts.<cmd>.fieldsDetailed.<field>`): `chart_type` always present + valid; `hidden` present iff `true`; `grouping_var`/`grouping_agg` present iff validly declared; `type`/`enum` omitted when absent (unchanged). Top-level `commandCharts.<cmd>.chart_type` key removed.
3. **`grouping_var` target grammar**: any sibling field of the SAME command (not self) OR reserved row tokens `site | server | platform | os`. Reserved resolution: `site→row.site`, `server→row.serverId||row.host`, `platform|os→row.platform`. Sibling values coerce via the target's declared type, then `String()`. Invalid targets/agg: warn + drop (never throw, never block render). Cross-field existence checks live in `resolveFieldSpecs` (backend) / `fieldsDetailedFor` (frontend) — UI never re-validates.
4. **Grouped barplot rendering**: categories = group values (insertion order; missing → `—`), y = per-category `sum` (default) or `mean` of numeric values. Stacked is OUT of scope (would equal sum). Remount key appends `:g:<grouping_var>:<agg>`.
5. **`fieldSpec`** gains `hidden`/`grouping_var`/`grouping_agg` (`undefined` when not declared → `toEqual` keeps passing); new export `fieldHidden(fields, name)` in both modules. Hidden fields still coerce and persist exactly as today — hidden is a VIEW property.
6. **Hidden surfaces**: excluded from ChartHost field `<select>` and GenericResultsTable PINNED columns; STILL SHOWN in ALL-mode per-row `MetricBreakdown` with a muted `hidden` badge (data must stay discoverable); persistence/`fieldsDetailed` unaffected.
7. **validate.js migration**: never writes command-level chart_type; a legacy valid value is migrated into every field lacking one, key deleted, warn once; new entries are object-form `{type, chart_type}`; `hidden`/`grouping_*` preserved verbatim, never invented.
8. commands.json + commands.json.example ship fully migrated; `.example` demonstrates one `hidden:true` and one `grouping_var:"site"` barplot.

### R4-b — Run-selection API (items 11, 12)

- **`GET /run?format=json`** (primary) + **`POST /run`** alias (JSON body, `express.json({limit:'32kb'})` scoped). Params: `commands=` (CSV), `sites=` (site ids), `servers=` (`name` or `siteId/name` when ambiguous), `summarize=`, deprecated `commandName=` alias.
- Semantics: empty facet = all. **sites and servers are mutually exclusive** → `400 selection.mutually_exclusive` (UI makes the combo unrepresentable). Unknown ids/servers/commands fail closed (`400 selection.unknown_* | ambiguous_server | invalid_server_spec | too_large | no_commands_configured | command_conflict`). 400 body: `{success:false, reason, message, details?}`.
- **Command-not-allowed-on-server → skip-with-warning**, NOT 400: per-pair skip envelope (`_ssh_status:false`, additive `_skipped:true, _skip_reason:'not_allowed'`, no hierarchy-level leak), `manifest.skipped` counter + `manifest.skippedPairs[]` (cap 50 + `skippedPairsTruncated`), counted in `failed` too for KPI compat. One envelope per (server, command) pair → `expected = pairs.length`; `received===expected` invariant holds.
- `manifest.selection = {sites, servers, commands, commandsAreExplicit}` + `manifest.query.commandNames[]` additive; `query.commandName` = single command or `'all'` → existing readers unaffected. Old `/sites*` routes untouched (byte-compatible).
- **Mirrored rules module**: `lib/selection.js` (CJS) + `frontend/src/lib/selection.js` (ESM copy, MIRROR banner) exporting `emptySelection, togglePicker, selectionQuery, selectionLabel, parseList, validateSelectionSyntax, planSelection, envelopeForSkip, SELECTION_LIMITS`. Hierarchy check stays owned by `lib/scripts.js` (`validateCommandAccess` injected as `ctx.isAllowed`). Parity gated by `__tests/selection-parity.test.js` (schema-parity child-process pattern).
- `availableServersDetailed` gains additive `siteId`. `#rc-scope` retired (zero consumers); new ids `#rc-cmd`, `#rc-sites`, `#rc-servers`.
- Console UI: checkbox-picker panel reusing drawer geometry (`BottomBar`-anchored, mutually exclusive with the details drawer), strip triggers with `· all`/`· N` labels, `Start (N)` where N = `planSelection().expected`.

### R4-c — Auth + sharing (item 13)

- **`users.json`** (gitignored; `users.json.example` tracked; `USERS_FILE` env override): `{users:[{username, displayName, role, password:{algo:'scrypt',params,salt,hash}}]}`. Loader HARD-REJECTS plaintext passwords. Provisioning via `npm run add-user -- <username>` (scripts/add-user.js, hidden prompt; zero new deps).
- Env (`.env.example`): `AUTH_SECRET` (required in protected mode, fail-fast), `AUTH_SESSION_TTL_HOURS` (12), `AUTH_COOKIE_SECURE` (0), `USERS_FILE`.
- Cookie **`ssh_ops_session`**: `HttpOnly; SameSite=Lax; Path=/`; stateless token `base64url(payload).base64url(HMAC-SHA256)` `{u,r,iat,exp}`, timing-safe verify + dummy-scrypt anti-enumeration. Proxy passes cookies (verified; no frontend/server.js change).
- Endpoints: `POST /auth/login` (generic 401), `POST /auth/logout` (clears unconditionally), `GET /auth/status` (always 200 when configured; `503 auth_not_configured` when users.json missing — **fail-closed**, server still boots). Sharing: `POST|DELETE|GET /results/:id/share` (auth; idempotent token issue) + **`GET /public/results/:token`** (no auth) returning `{success, manifest, results, commandCharts}` — `commandCharts` is resolved server-side at request time via `schemaLib.buildSchemas(commandsConfig, commandsPresentInRun)` so the public view can render charts/tables identically to the authenticated view. Token = 16 random bytes hex in `results/share-tokens.json` (revocable; manifest id suffix too weak to expose). Token in URL hash `/runs#/<token>` (never hits server logs).
- Everything else behind `protect` middleware (after `/public/*`, `/auth/login`, `/auth/status`; `express.json` scoped to `/auth` and `POST /run`).
- Frontend: `/login` page (STYLE.md palette), `#/<token>` public mode in the hash router (public `RunDetail`: banner "Shared run — public view" + **FULL visualization parity with the authenticated view** — results table AND chart/plot/calendar widgets, fed by the public payload's `commandCharts`), 401 → `location.replace('/login?next=…')` via `api.js` `guardedFetch` + stream `onError`; `ShareButton.jsx` (copy-to-clipboard + toast badge, inline revoke) on stored run detail header + every run-list row. `Base.astro` user chip wired to `/auth/status`.

### R4-d — Calendar panel contract (items 2, 3, 4, 5) — parent-owned

`CalendarWidget.jsx` stays the single mount point ChartHost renders for `chart_type:'calendar'` (props unchanged: `{rows, field, height, disabled}`). Internally it becomes a **CalendarPanel**:
- Shared event derivation from rows (`label`/`site` per expanded row) + new UI:
  - **Person navigator**: `Site` select + `DisplayName` select (DisplayName options filtered by chosen site; "All sites" default) + **Go**/**Clear** buttons. Go = filter to those entries AND jump the month cursor + highlight the matching `PasswordExpires` entry; Clear = reset selection & highlight.
  - **Event chips** labeled `site · DisplayName` (fallbacks when either missing — item 3).
  - **`CalendarListView.jsx`** rendered beside the calendar (`col-12 col-xl-7` calendar / `col-12 col-xl-5` list under one row): chronological list with filter segment **This week | This month | Expired | All** + per-site select; each row shows `site · DisplayName`, date-time, days-until, and — **upcoming only** — the "add to calendar" action button (item 4).
  - **Past events lose the add action everywhere** (chips not clickable/muted, no 📅+ glyph; list rows without action) — item 5. `.ics` export machinery (`lib/ics.js`) unchanged, upcoming-only.

---

## 1. Implementation lanes (strict file ownership)

| Lane | Items | Files (owned exclusively) |
|---|---|---|
| **L1 schema** | 6, 7, 10 (contract) | `lib/schema.js`, `frontend/src/lib/schema.js`, `__tests/schema.test.js`, `__tests/schema-parity.test.js`, `__tests/schema-charttype.test.js`, `commands.json`, `commands.json.example`, `docs/VALIDATION_GUIDE.md` (schema section), `docs/wireframes/STYLE.md` (chip/plot notes) |
| **L2 selection-backend** | 12 (back), 1 | `server.js` (selection routes + decode wiring + charset headers), **new** `lib/selection.js`, **new** `lib/decode.js`, `lib/results.js` (trackRun 5th param, skipped counters), **new** `scripts/ps1/get_pw_expiry_dates.ps1` prologue only, `__tests/selection.test.js`, `__tests/decode.test.js`, `__tests/api-endpoints.test.js`, `__tests/mock-mode.test.js`, `__tests/summarize.test.js`, `__tests/results.test.js`, `__tests/test-safety.test.js` (selection-parity lands in Wave-4 integration once the L4 mirror exists) |
| **L3 auth-backend** | 13 (back) | `server.js` (auth middleware + routes — AFTER L2 lands, same file, sequential), **new** `lib/auth.js`, **new** `lib/share.js`, **new** `scripts/add-user.js`, `users.json.example`, `package.json` (add-user script), `.gitignore`, `.env.example`, `__tests/auth.test.js` |
| **L4 console-ui** | 11, 12 (front) | **new** `frontend/src/components/RunPicker.jsx`, `frontend/src/components/RunConsole.jsx`, **new** `frontend/src/lib/selection.js`, `frontend/src/lib/api.js` (selection URL builder only), `frontend/src/lib/ndjson-stream.js` (init kwarg), `frontend/src/layouts/Base.astro` (picker CSS), `__tests/selection-parity.test.js` (frontend half coordination — file owned by L2; L4 commits mirror copy only, parity run lands in integration) |
| **L5 detail-ui** | 1 (front none), 8, 9, 10 (front), 6/7 consumers | `frontend/src/components/RunDetail.jsx`, `frontend/src/components/ChartHost.jsx`, `frontend/src/components/GenericResultsTable.jsx`, **new** `frontend/src/lib/chart-summary.js`, `frontend/src/lib/metrics.js` (`filterRowsByCommand`), `frontend/src/lib/theme.js` (`SUCCESS_COLOR`), **new** `__tests/result-rows.test.js`, **new** `__tests/summary-pie.test.js` |
| **L6 calendar-ui** | 2, 3, 4, 5 | `frontend/src/components/CalendarWidget.jsx`, **new** `frontend/src/components/CalendarListView.jsx`, (`frontend/src/lib/ics.js` read-only) |
| **L7 auth-frontend** | 13 (front) | **new** `frontend/src/pages/login.astro`, **new** `frontend/src/components/ShareButton.jsx`, `frontend/src/components/RunDetail.jsx` (public mode with FULL chart/table/calendar parity — AFTER L5), `frontend/src/components/RunList.jsx`, `frontend/src/components/RunConsole.jsx` (401 onError — AFTER L4), `frontend/src/lib/api.js` (guardedFetch/auth helpers — AFTER L4), `frontend/src/layouts/Base.astro` (user chip — AFTER L4), `frontend/src/lib/use-hash-route.js` |

Collision rules: `server.js` → L2 then L3 (sequential). `RunDetail.jsx` → L5 then L7. `RunConsole.jsx`/`api.js`/`Base.astro` → L4 then L7. Nothing else overlaps. L1, L2 (except server.js dependencies on R4-a shape — contract-first coding), L4, L5, L6 are mutually parallel-safe.

---

## 2. Waves & dispatch order

**Wave 1 (parallel):** L1 ∥ L2 (code to frozen R4-a/R4-b; api-pin updates use the frozen shape).
Gate: `npx jest --forceExit --runInBand` green (integration reconcile if both touched pins).

**Wave 2 (parallel):** L3 ∥ L4 ∥ L5 ∥ L6 (L3 starts after L2's server.js edits are merged in-branch).
Gate: build + jest green per lane / at wave end.

**Wave 3 (sequential tail):** L7 (consumes L4+L5 outputs).

**Wave 4 (parent integration):** merge reconcile, `npm run frontend:build`, full jest (expect 13+N suites), Playwright acceptance: login flow (add-user temp fixture → login → dashboard), run selection multi-pick mock run, `GET /run` combos incl. mutually-exclusive 400, calendar panel (selectors/Go/Clear/listview filters/past-no-add/.ics download), hidden field absent from pickers, grouped barplot, summary pie on "All", share link opens public view logged-out, unicode fixture round-trip; independent reviewer agent; fix findings.

---

## 3. Adopted decisions on report open questions (parent defaults — all vetoable)

1. **Summary pie slices**: show all four `Expected/Received/Succeeded/Failed` even when equal (literal spec). [S1-Q4]
2. **Live mode**: unify — no pinned command ⇒ summary donut (today's live mixed-command field chart plots garbage anyway); one-line revert documented in L5 brief. [S1-Q3]
3. **ps1 UTF-8**: per-script prologue ships in Wave 1 (safe); wrapper-global prologue = future round (needs 3 pinned-assertion relaxations). Optional: a hexdump capture from 10.0.0.215 would confirm cp1252-recoverable vs best-fit-`?`, but the two-layer fix covers both. [S1-Q1/Q2]
4. **Skipped pairs**: 200-stream skip-with-warning (fleet heterogeneity is data, not client error); counted in `failed` for KPI compat + reported separately via `skipped`. [S3 Q1/Q2]
5. **Quick-run ("Run All Servers")**: clears every facet (commands included) — matches its label. [S3-Q3]
6. **`POST /run`** ships in-scope (URL-length escape hatch). [S3-Q5]
7. **`grouping_var` targets**: ANY sibling field + reserved `site/server/platform/os` tokens — NOT restricted to barplot-typed targets (matches the user's own wording; site is row metadata, not a metric). Vetoable. [S2 §1.2]
8. **Hidden in ALL-mode row breakdown**: shown with muted badge (audit-discoverability); hard hiding is a one-line veto change in L5. [S2 §1.3]
9. **`grouping_agg` default**: `sum`. Author picks `mean` for percentage fields.
10. **Public shared-run view: FULL visualization parity** — table + chart/plot/calendar exactly as the authenticated detail view (user decision). Requires `commandCharts` in the public payload (R4-c) so ChartHost can resolve fields in public mode. [S4-Q1 — resolved by user veto]
11. **`Base.astro` user chip**: wired to `/auth/status` in L7 (small). [S4-Q2]
12. **Proxy cookie e2e**: covered by Playwright acceptance in Wave 4 (not jest — frontend/server.js is an ESM listener, awkward under jest). [S4-Q3]

---

## 4. Known risks carried into implementation

- **icu availability**: `TextDecoder('cp850'|'windows-1252')` may be absent on small-icu builds → `latin1` fallback chain; L2 must verify at runtime and log which decoder won. If lossy host transcoding (`?`) is confirmed by capture, only the ps1 prologue cures it.
- **react-apexcharts v2 gotchas** (type clobber, height, remount keys) apply to every new/changed chart (grouped barplot, summary donut) — L5/L6 briefs carry the rules verbatim.
- **N×M connection amplification** for arbitrary selections: `SELECTION_LIMITS` (500 servers/100 sites/50 commands, 4KB param) + `too_large` 400; connection reuse is out of scope.
- **Rules drift** selection mirror: parity test is the gate (same failure mode as the schema duration flip in Round 3).
- **Auth rollout breaks the dev flow by design** (fail-closed): README migration blurb + `npm run add-user` one-command recovery; no `AUTH_DISABLED` escape hatch in v1.
- **Existing pinned tests intentionally break** and are updated lane-by-lane (enumerate in each brief from the S2/S4 tables) — every update preserves the *intent* (resolution semantics, wrapper shape, safety guards).

## 5. Verification contract

- `npx jest --forceExit --runInBand` — all suites green (baseline 204 + new decode/selection/parity/result-rows/summary-pie/auth).
- `npm run frontend:build` clean.
- Playwright acceptance (mock topology, sanctioned hosts only): zero console errors; each of the 13 items has at least one automated assertion.
- Independent reviewer agent over the full diff before declaring complete.
## Addendum (Round-5)

R4-b's sites⊕servers mutual exclusion is SUPERSEDED by the containment rule in docs/MODIFICATIONS_PLAN-ROUND-5.md
(`selection.sites_not_covering` replaces `selection.mutually_exclusive`; servers may be selected alongside sites as a subset).
Decision-1 of ROUND-4 §3 (all-four summary slices) is likewise superseded by ROUND-5 item 3 (3-slice Received/Succeeded/Failed donut).
