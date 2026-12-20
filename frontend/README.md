# SSH Ops Dashboard — Frontend

Read-only operations dashboard for the SSH batch-execution service in the
repository root. **Astro** (static output) + **React islands** + **Bootstrap
5.3** + **ApexCharts** + **Leaflet**. No CORS anywhere: the browser talks to
exactly one origin — this frontend server — which proxies `/api/*` to the
Express backend.

Requires **Node ≥ 22.23.4**. Zero dependencies beyond those listed in
`package.json` (Astro, `@astrojs/react`, React, Bootstrap, ApexCharts via
`react-apexcharts`, Leaflet, Express + `http-proxy-middleware` for the
serving layer).

```text
┌────────────┐   static + /api proxy   ┌─────────────────┐      ┌──────────────┐
│  browser   │ ───────────────────────▶ │ frontend/        │ ──▶ │ backend      │
│            │   http://localhost:8080  │ server.js (prod)│ /api │ server.js    │
└────────────┘                          │  or Vite dev    │      │ (repo root)  │
                                        └─────────────────┘      └──────────────┘
```

## How it works

### Pages

| Route        | File                 | What it is |
| :----------- | :------------------- | :--------- |
| `/`          | `src/pages/index.astro` | **Dashboard** — run console (command/site/server picker, NDJSON live stream, results + activity drawer), world map of site locations, site list, KPI hero, recent runs. |
| `/runs`      | `src/pages/runs.astro`  | **Past runs** — run list + stored run detail (KPIs, Sites-in-Run map, results chart, results table, calendar view). Deep-linkable via `#run/<runId>`. |
| `/login`     | `src/pages/login.astro` | Sign-in form (`POST /api/auth/login`). The backend gate decides whether a session is required; a fresh clone with no `users.json` / `AUTH_SECRET` runs *open-legacy* (see the root README). |

All data is fetched **client-side** from the backend API — pages are static.
React islands are mounted with `client:load` (interactive widgets) or
`client:only="react"` (the Leaflet map, which needs a real DOM at mount).

### Routing & state

- Navigation inside the app is **hash-based** (`src/lib/use-hash-route.js`):
  `#run/<runId>` opens a stored run; `#<32-hex-token>` opens a **shared**
  run (the share token travels in the URL hash, never in a query string or
  server log path). Share views render chrome-free (`html[data-public-chrome]`).
- Selection state (commands/sites/servers) lives in the run console's React
  state; the picker is a contained dialog (`#rc-picker`) with per-facet
  filtering and removable selection chips.

### The `/api` proxy (single origin, no CORS)

- **Production** — `frontend/server.js` (Express): serves `dist/` statically
  and proxies `/api/*` → `BACKEND_URL` with the `/api` prefix stripped.
  Extensionless unknown paths get the dashboard shell (hash-route landing
  pages); asset-suffixed misses correctly 404.
  Env: `FRONTEND_PORT` (default **8080**), `BACKEND_URL` (default
  `http://localhost:3000`).
- **Development** — `astro.config.mjs` installs a tiny Vite plugin that
  mounts the same proxy on the dev server (Astro 7 removed the declarative
  `server.proxy` option), so `npm run dev` behaves identically.

## Commands

From this directory:

| Command             | Action |
| :------------------ | :----- |
| `npm install`       | Install dependencies |
| `npm run dev`       | Astro dev server on `localhost:4321` with the `/api` dev proxy |
| `npm run build`     | Static build to `dist/` |
| `npm run preview`   | Preview the built site locally (with the same `/api` proxy) |
| `npm start`         | Serve the built `dist/` + `/api` proxy (`server.js`, port 8080) |

From the **repository root** (recommended — orchestrates both halves):

| Command                 | Action |
| :---------------------- | :----- |
| `npm start`             | Run the backend API (`node server.js`, port 3000) |
| `npm run mock`          | Run the backend with bundled fake data (no SSH) |
| `npm run frontend:dev`  | Frontend dev server against `BACKEND_URL` |
| `npm run frontend:build`| Build the frontend |
| `npm run frontend`      | Build + serve the frontend (`server.js`) |
| `npm run rebuild`       | Clean + rebuild the frontend (`dist/`) |

Typical full-stack dev loop, two terminals:

```sh
# terminal 1 — backend (mock data keeps SSH out of the loop)
npm run mock

# terminal 2 — frontend (dev server, proxies /api → http://localhost:3000)
npm run frontend:dev
```

Production-style:

```sh
npm run rebuild        # build frontend
npm start              # backend on :3000
npm run frontend       # frontend on :8080 → http://localhost:8080
```

## Project structure

```text
frontend/
├── server.js              # prod server: static dist/ + /api proxy + SPA fallback
├── astro.config.mjs       # static output + React integration + dev /api proxy plugin
├── public/                # favicons
├── screenshots/           # documentation screenshots (this README)
└── src/
    ├── layouts/Base.astro     # shell: sidebar, topbar, footer, public-chrome hook
    ├── pages/
    │   ├── index.astro        # dashboard
    │   ├── runs.astro         # past runs
    │   └── login.astro        # sign-in
    ├── components/            # React islands
    │   ├── RunConsole.jsx     # picker triggers, ▶ Start, live NDJSON stream, drawer
    │   ├── RunPicker.jsx      # commands/sites/servers selection dialog
    │   ├── ServerTable.jsx    # per-server result table (live + stored)
    │   ├── SiteList.jsx       # site inventory panel
    │   ├── WorldMap.jsx       # Leaflet map (client:only)
    │   ├── KpiHero.jsx        # KPI summary cards + legends
    │   ├── OsPie.jsx          # OS distribution donut
    │   ├── RecentRuns.jsx     # recent-runs strip (dashboard)
    │   ├── RunList.jsx        # past-runs list
    │   ├── RunDetail.jsx      # stored-run detail (KPIs, sites, chart, table)
    │   ├── GenericResultsTable.jsx  # schema-driven results table
    │   ├── ChartHost.jsx      # chart renderer host (donut/bar/line/durbar/calendar)
    │   ├── CalendarWidget.jsx # birthday-calendar expiry view + .ics export
    │   ├── CalendarListView.jsx # filtered event list beside the calendar
    │   └── ShareButton.jsx    # create/revoke share links, default-view picker
    └── lib/
        ├── api.js             # fetch wrapper + URL builders (/api paths, hash tokens)
        ├── ndjson-stream.js   # NDJSON live-stream reader ( parses envelopes as they arrive)
        ├── schema.js          # field/row schema — 1:1 mirror of root lib/schema.js
        ├── selection.js       # site→server budget selection — mirror of root lib/selection.js
        ├── chart-summary.js   # per-command chart config resolution
        ├── metrics.js         # KPI aggregation helpers
        ├── geo.js             # site → map coordinates
        ├── ics.js             # .ics export for calendar entries
        ├── calendar-names.js  # accent-insensitive name folding for the calendar list
        ├── theme.js           # chart palette/theme
        └── use-hash-route.js  # hash-route hook (#run/<id>, share tokens)
```

`schema.js` and `selection.js` are **mirrored** from the backend's CommonJS
modules (`lib/schema.js`, `lib/selection.js`) — the two copies are kept in
byte-parity and enforced by jest parity tests in the root `__tests/`.

## Screenshots

![Dashboard](screenshots/dashboard.png)

**Dashboard** — run console strip (⌘ Cmds / ⌂ Sites / ⇄ Servers pickers,
▶ Start), world map with discovered sites, KPI hero and recent runs.

![Run picker](screenshots/run-picker.png)

**Run picker** — the selection dialog: per-facet filters, removable chips
for the current selection, and the Run selection bar.

![Picker on mobile](screenshots/picker-drawer-mobile.png)

**Picker on mobile** — the same dialog at 375px (compact layout; the console
strip collapses behind the sidebar toggle).

![Run detail](screenshots/run-detail.png)

**Stored run detail** (`/runs` → `#run/<id>`) — KPI row, Sites-in-Run map,
Results Chart (summary donut until a command is pinned) and Results Table.

![Calendar](screenshots/calendar.png)

**Calendar view** — pin `get_pw_expiry_dates` and choose the
`PasswordExpires` field: a month grid of expiry dates with an adjacent
filterable event list; upcoming entries export an “Update password” `.ics`.

![Shared run](screenshots/share-view.png)

**Shared run** — a share link (`#<token>`) opens the full visualization with
all chrome removed: a public, read-only view of one stored run.

![Login](screenshots/login.png)

**Sign-in** — `POST /api/auth/login` against the backend gate; an
already-authenticated visitor is bounced straight back to the app (the
status probe runs on mount).

## Notes

- **Read-only by design** — the dashboard never mutates fleet state; all
  writes (share tokens, users) go through narrow, authenticated backend
  endpoints.
- **Auth** — fail-closed when configured (`users.json` + `AUTH_SECRET`);
  open-legacy with a startup warning on a fresh clone. Shares are separate
  random tokens (`results/share-tokens.json`), revocable, and travel only in
  the URL hash.
- **Test safety** — dashboard verification never touches production fleet
  hosts: mock mode (`npm run mock`) plus `servers.test.json`
  (`10.0.0.x` / `localhost`) are the only sanctioned targets; a static test
  scan in `__tests/test-safety.test.js` enforces it.
- **Streaming** — live runs arrive as NDJSON envelopes over the proxied
  `/api/run` route (`ndjson-stream.js` parses them as they land); stored
  runs are read from `/api/results*` and rendered with identical components.