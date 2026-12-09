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

Command configuration with **global** and **per-command** options:

```json
{
  "commands": ["get_server_stats"],
  "command_settings": {},
  "require_converttojson": true,
  "powershell_wrapper": true
}
```

**Global settings:**

| Key | Type | Description |
|-----|------|-------------|
| `commands` | array | Array of command names (each name is the script base name for file lookup) |
| `command_settings` | object | Optional per-command overrides for `powershell_wrapper` and `require_converttojson` |
| `require_converttojson` | boolean | Append `\| ConvertTo-Json` to PS1 scripts that lack it |
| `powershell_wrapper` | boolean | Wrap PS1 scripts in `powershell -EncodedCommand` for Windows SSH exec |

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

All execution endpoints stream **NDJSON** (one chunk per server per command) with `Transfer-Encoding: chunked`.

## NDJSON Response Convention

Wire format: `<hex-length>\r\n<json-line>\r\n` per chunk (hex length counts the JSON line including its trailing newline).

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

Add `?summarize=true` to any execution endpoint to get **aggregated** results instead of one NDJSON line per server.

**Grouping convention** — results are grouped by **each property (metric) of the parsed output** rather than a fixed nesting. Every key in `json_response` becomes its own group, with per-server values nested beneath:
```
<metric>                         e.g. "CPU Usage (%)"
└─ <host>
   └─ <platform>  →  { name, value, _ssh_status, _ssh_error }
```

Example (`/sites?format=json&commandName=get_server_stats&summarize=true`):
```json
{
  "CPU Usage (%)": {
    "10.0.0.50":  { "linux":   { "name": "LINUX-50", "value": "6.9 %", "_ssh_status": true, "_ssh_error": null } },
    "10.0.0.215": { "windows": { "name": "WIN-215",  "value": "4.1 %", "_ssh_status": true, "_ssh_error": null } }
  },
  "RAM Total (GB)": {
    "10.0.0.50":  { "linux":   { "name": "LINUX-50", "value": 60.44, "_ssh_status": true, "_ssh_error": null } },
    "10.0.0.215": { "windows": { "name": "WIN-215",  "value": 16.0,  "_ssh_status": true, "_ssh_error": null } }
  }
}
```

Each host only lists the platform it actually ran on. When a server's output cannot be parsed (`json_response` is `null` — e.g. an error or unauthorized result), there are no per-metric keys, so that host's information is recorded under an `"error"` group instead:
```json
{ "error": { "10.0.0.99": { "linux": { "name": "BAD-LIN", "value": null, "_ssh_status": false, "_ssh_error": "Output is not valid JSON" } } } }
```

**Incremental snapshots + time-window batching.** Because NDJSON streams, `summarize=true` emits *snapshots* — each NDJSON line is the **full aggregate of everything received so far** (the last line is the complete result). To cut bandwidth and round-trips, results that arrive within a configurable window (`SUMMARIZE_WINDOW_MS`, default `500`) are held in a queue and flushed as **one** snapshot when the window elapses, rather than one line per result. The final result always flushes immediately (no waiting out the window).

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

## Validation (`npm validate`)

Validate scripts against a real test server before pushing to production:

```bash
npm validate
```

- Copy `testserver.example.js` → `testserver.js` (gitignored) with the test server's credentials
- For each command × platform variant: existing valid mocks are **skipped**; missing ones are **executed** over real SSH
- Successful output is saved to `mock_data/<platform>/<script>.json`
- Exit code `0` = all executed validations passed; `1` = failures or missing `testserver.js`

## Playwright E2E Testing

Browser-level integration tests that verify the full API surface through a real Chromium browser:

```bash
npm run e2e
```

12 scenarios covering: discovery, format enforcement, NDJSON streaming, site/server resolution, all validation error paths, and real-pipeline ECONNREFUSED handling. Each scenario captures a **screenshot** and **raw response body** in `evidence/`.

## Testing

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
8. **NDJSON Streaming** — Results stream as hex-length-framed NDJSON chunks. `command_list` contains names only.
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

### Windows (PowerShell)

1. Create: `scripts/ps1/<name>.ps1`
2. Output a PowerShell object (use `ConvertTo-Json` at the end, or rely on `require_converttojson`)
3. Register in `commands.json`:
   ```json
   { "commands": { "<name>": "<name>" }, "powershell_wrapper": true }
   ```
4. Add mock data: `mock_data/ps1/<name>.json`

### Linux (Bash)

1. Create: `scripts/bash/<name>.sh` — must print a single JSON line
2. Register in `commands.json`:
   ```json
   { "commands": { "<name>": "<name>" } }
   ```
3. Add mock data: `mock_data/bash/<name>.json`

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
| `npm test` | Run Jest test suite (109 tests) |
| `npm run mock` | Start mock-mode server (full pipeline, no SSH) |
| `npm run e2e` | Run Playwright browser E2E tests |
| `npm validate` | Validate scripts on test server, save mock fixtures |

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
