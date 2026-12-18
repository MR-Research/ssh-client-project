# SSH Server Health — PowerShell & Bash

**SSH Server Health** is a Node.js/Express SSH client that connects to Windows and Linux SSH servers, executes platform-appropriate scripts (.ps1 on Windows, .sh on Linux) to gather server health information, and returns the results as NDJSON with JSON-parsed responses.

## Project Overview

This project provides a REST API for executing scripts on remote servers via SSH. It supports both Windows (PowerShell) and Linux (Bash) servers, gathering server health metrics including:

- System resource usage (CPU, RAM, uptime)
- Platform-specific health data (e.g., Windows processes, Linux user info)

The project loads scripts from platform-specific folders (`scripts/ps1/` for Windows, `scripts/bash/` for Linux) and maps them to commands via `commands.json`. Configuration options like `require_converttojson` and `powershell_wrapper` can be set globally or overridden per-command.

## Features

- **Dual-Platform SSH Connectivity**: Connect to Windows and Linux SSH servers using password authentication
- **Platform-Aware Script Execution**: PowerShell (.ps1) for Windows servers; Bash (.sh) for Linux servers
- **Configurable PowerShell Wrapper**: Automatically wraps PS1 scripts in `powershell -EncodedCommand` for reliable Windows SSH exec (configurable globally or per-command)
- **JSON Output**: PowerShell output converted via `ConvertTo-Json`; bash scripts print JSON natively
- **Multi-Site Support**: Configure multiple server sites with individual servers in `servers.json`
- **Strict API Validation**: All non-root endpoints require `?format=json`; `commandName` is validated against reserved words, invalid characters, and known aliases
- **REST API**: Express.js-based API with endpoints for:
  - Service discovery (available sites, servers, commands)
  - Running commands on all servers
  - Running commands on specific sites or servers
- **Mock Mode**: Full pipeline execution against `mock_data/` fixtures with zero SSH connections (`npm run mock`)
- **Built-in Demo Topology**: When `servers.json` is absent, mock mode uses a 2-site/5-server demo topology
- **Per-Script Error Fixtures**: Mock error outputs stored as `<script>_err.json` files with location-inferred metadata
- **`npm validate`**: Validate scripts against a real test server and capture output as mock fixtures
- **Playwright E2E**: Browser-level integration tests with screenshot evidence (`npm run e2e`)
- **Secure Response Convention**: NDJSON `command_list` contains script **names** only — never the full remote code
- **Connection Lifecycle Management**: SSH connections are properly cleaned up via a `settle()` guard on all exit paths
- **`.env` Loading**: Environment variables loaded via explicit path on startup

## Project Structure

```
ssh-client-project/
├── .env.example           # Example environment variables
├── .gitignore             # Git ignore rules
├── LICENSE                # MIT License
├── README.md
├── TEST_REPORT.md         # Comprehensive test evidence report
├── __tests/
│   ├── api-endpoints.test.js      # Format enforcement, commandName validation, NDJSON
│   ├── dotenv-loading.test.js     # .env loading via explicit path
│   ├── mock-data-errors.test.js   # Error fixture convention, inferred metadata
│   ├── mock-mode.test.js          # Mock mode pipeline, demo topology, lifecycle
│   ├── ssh-integration.test.js    # Script structure, resolution, PS1 wrapper, real SSH
│   └── validate.test.js           # npm validate logic, mock coverage scanning
├── commands.json          # Command config (global + per-command options)
├── docs/
│   └── VALIDATION_GUIDE.md   # Maintainer guide for the validation pipeline
├── e2e/
│   └── browser-api.spec.js        # Playwright browser-level E2E (12 scenarios)
├── evidence/              # Playwright screenshots + raw body captures
├── jest.config.js         # Jest testing configuration
├── lib/
│   └── scripts.js         # Command resolution, PS1 wrapper, validation helpers
├── mock_data/
│   ├── ps1/
│   │   ├── get_server_stats.json       # Expected Windows stats output
│   │   └── get_server_stats_err.json   # PowerShell script failure
│   └── bash/
│       ├── get_server_stats.json       # Expected Linux stats output
│       ├── get_server_stats_err.json   # Bash permission denied (exit 1)
│       └── get_server_stats_err_127.json  # Bash command not found (exit 127)
├── mock-server.js         # npm run mock — sets MOCK_MODE=1, calls startServer()
├── package.json           # Node.js dependencies and scripts
├── playwright.config.js   # Playwright E2E configuration
├── scripts/
│   ├── ps1/
│   │   └── get_server_stats.ps1   # Windows PowerShell script
│   └── bash/
│       └── get_server_stats.sh    # Linux Bash script
├── server.js              # Main Express.js API server
├── servers.json           # Server configuration (gitignored, user-provided)
├── servers.json.example     # Template for servers.json (tracked in git)
├── testserver.example.js  # Template for the gitignored testserver.js
├── validate.js            # npm validate — validate scripts on test server
└── node_modules/          # npm dependencies
```

## Configuration

### Environment Variables (.env)

Copy `.env.example` and create a `.env` file. The server loads `.env` via an explicit path on startup (`require('dotenv').config({ path: path.join(__dirname, '.env') })`) so values apply correctly regardless of the working directory.

```
QUEUE_LENGTH=5
SERVER_QUEUE_LENGTH=3
```

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | Server listen port |
| `MOCK_MODE` | `0` | Set to `1`/`true` to enable mock mode |
| `MOCK_LATENCY_MS` | `100` | Simulated per-script latency in mock mode |
| `QUEUE_LENGTH` | `5` | Max simultaneous SSH connections |
| `SERVER_QUEUE_LENGTH` | `3` | Max concurrent server processing |
| `SUMMARIZE_WINDOW_MS` | `500` | Batch window for `?summarize=true` (ms) — results arriving within this window are aggregated into one NDJSON line |

### servers.json

Server configuration defining sites and their servers. **Gitignored** — copy `servers.json.example` as a starting template.

> **Mock mode:** `servers.json` is required — the server loads it at startup and will log a warning if missing.

```json
{
  "sites": [
    {
      "site": {
        "name": "Production Site",
        "id": "SITE001",
        "timezone": "America/New_York"
      },
      "servers": [
        {
          "name": "WIN-SERVER01",
          "host": "192.168.1.10",
          "port": 22,
          "user": "admin",
          "password": "password",
          "platform": "windows"
        },
        {
          "name": "LINUX-SERVER01",
          "host": "10.0.0.50",
          "port": 22,
          "user": "root",
          "password": "password",
          "platform": "linux"
        }
      ]
    }
  ]
}
```

- `platform: "windows"` — PowerShell script variant is used
- `platform: "linux"` — Bash script variant is used
- When `platform` is omitted, defaults to Windows/PowerShell

### allowed_commands (Access Control)

Each level in the servers hierarchy can specify an `allowed_commands` array to restrict which commands may execute:

| Level | Location | Priority |
|-------|----------|----------|
| Global | Top-level object (`"allowed_commands": [...]`) | Lowest |
| Site | `sites[i].site.allowed_commands` | Medium |
| Site group | `sites[i].allowed_commands` | Medium-high |
| Server | `sites[i].servers[j].allowed_commands` | Highest |

**Rules:**
- A command must appear in `allowed_commands` at **every** level from global down to the specific server to be executable
- If any level has `allowed_commands` as an empty array `[]` or the field is missing entirely, **all commands are blocked** at that level (nothing can run below it)
- The effective allowed set for a server = intersection of all 4 levels ∩ commands listed in `commands.json`
- Commands not in `commands.json` or blocked by the hierarchy produce an identical "not permitted" response (no information leakage)

**Example:**
```json
{
  "allowed_commands": ["get_server_stats", "disk_usage", "process_list"],
  "sites": [
    {
      "site": { "name": "Restricted Site", "id": "RESTRICTED", "allowed_commands": ["get_server_stats"] },
      "allowed_commands": ["get_server_stats"],
      "servers": [
        { "name": "SVR1", "host": "10.0.0.1", "platform": "linux", "user": "u", "password": "p", "allowed_commands": ["get_server_stats"] }
      ]
    }
  ]
}
```
In this example, only `get_server_stats` can run on SVR1 (even though the global level allows 3 commands, the site level restricts to 1).

### commands.json

Command configuration with **global** and **per-command** options (see
`commands.json.example` for a documented template):

```json
{
  "commands": ["get_server_stats"],
  "command_settings": {
    "get_server_stats": {
      "fields": {
        "CPU Usage (%)": { "type": "percentage", "chart_type": "barplot" }
      }
    }
  },
  "require_converttojson": true,
  "powershell_wrapper": true
}
```

**Global settings:**

| Key | Type | Description |
|-----|------|-------------|
| `commands` | array | Array of command names (each name is the script base name for file lookup) |
| `command_settings` | object | Optional per-command overrides for `powershell_wrapper`, `require_converttojson` and the per-field `fields` rendering contract (below) |
| `require_converttojson` | boolean | Append `\| ConvertTo-Json` to PS1 scripts that lack it |
| `powershell_wrapper` | boolean | Wrap PS1 scripts in `powershell -EncodedCommand` for Windows SSH exec |

**`chart_type`** (per-field — Round 4): tells the dashboard how to render that field's results. Supported values: `barplot`, `scatter`, `pie`, `calendar`. There is **no command-level `chart_type` anymore** (contract R4-a) — the chart widget renders strictly by the field's resolved `chart_type` (undeclared fields resolve to `barplot`); a legacy `command_settings.<cmd>.chart_type` is stripped with a one-time deprecation warning. A field declared as an object carries the key directly:

```json
"fields": {
  "Health": { "type": "categorical", "enum": ["healthy", "degraded", "critical"], "chart_type": "pie" },
  "Uptime (s)": { "type": "duration", "chart_type": "barplot" },
  "RAM Used (GB)": { "type": "number", "chart_type": "barplot", "grouping_var": "site", "grouping_agg": "sum" },
  "RAM Total (GB)": { "type": "number", "chart_type": "barplot", "hidden": true },
  "Disk Usage (%)": "percentage"
}
```

Two additional per-field keys:

- **`hidden: true`** — view property only (values still coerce/persist): the field is excluded from the chart's field `<select>` and from the results table's PINNED column set; in ALL-mode per-row metric breakdowns it stays visible with a muted `hidden` badge so data remains discoverable.
- **`grouping_var`** (+ **`grouping_agg`**, `"sum"` default | `"mean"`) — renders a **grouped barplot**: x categories are the target's values (a sibling field of the same command, coerced via the target's declared type, or a reserved row token: `site` → row site, `server` → server id, `platform`/`os` → platform), y is the per-category `sum`/`mean` of the field (tooltip: `<category>: <agg> (N servers)`); missing values group under `—`. Invalid targets/agg warn and are dropped.

The dashboard receives both the raw declaration and a fully-resolved
`fieldsDetailed` map via `GET /` → `commandCharts.<cmd>.fieldsDetailed.<field>`
(`{ type?, enum?, chart_type, hidden?, grouping_var?, grouping_agg? }` —
`chart_type` always present; `hidden`/`grouping_*` only when validly
declared). `npm run validate` preserves explicit per-field `chart_type`
values when syncing from captured mocks.

**Chart widget layout (Run Detail)**: the Results **chart** card renders
first and the **table** card sits below it (round 6), and the "Results by
command" selector filters **both** panels
— "All commands" (unpinned, live or stored) shows the full table plus a
**summary donut** (Succeeded / Failed — round 6 dropped the Received
slice; the plotted sum equals the received/expected count for complete
runs) — Expected stays a KPI metric but is not a donut slice — while
picking a command shows that command's table and its per-field chart.

**`calendar`** renders a month-grid calendar instead of a plot: every
parseable date/datetime in the selected field is placed on its day. Each
entry carries an "add to calendar" action that exports a one-event `.ics`
("Update password") — opening it invokes the OS-native calendar handler
(macOS Calendar.app, Windows Calendar/Outlook, etc.). Commands whose scripts
return multiple records per server (JSON **arrays**, e.g.
`get_pw_expiry_dates`) are supported end-to-end: the summarize stream keeps
them under `json_response._items` and the UI expands one row per record.

**Per-command configuration**:

Command names in the `commands` array can have per-command overrides in `command_settings`. The `script` field is no longer needed — the array entry IS the script name.

```json
{
  "commands": ["get_server_stats", "detailed_stats"],
  "command_settings": {
    "detailed_stats": {
      "powershell_wrapper": false,
      "require_converttojson": false
    }
  },
  "powershell_wrapper": true,
  "require_converttojson": true
}
```

Resolution order: **per-command value** → **global value** → **default (`false`)**

### PowerShell Wrapper

When `powershell_wrapper` is enabled (global or per-command), PS1 script content is wrapped in:

```
powershell -NonInteractive -ExecutionPolicy Bypass -EncodedCommand <base64>
```

The script is encoded as **base64(UTF-16LE)** — the encoding expected by PowerShell's `-EncodedCommand` parameter. This approach:

- Avoids all quoting/escaping issues (no embedded quotes in the command line)
- Works as a single-line command (required for `conn.exec()`)
- Bypasses execution policy restrictions
- Runs non-interactively (no prompts)

**Why it's needed:** `conn.exec()` on Windows SSH servers uses `cmd.exe` (the default shell), which cannot interpret PowerShell syntax directly. Without the wrapper, PowerShell scripts produce no output.

Set `"powershell_wrapper": false` (globally or per-command) to disable wrapping for environments where PowerShell is the default shell.

### Script Conventions

- **PowerShell (`scripts/ps1/`)**: Scripts should output an object; `ConvertTo-Json` is appended when `require_converttojson` is true and the script doesn't already include it
- **Bash (`scripts/bash/`)**: Scripts must print a **single valid JSON line** natively — no server-side modification is ever made to bash scripts

## API Endpoints

All non-root endpoints **require** `?format=json` (HTTP 400 otherwise). The root endpoint does not.

### GET `/`

Returns service discovery. No format flag required.

```json
{
  "success": true,
  "totalSites": 2,
  "siteIdentifiers": [
    { "id": "SITE001", "name": "Production Site", "timezone": "America/New_York", "servers": ["WIN-SERVER01"] },
    { "id": "SITE002", "name": "Linux Site", "timezone": "Europe/London", "servers": ["LINUX-SERVER01"] }
  ],
  "availableServers": ["WIN-SERVER01", "LINUX-SERVER01"],
  "availableCommands": ["get_server_stats"],
  "serverCommands": {
    "WIN-SERVER01": ["get_server_stats"],
    "LINUX-SERVER01": ["get_server_stats"]
  }
}
```

### GET `/sites`

Stream results for **all servers** across all sites.

**Query Parameters:**
- `format` (**required**) — Must be `json`
- `commandName` — Alias from `commands.json`; defaults to `all`. Validated strictly:
  - Invalid characters (`;`, spaces, `$(...)`, etc.) → **500** `reason: "invalid_characters"`
  - Reserved words (`if`, `foreach`, `function`, etc.) → **500** `reason: "reserved_word"`
  - Unknown aliases → **500** `reason: "unknown_command"`

### GET `/sites/site/:id`

Execute for the **first server** in a site. `:id` accepts a numeric index (`0`) or string ID (`SITE001`).

### GET `/sites/site/:id/servers`

Execute for **all servers** within a site.

### GET `/sites/site/:id/servers/:name`

Execute for a **specific server** by name within a site.

All execution endpoints stream **NDJSON** (one line per server per command) with `Transfer-Encoding: chunked`.

### GET `/results` · GET `/results/:id`

Read-only past-runs API (recorded by the dashboard's shared persistence — see
"Past Runs" under Mock Mode / Dashboard sections). Exempt from the
`?format=json` gate (pure reads, like the root endpoint).

- `GET /results[?limit=50]` → `{ success, runs: [manifest] }` — manifests:
  `{ id, startedAt, finishedAt, status, endpoint, query, expected, received, succeeded, failed }`, newest first
- `GET /results/:id` → `{ success, manifest, results: [envelopes] }` — the run's
  raw NDJSON envelopes (identical schema to the stream); `404` for unknown ids

## NDJSON Response Convention

Wire format: **one LF-terminated JSON line per result** (`JSON.stringify(result) + "\n"`). The HTTP responses use `Transfer-Encoding: chunked`; the hex-length lines an observer might see on a raw TCP socket are just the chunked-transfer encoding — **browsers and HTTP clients decode them transparently and receive plain NDJSON**. Client parsers only need to split on `\n` and `JSON.parse` each complete line (see the dashboard's `frontend/src/lib/ndjson-stream.js`).

Each chunk envelope:

```json
{
  "_ssh_status": true,
  "_ssh_error": null,
  "server": {
    "host": "10.0.0.50",
    "port": 22,
    "user": "root",
    "name": "LINUX-SERVER01",
    "platform": "linux"
  },
  "command_list": ["get_server_stats"],
  "json_response": {
    "CPU Usage (%)": "6.90 %",
    "RAM Total (GB)": 60.44,
    "RAM Used (GB)": 20.54,
    "RAM Free (GB)": 39.9,
    "RAM Usage (%)": "33.99 %",
    "System Uptime": "0 Days, 3 Hours, 53 Minutes"
  },
  "commandName": "get_server_stats"
}
```

| Field | Description |
|-------|-------------|
| `_ssh_status` | `true` when the script output parsed as valid JSON; `false` otherwise |
| `_ssh_error` | Error message (stderr content, connection error, or parse failure) — `null` on success |
| `server` | Server metadata (host, port, user, name, platform) |
| `command_list` | **Script names only** (e.g. `["get_server_stats"]`) — never the full remote code |
| `json_response` | Parsed JSON from the script's stdout — `null` when `_ssh_status` is `false` |
| `commandName` | The alias used in the request (or `"all"`) |

> **Security:** `command_list` contains only the script *name*. The actual script body is sent to the remote server internally via `conn.exec()` but is never exposed in API responses.

## Summarize Mode (`?summarize=true`)

> **Deprecated (Round 6, R6-12):** the dashboard UI no longer sends
> `summarize=true`; the parameter and `createSummarizeWriter` snapshot
> format are kept server-side for backward compatibility only.

Add `?summarize=true` to any execution endpoint to get **aggregated** results instead of one NDJSON line per server.

**Grouping convention** — the outermost group is **command** (the command that produced the output), then nested per platform, then per source host. Each source machine is keyed by host under its platform, with `site` recorded as a property of the platform group, and the parsed output placed under `json_response`:
```
command                        e.g. "get_server_stats"
└─ platform                    e.g. "windows" / "linux"
   └─ <host>                   →  { site, _ssh_status, _ssh_error, json_response: { <metric>: value } }
```

Each server only appears under the platform it actually ran on.

Example (`/sites?format=json&commandName=get_server_stats&summarize=true`):
```json
{
  "get_server_stats": {
    "windows": {
      "10.0.0.215": {
        "site": "Site-A",
        "_ssh_status": true,
        "_ssh_error": null,
        "json_response": {
          "CPU Usage (%)": "4.1 %",
          "RAM Total (GB)": 16.0
        }
      }
    },
    "linux": {
      "10.0.0.50": {
        "site": "Site-A",
        "_ssh_status": true,
        "_ssh_error": null,
        "json_response": {
          "CPU Usage (%)": "6.9 %",
          "RAM Total (GB)": 60.44
        }
      }
    }
  }
}
```

When a server's output cannot be parsed (`json_response` is `null` — e.g. an error, unauthorized, or non-JSON result), no per-metric keys exist; the host is recorded under its platform with the reason under `json_response._error`:
```json
{
  "get_server_stats": {
    "linux": {
      "10.0.0.99": { "site": "Site-B", "_ssh_status": false, "_ssh_error": "Output is not valid JSON", "json_response": { "_error": "Output is not valid JSON" } }
    }
  }
}
```

**`summarize=false`** (the default, or when the param is omitted) is unchanged: one NDJSON line per server result, emitted as each is obtained, with no batching.

| Endpoint | `summarize` support |
|----------|--------------------|
| `GET /sites` | ✅ |
| `GET /sites/site/:id` | ✅ |
| `GET /sites/site/:id/servers` | ✅ |
| `GET /sites/site/:id/servers/:name` | ✅ |
| `GET /` (root) | — (already a summary) |

## Mock Mode

Run the **full pipeline** (queue system, NDJSON streaming, response envelope, connection lifecycle) against `mock_data/` fixtures with **zero real SSH connections**:

```bash
npm run mock
```

`servers.json` is required — the server will not start without it. Create your own topology with the `allowed_commands` hierarchy fields at each level.

### Error Fixture Convention

Error mocks are **per-script files** containing only stderr as a JSON string:

```
mock_data/ps1/<script>_err.json
mock_data/bash/<script>_err_<variant>.json
```

Metadata is **inferred from file location**:

| Property | Inferred From |
|----------|---------------|
| `platform` | Folder name (`ps1` / `bash`) |
| `command` | Filename minus `_err[_<variant>].json` |
| `id` | `<platform>_<command>_err[_<variant>]` |
| `exitCode` | Numeric variant, or `1` |

### Custom `mock_error`

Add `mock_error: "<fixture-id>"` to any server in `servers.json` to select a specific error fixture.

## Dashboard Frontend

A **read-only** monitoring dashboard (Express.js server + Astro 7 + React 19
islands + Bootstrap 5.3 + ApexCharts + Leaflet) lives in `frontend/`:

- **Main dashboard** (`/`): KPI hero, world map of sites (GPS from
  `servers.json` `site.lat`/`site.lon` + a fallback coord table), servers by
  site (round 6 removed the descriptive legends/sub-lines — site-group
  counts, OS composition text, command listings, last-run id fragments,
  quick-action explanatory lines, map pin-source and OS-meta lines — titles
  and all functional content unchanged; a failed servers-by-site refresh now
  surfaces as a small warning alert inside the card body), a **floating bottom-bar run console** (site + command + server
  selection, live NDJSON streaming — runs always use the non-summarized
  endpoint since round 6; collapsed strip shows status + Total ✓/✗
  counters, expandable drawer holds the results table with a client-side
  **Summarized/Raw view** toggle, activity log and command/site/server
  selector filters), servers-by-OS donut next to Quick
  Actions (real `platform` field from servers.json), a unified Run Detail card
  (follows the live run, then promotes to the stored manifest) and recent runs
- **Past runs** (`/runs`, detail via `/runs#run/<id>`): every client's runs
  are recorded by the **backend** into the shared `results/` directory
  (`results/<runId>/run-manifest.json` + `results.ndjson`, pruned by
  `RESULTS_MAX_RUNS`/`RESULTS_RETENTION_DAYS`) and browsable via
  `GET /results`
- **Chart types per field** (Round 4, R4-a): `commands.json`
  `command_settings.<cmd>.fields.<f>` declares a per-field `chart_type`
  (`barplot`/`scatter`/`pie`/`calendar`) that renders directly — there is no
  command-level fallback and no plot-type preview chips. `hidden` fields are
  excluded from the field picker/pinned columns; `grouping_var` +
  `grouping_agg` fields plot as grouped barplots; with no command pinned the
  chart panel shows a summary donut instead. `duration` fields are
  elapsed **seconds** and plot as per-server bars with a
  seconds/minutes/hours/days/years axis summarizer — see the
  rendering contract in `docs/IMPLEMENTATION_PLAN.md`
- Same-origin access to the API through an `/api` proxy in both dev (Vite
  plugin) and prod (frontend Express server) — no CORS configuration needed

Quick start (mock topology, no SSH):

```bash
npm run frontend:install
cp servers.json.example servers.json   # edit topology if desired
npm run mock                           # backend with fixtures on :3000
npm run frontend:dev                   # dashboard + HMR on :4321
# production-style:
npm run frontend                        # build + serve on :8080
```

Env: `BACKEND_URL` (api upstream, default `http://localhost:3000`),
`PUBLIC_API_BASE` (default `/api`), `FRONTEND_PORT` (default `8080`),
`RESULTS_*` (persistence tuning). Layout intent: `docs/wireframes/` +
`docs/wireframes/STYLE.md`.

## Authentication & Sharing

The API supports cookie-session auth plus revocable public share links
(contract **R4-c**).

### Users provisioning

Users live in `users.json` at the repo root (**gitignored** — it holds
password hashes; `users.json.example` documents the shape). Provision with:

```
npm run add-user -- <username> [--display "Jane Q. Public"] [--role admin]
```

The CLI prompts **twice** (hidden input, must match) and upserts a
`{ username, displayName, role, password: { algo: 'scrypt', params, salt,
hash } }` entry — it creates the file from `{users:[]}` when absent, re-hashes
existing users, and **never stores plaintext**. The loader hard-rejects a
store containing a plaintext password or a malformed entry (the server
refuses to serve it). `node scripts/add-user.js <username> --print-hash`
prints the JSON block instead of writing, for manual pasting.

### `AUTH_SECRET` generation

Once `users.json` exists, `AUTH_SECRET` is **required** (≥ 32 chars) and the
server fails fast on boot without it:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
# put the result in .env:  AUTH_SECRET=<64 hex chars>
```

Related env (see `.env.example`): `AUTH_SESSION_TTL_HOURS` (default `12`),
`AUTH_COOKIE_SECURE` (`1` → `Secure` cookie attribute), `USERS_FILE`
(store path override). Sessions are stateless HMAC-signed tokens in the
`ssh_ops_session` cookie (`HttpOnly; SameSite=Lax; Path=/`) —
**rotating `AUTH_SECRET` immediately invalidates every live session** (and
re-running `add-user` for a user invalidates nothing, since tokens carry no
password material; only the secret rotates them).

### Fail-closed behavior

| State | Protected routes | `GET /auth/status` |
|---|---|---|
| No `users.json` and no `AUTH_SECRET` (fresh checkout) | **open** — legacy behavior, one startup warning | `503 auth_not_configured` |
| `AUTH_SECRET` set, `users.json` missing | **503** `{code:'auth_not_configured'}` — the login page shows the same message | `503 auth_not_configured` |
| `users.json` exists, `AUTH_SECRET` missing/short or store invalid | server **refuses to boot** (fail-fast); a directly-mounted app answers `503 auth_misconfigured` | `503` |
| Fully configured | `401 {code:'unauthorized'}` without a valid cookie | `200 {authenticated, user}` |

The server always boots when the users file is simply missing — recovery is
one command: `npm run add-user <username>` (plus `AUTH_SECRET` in `.env`),
then restart. There is no `AUTH_DISABLED` escape hatch in v1.

### Endpoints

- `POST /auth/login` `{username, password}` → `200 {success, user:{username, displayName, role}}`
  + `Set-Cookie: ssh_ops_session=…; Path=/; HttpOnly; SameSite=Lax; Max-Age=…`
  · `401 {code:'invalid_credentials'}` — identical body for unknown user and
  wrong password (a dummy scrypt round keeps both equally slow) · `503`
  `auth_not_configured` when unprovisioned
- `POST /auth/logout` → clears the cookie and returns `200 {success:true}`
  **unconditionally** (an expired/invalid cookie still logs out cleanly)
- `GET /auth/status?format=json` → `{success, authenticated, user|null}`
- `POST /results/:id/share?format=json` → `200 {success, token,
  sharePath:"/runs#/<token>"}` — idempotent (same live token twice; a revoked
  one is re-minted) · optional body `{defaultChart:{command,field}|null}`
  (R7-a: the chart public viewers land on — validated against the run's
  recorded rows; `400 {success:false, reason:"invalid_default_chart"}` on a
  mismatch; re-POSTing with a live token updates the pick IN PLACE, the link
  never changes) · `404` unknown run id
- `DELETE /results/:id/share?format=json` → `200 {success:true}` (revokes)
- `GET /results/:id/share?format=json` → `200 {success, token|null, revoked,
  defaultChart}`
- `GET /public/results/:token` → **no auth**: `200 {success, manifest,
  results, commandCharts, defaultChart}` (`commandCharts` resolved
  server-side from the commands present in the run, so the public view
  renders tables + charts/calendars with full parity to the authenticated
  view; `defaultChart` — or `null` for the general summary pie — decides the
  viewer's initial chart) · `404` `"Run not found or share link revoked"`

### Share link semantics

Tokens are 16 random bytes of hex in `results/share-tokens.json` (revocable —
the manifest id suffix is too weak to expose). The frontend keeps the token
in the **URL hash** (`/runs#/<token>`), so it never hits the server or access
logs; the browser fetches `/public/results/<token>` from there. The public
page shows a "Shared run — public view" banner. Revoking kills the link
immediately; re-sharing mints a fresh token.

### Dev-flow migration note

Once auth is engaged, every dashboard page **redirects to `/login`**
(401 on any guarded API call) until a session exists. If that breaks your
local flow: either provision a user (`npm run add-user <you>` +
`AUTH_SECRET`), or delete `users.json` (and `AUTH_SECRET`) to return to open
legacy mode — the server picks both up per-request (mtime-revalidated), no
restart needed for user edits.

## Validation (`npm validate`)

Validate scripts against a real test server before pushing to production:

```bash
npm validate
```

- Copy `testserver.example.js` → `testserver.js` (gitignored) with the test server's credentials
- For each command × platform variant: existing valid mocks are **skipped**; missing ones are **executed** over real SSH
- Successful output is saved to `mock_data/<platform>/<script>.json`
- Each successful (and each skipped-valid) command is also synced into `commands.json`: name registered, `chart_type` created with an empty default, and every result property mapped to its inferred data type (user-set values are preserved)
- Exit code `0` = all executed validations passed; `1` = failures or missing `testserver.js`

See `docs/VALIDATION_GUIDE.md` and the "Adding New Scripts" section below.

## Playwright E2E Testing

Browser-level integration tests that verify the full API surface through a real Chromium browser:

```bash
npm run e2e
```

12 scenarios covering: discovery, format enforcement, NDJSON streaming, site/server resolution, all validation error paths, and real-pipeline ECONNREFUSED handling. Each scenario captures a **screenshot** and **raw response body** in `evidence/`.

## Testing

### ⚠️ Absolute restriction: test servers only

Tests and ad-hoc verification runs may **never** connect to the real fleet
hosts declared in `servers.json`. They only ever target the sanctioned test
lab declared in `servers.test.json` (gitignored — contains credentials):

| Server | Host | Platform |
|--------|------|----------|
| Test Server 1 | `10.0.0.40` | linux |
| Test Server 2 | `10.0.0.215` | windows |

Enforcement (test-safe regexes verified by `__tests/test-safety.test.js`):

- `ssh-integration.test.js` hard-fails in `beforeAll` unless `TEST_SSH_HOST`
  is `10.0.0.x` or loopback — no socket is ever opened for any other host.
- Set `SERVERS_FILE=servers.test.json` to point the backend (or
  `npm run mock:test`) at the test topology without touching `servers.json`.
- `__tests/test-safety.test.js` pins all of the above so the guard survives
  refactors.

### Run All Tests

```bash
npm test          # Jest (109 tests, 6 suites)
npm run e2e       # Playwright (12 browser scenarios)
```

### Jest Test Suites

| Suite | Tests | Coverage |
|-------|-------|----------|
| `ssh-integration.test.js` | 49 | Script structure, PS1 wrapper, platform resolution, validation, real SSH |
| `mock-data-errors.test.js` | 17 | Error fixture convention, inferred metadata, error-presentation contract |
| `validate.test.js` | 13 | Mock coverage scanning, validation planning, test server loading |
| `api-endpoints.test.js` | 12 | Format enforcement, commandName validation, NDJSON output, SSH cleanup |
| `mock-mode.test.js` | 11 | Mock pipeline, demo topology, lifecycle, state |
| `dotenv-loading.test.js` | 1 | `.env` loading via explicit path |

### Offline Checks (no SSH credentials needed)

- Script file structure and layout validation
- Mock data convention (identical key sets across platforms)
- Local bash script execution and JSON parse
- Platform-aware command resolution (including PS1 wrapper encode/decode)
- API endpoint format/validation behavior
- `.env` loading verification

### Online Checks (with `TEST_SSH_*` in `.env`)

- Real SSH connection and script execution
- PowerShell flow (with wrapper) or Bash flow based on `TEST_SSH_PLATFORM`

## How It Works

1. **Config Load** — Server reads `servers.json`, `commands.json`, and `.env` on startup. When `servers.json` is absent in mock mode, a built-in demo topology is used.
2. **Command Resolution** — `lib/scripts.js` builds `{ name, windows, linux }` entries. PS1 content is wrapped in `powershell -EncodedCommand` when `powershell_wrapper` is enabled; `ConvertTo-Json` is appended when `require_converttojson` is enabled and missing.
3. **Access Control** — The `allowed_commands` hierarchy (global → site → group → server) is evaluated. Commands not permitted at any level are excluded from execution on that server.
4. **Platform Selection** — Server's `platform` field selects the script variant. Cross-platform fallback when the preferred variant is absent.
5. **SSH Execution** — Script is sent via `conn.exec()`. On Windows with the wrapper, the command is a single `powershell -EncodedCommand <base64>` line.
6. **Output Capture** — stdout and stderr are collected from the SSH stream.
7. **Response Finalization** — stdout is parsed as JSON → `json_response`. On parse failure, stderr (or a descriptive message) populates `_ssh_error`.
8. **NDJSON Streaming** — Results stream as plain NDJSON lines (LF-terminated) over chunked HTTP. `command_list` contains names only.
9. **Connection Cleanup** — A `settle()` guard ensures `conn.close()` and queue dequeue on every exit path (success, error, timeout).

## lib/scripts.js API

| Function | Description |
|----------|-------------|
| `buildCommandList(config)` | Builds `{name, windows, linux}` entries with PS1 wrapper and ConvertTo-Json applied (works with `commands` array format) |
| `getCommandList(scope, list)` | Filters by scope (`"all"` or specific alias) |
| `resolveCommandForServer(entry, server)` | Returns the platform-appropriate command string |
| `listCommandNames(list)` | Returns just the command name strings |
| `validateCommandName(value, config)` | Validates alias against reserved words, character rules, known commands |
| `wrapPowerShellCommand(content)` | Wraps PS1 content in `powershell -EncodedCommand <base64(UTF-16LE)>` |
| `resolveCommandSettings(cmd, config)` | Resolves effective settings (per-command → global → false) |
| `validateCommandAccess(name, hierarchy, config)` | Checks 4-level allowed_commands hierarchy; returns `{allowed, reason}` |
| `resolveScriptPath(name, platform)` | Returns the file path for a script |
| `loadScriptContent(name, platform)` | Reads script file content from disk |

## Adding New Scripts

The recommended path validates the script against a real test server and
auto-generates its mock fixture **and** its `commands.json` contract. See
`docs/VALIDATION_GUIDE.md` for the full pipeline mechanics.

1. **Write the script** (must emit JSON on stdout):
   - Windows: `scripts/ps1/<name>.ps1` — output a PowerShell object with
     `ConvertTo-Json` at the end (or rely on `require_converttojson`)
   - Linux: `scripts/bash/<name>.sh` — print a single JSON line
2. **Register the command** — add `<name>` to the `commands` **array** in
   `commands.json`, and to `allowed_commands` at whichever hierarchy levels
   should authorize it (top / site / server):
   ```json
   { "commands": ["get_server_stats", "<name>"], "powershell_wrapper": true }
   ```
3. **Configure a test server** — `cp testserver.example.js testserver.js`
   (gitignored) and fill in credentials; `platform` selects which flavor is
   validated (`windows` → ps1, `linux` → bash)
4. **Validate** — run:
   ```bash
   npm validate
   ```
   On success this saves `mock_data/<ps1|bash>/<name>.json` from the real
   output **and auto-updates `commands.json`**:
   - adds `command_settings.<name>` with `chart_type` (**empty default** — set
     it to `barplot`, `scatter` or `pie` yourself; validation never overwrites
     your choice) and
   - one `fields` entry per result property, inferred from the captured JSON
     (`string` / `number` / `boolean` / `object` / `array`; empty `""` types
     get filled, explicit types are kept as overrides)
5. **Set the rendering contract** — edit `chart_type` and (optionally) field
   types in `commands.json`; the dashboard renders each result with the widget
   matching `chart_type` and coerces values per `fields` (`"8.42 %"` → `8.42`)
6. **Verify without SSH** — add the server to `servers.json` with matching
   `allowed_commands`, run `npm run mock`, and check
   `GET /sites?format=json&commandName=<name>` streams from your fixture
7. **Run the safety net** — `npm test` (and `npm run e2e`). Future
   `npm validate` runs skip your now-valid mock but re-sync its field schema

> Adding the mock fixture **manually** (`mock_data/<ps1|bash>/<name>.json`,
> containing the raw JSON string the script prints) is also possible — the
> pipeline still auto-fills the `commands.json` contract on the next skipped-
> valid re-sync.

### Per-Command Overrides

For commands that need different behavior than the globals:

```json
{
  "commands": ["legacy_cmd"],
  "command_settings": {
    "legacy_cmd": { "powershell_wrapper": false }
  },
  "powershell_wrapper": true
}
```

## NPM Scripts

| Command | Description |
|---------|-------------|
| `npm start` | Start the real SSH server (port 3000) |
| `npm test` | Run Jest test suite (152 tests, 9 suites) |
| `npm run mock` | Start mock-mode server (full pipeline, no SSH) |
| `npm run add-user` | Provision/re-hash a user (`node scripts/add-user.js <username> [--display ...] [--role admin] [--print-hash]`) — see "Authentication & Sharing" |
| `npm run e2e` | Run Playwright browser E2E tests |
| `npm validate` | Validate scripts on test server, save mock fixtures |
| `npm run frontend:install` | Install the dashboard frontend dependencies |
| `npm run frontend:dev` | Astro dev server with HMR (port 4321, `/api` proxy) |
| `npm run frontend:build` | Build the static dashboard into `frontend/dist` |
| `npm run frontend` | Build + serve the dashboard (port 8080) |

## Development

### Prerequisites

- Node.js v14+
- npm

### Installation

```bash
npm install
```

### Running

```bash
npm start        # Real mode (port 3000)
npm run mock     # Mock mode (full pipeline, demo topology)
PORT=8080 npm start  # Custom port
```

## License

This project is licensed under the **MIT License** — see [`LICENSE`](LICENSE).

### Node.js Dependency Licenses

| Package | Version | License |
|---------|---------|---------|
| `express` | 5.x | MIT |
| `ssh2` | 1.x | MIT |
| `dotenv` | 18.x | BSD-2-Clause |
| `jest` (dev) | 30.x | MIT |
| `playwright` (dev) | 1.65.x | Apache-2.0 |

All dependencies are MIT-compatible.

---

*SSH Server Health — dual-platform server monitoring with platform-aware script execution, configurable PowerShell wrapping, secure NDJSON responses, mock mode, and comprehensive test coverage (109 Jest + 12 Playwright).*

