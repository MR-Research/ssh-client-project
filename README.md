# SSH Server Health — PowerShell & Bash

**SSH Server Health** is a Node.js/Express SSH client that connects to Windows and Linux SSH servers, executes platform-appropriate scripts (.ps1 on Windows, .sh on Linux) to gather server health information, and returns the results as NDJSON with JSON-parsed responses.

## Project Overview

This project provides a REST API for executing scripts on remote servers via SSH. It supports both Windows (PowerShell) and Linux (Bash) servers, gathering server health metrics including:

- System resource usage (CPU, RAM, uptime)
- Platform-specific health data (e.g., Windows processes, Linux user info)

The project loads scripts from platform-specific folders (`scripts/ps1/` for Windows, `scripts/bash/` for Linux) and maps them to commands via `commands.json`. The server appends `ConvertTo-Json` to PowerShell commands when `require_converttojson` is true; bash scripts print JSON natively.

## Features

- **Dual-Platform SSH Connectivity**: Connect to Windows and Linux SSH servers using password authentication
- **Platform-Aware Script Execution**: PowerShell (.ps1) for Windows servers; Bash (.sh) for Linux servers
- **JSON Output**: PowerShell output converted via `ConvertTo-Json`; bash scripts print JSON natively
- **Multi-Site Support**: Configure multiple server sites with individual servers in `servers.json`
- **REST API**: Express.js-based API with endpoints for:
  - Service discovery (available sites, servers, commands)
  - Running commands on all servers
  - Running commands on specific sites or servers
- **Mock Data for Testing**: Expected outputs stored in `mock_data/` for offline test validation
- **Platform Resolution**: Server `platform` field selects the appropriate script variant

## Project Structure

```
ssh-client-project/
├── .devcontainer/         # Dev container configuration
├── .env.example           # Example environment variables
├── .gitignore             # Git ignore rules (servers.json)
├── LICENSE                # MIT License
├── README.md
├── __tests/
│   └── ssh-integration.test.js
├── commands.json          # Command → script name mapping
├── jest.config.js         # Jest testing configuration
├── lib/
│   └── scripts.js         # Command-resolution helpers
├── mock_data/
│   ├── ps1/
│   │   ├── get_server_stats.json   # Expected Windows stats output
│   │   └── get_server_stats_err.json   # PowerShell script failure (stderr as JSON string)
│   └── bash/
│       ├── get_server_stats.json       # Expected Linux stats output
│       ├── get_server_stats_err.json   # Bash permission denied (stderr as JSON string)
│       └── get_server_stats_err_127.json  # Bash command not found (stderr as JSON string)
├── package.json           # Node.js dependencies
├── validate.js            # npm validate — validate scripts on the test server
├── testserver.example.js  # Template for the gitignored testserver.js
├── scripts/
│   ├── ps1/
│   │   └── get_server_stats.ps1   # Windows PowerShell script
│   └── bash/
│       └── get_server_stats.sh    # Linux Bash script
├── server.js              # Main Express.js API server
├── servers.json           # Server configuration (gitignored, user-provided)
└── node_modules/          # npm dependencies
```

## Configuration

### Environment Variables (.env)

Copy `.env.example` and create a `.env` file. The server loads `.env` via an explicit path on startup (`require('dotenv').config({ path: path.join(__dirname, '.env') })`) so `QUEUE_LENGTH`, `SERVER_QUEUE_LENGTH`, and `PORT` values from `.env` apply correctly regardless of the working directory. The variables control test execution:

```
TEST_SSH_HOST=test_ssh_host_ip
TEST_SSH_PORT=22
TEST_SSH_USER=test_username
TEST_SSH_PASSWORD=test_password
TEST_SSH_COMMAND=test_command_to_send
TEST_SSH_PLATFORM=windows
QUEUE_LENGTH=5
SERVER_QUEUE_LENGTH=3
```

**Key variables:**

| Variable | Description |
|---|---|
| `TEST_SSH_HOST` | SSH server hostname or IP for integration tests |
| `TEST_SSH_PORT` | SSH port (default 22) |
| `TEST_SSH_USER` | SSH username for test connection |
| `TEST_SSH_PASSWORD` | SSH password for test connection |
| `TEST_SSH_COMMAND` | Command name to execute during tests (e.g. `get_server_stats`) |
| `TEST_SSH_PLATFORM` | Target platform for SSH test: `"windows"` (default, appends `ConvertTo-Json`) or `"linux"` (native bash script). When unset, defaults to the PowerShell/Windows flow. |
| `QUEUE_LENGTH` | Default number of simultaneous SSH sessions (5) |
| `SERVER_QUEUE_LENGTH` | Per-server queue length (3) |

### servers.json

Server configuration defining sites and their servers. Each server object gains an optional `platform` field: `"windows"` (default when omitted) or `"linux"`.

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
        }
      ]
    },
    {
      "site": {
        "name": "Linux Site",
        "id": "SITE002",
        "timezone": "Europe/London"
      },
      "servers": [
        {
          "name": "LINUX-SERVER01",
          "host": "10.0.0.50",
          "port": 22,
          "user": "deploy",
          "password": "password",
          "platform": "linux"
        }
      ]
    }
  ]
}
```

- `platform: "windows"` — the PowerShell script variant is sent (with `ConvertTo-Json` appended when `require_converttojson` is true)
- `platform: "linux"` — the Bash script variant is sent (prints JSON natively)
- When `platform` is omitted, the server defaults to Windows/PowerShell behavior

### commands.json

Command configuration maps a command name to a script base name (without extension). The system discovers platform variants by checking for file existence in `scripts/ps1/` and `scripts/bash/`.

```json
{
  "commands": {
    "get_server_stats": "get_server_stats"
  },
  "default": "get_server_stats",
  "require_converttojson": true
}
```

- `commands` — maps command names to script base names
- `default` — default command when none is specified
- `require_converttojson` — when `true` and the server is Windows, `ConvertTo-Json` is appended to the command

### PowerShell Scripts (Windows) — `scripts/ps1/`

PowerShell scripts are executed on Windows SSH servers. The server loads the script content and, when `require_converttojson` is true, appends ` | ConvertTo-Json` so the output is valid JSON.

Example: `get_server_stats.ps1`

### Bash Scripts (Linux) — `scripts/bash/`

Bash scripts are executed on Linux SSH servers. The script itself prints a JSON document — no server-side modification.

Example: `get_server_stats.sh`

## API Endpoints

### GET `/`

Returns service discovery information — available sites, servers, and command names. Does not accept `?command=` query parameter for execution.

**Response:**
```json
{
  "success": true,
  "totalSites": 2,
  "siteIdentifiers": ["SITE001", "SITE002"],
  "availableServers": ["WIN-SERVER01", "LINUX-SERVER01"],
  "availableCommands": ["get_server_stats"]
}
```

Note: `availableCommands` now returns command **names** (e.g., `["get_server_stats"]`), not script file paths.

### GET `/sites`

Run all scripts or a specified command for all servers.

> **Note:** This endpoint requires the `format=json` query parameter (HTTP 400 is returned otherwise). The root endpoint (`GET /`) does not require a format flag.

**Query Parameters:**
- `format` (**required**) — Must be `json` for this endpoint.
- `commandName` — Alias name looked up in `commands.json`'s `commands` map (never executed raw). Defaults to `'all'` (runs every configured command). Values with invalid characters, bash/PowerShell reserved words, or unknown aliases yield HTTP 500 with a `reason` field (`'invalid_characters'` | `'reserved_word'` | `'unknown_command'`).

### GET `/sites/site/:id`

Execute commands for a specific site by ID (numeric index or string ID).

> **Note:** Requires `format=json` (HTTP 400 otherwise).

**Query Parameters:**
- `format` (**required**) — Must be `json`.
- `commandName` — Alias name looked up in `commands.json`; defaults to `'all'`. Invalid characters, reserved words, or unknown aliases yield HTTP 500.

### GET `/sites/site/:id/servers`

Execute commands for all servers within a specific site.

> **Note:** Requires `format=json` (HTTP 400 otherwise).

**Query Parameters:**
- `format` (**required**) — Must be `json`.
- `commandName` — Alias name looked up in `commands.json`; defaults to `'all'`. Invalid characters, reserved words, or unknown aliases yield HTTP 500.

### GET `/sites/site/:id/servers/:name`

Execute commands for a specific server by name within a site.

> **Note:** Requires `format=json` (HTTP 400 otherwise).

**Query Parameters:**
- `format` (**required**) — Must be `json`.
- `commandName` — Alias name looked up in `commands.json`; defaults to `'all'`. Invalid characters, reserved words, or unknown aliases yield HTTP 500.

## Mock Mode

Run the server against `mock_data/` fixtures instead of real SSH connections:

```bash
npm run mock
```

This sets `MOCK_MODE=1` internally and calls `startServer()` — executing the **full pipeline** (queue system, NDJSON streaming, response envelope, connection lifecycle) but responding from `mock_data/` with zero actual SSH connections.

### Demo Topology (when `servers.json` is absent)

The built-in demo topology creates 2 sites and 5 servers:

| Site | Server | Platform | Outcome |
|------|--------|----------|--------|
| MOCK-SITE-1 | WIN-MOCK-01 | windows | ✅ success (ps1 mock) |
| MOCK-SITE-1 | LIN-MOCK-01 | linux | ✅ success (bash mock) |
| MOCK-SITE-2 | WIN-MOCK-02 | windows | ❌ script failure (err_ps1) |
| MOCK-SITE-2 | LIN-MOCK-02 | linux | ❌ command not found, exit 127 (err_bash) |
| MOCK-SITE-2 | LIN-MOCK-03 | linux | ❌ permission denied, exit 1 (err_bash) |

Error fixture ids are **inferred from file location**:

| Server | Error Fixture File | Inferred `mock_error` id |
|--------|--------------------|--------------------------|
| WIN-MOCK-02 | `mock_data/ps1/get_server_stats_err.json` | `ps1_get_server_stats_err` |
| LIN-MOCK-02 | `mock_data/bash/get_server_stats_err_127.json` | `bash_get_server_stats_err_127` |
| LIN-MOCK-03 | `mock_data/bash/get_server_stats_err.json` | `bash_get_server_stats_err` |

### Custom servers with `mock_error`

Add a `mock_error` field to any server in your `servers.json` to select an error fixture by id:

```json
{
  "sites": [{
    "site": { "name": "My Site", "id": "M0" },
    "servers": [{
      "name": "FAIL-SVR",
      "host": "127.0.0.1",
      "port": 22,
      "user": "u",
      "password": "p",
      "mock_error": "bash_get_server_stats_err_127"
    }]
  }]
}
```

### Environment Variables

The `.env` file is loaded on startup. Key variables:

| Variable | Default | Description |
|----------|---------|-------------|
| `MOCK_MODE` | `0` | Set to `1` or `true` to enable mock mode (also set by `npm run mock`) |
| `MOCK_LATENCY_MS` | `100` | Simulated per-script latency in milliseconds |
| `PORT` | `3000` | Server listen port |

### Examples

```bash
# Service discovery (no mock data needed)
curl http://localhost:3000/

# Stream mock results for all servers
curl http://localhost:3000/sites?format=json
```

## Validation (`npm validate`)

Before pushing a script to all production servers, validate it on a dedicated test server and capture its real output as the mock fixture:

```bash
npm validate
```

- Copy `testserver.example.js` to `testserver.js` (gitignored) and fill in the test server's `host`, `port`, `user`, `password`, and `platform` (`"windows"` → validates PowerShell scripts, `"linux"` → bash scripts).
- For every command in `commands.json`, each platform variant that ALREADY has a valid JSON mock in `mock_data/<platform>/` is skipped; variants WITHOUT one are executed on the test server over real SSH (via the main pipeline).
- A successful run stores the real JSON response in the proper directory: `mock_data/<platform>/<script>.json` — making it immediately usable by mock mode.
- Variants whose platform does not match the test server are reported as not validatable (they are not silently passed).
- Exit code: `0` when everything executed succeeded (skips are fine), `1` when any executed validation failed or `testserver.js` is missing.

## Response Convention

The API returns NDJSON chunks for each server. Each chunk follows this envelope:

```json
{
  "_ssh_status": 0,
  "_ssh_error": null,
  "server": {
    "host": "192.168.1.10",
    "port": 22,
    "user": "admin",
    "name": "WIN-SERVER01",
    "platform": "windows"
  },
  "command_list": ["get_server_stats"],
  "json_response": {
    "CPU Usage (%)": 42,
    "RAM Total (GB)": 16,
    "RAM Used (GB)": 8,
    "RAM Free (GB)": 8,
    "RAM Usage (%)": 50,
    "System Uptime": "10 days, 3 hours"
  },
  "commandName": "get_server_stats"
}
```

- `_ssh_status` — SSH execution status (0 = success)
- `_ssh_error` — Error message if execution failed
- `server` — Server info including `platform` ("windows" or "linux")
- `command_list` — List of commands executed
- `json_response` — Parsed JSON from the script output
- `commandName` — The command name from `commands.json`

**Platform differences:**
- **Windows (PowerShell):** The server appends ` | ConvertTo-Json` to the script content; the output is PowerShell's converted JSON
- **Linux (Bash):** The bash script prints JSON natively; no modification is made

Both flows return responses with the same NDJSON envelope and `json_response` convention.

## How It Works

1. **Config Load** — The server reads `servers.json` (sites and servers with optional `platform`) and `commands.json` (command → script name mapping) on startup
2. **Command Resolution** — For each command, `lib/scripts.js` builds a list of `{ name, windows, linux }` entries by checking which platform script files exist (`scripts/ps1/<name>.ps1` and `scripts/bash/<name>.sh`)
3. **Platform Selection** — When a request targets a specific server, the server's `platform` field selects which script variant to use (`windows` → PowerShell, `linux` → Bash)
4. **Cross-Platform Fallback** — If the preferred platform script is not found, the system falls back to the other platform's script
5. **Script Execution** — The script content is sent via SSH exec:
   - For Windows: script content with ` | ConvertTo-Json` appended (if `require_converttojson` is true)
   - For Linux: script content as-is (the script prints JSON natively)
6. **Response Parsing** — Output is parsed as JSON into the `json_response` field of the NDJSON stream
7. **NDJSON Streaming** — Results stream back as NDJSON, one chunk per server per command

## lib/scripts.js

The `lib/scripts.js` module provides command-resolution helpers:

| Function | Description |
|---|---|
| `buildCommandList(commands)` | Builds the full command list with `{ name, windows, linux }` entries |
| `getCommandList(commands)` | Returns the flat list of command names |
| `resolveCommandForServer(commands, commandName, platform)` | Resolves the appropriate script content for a server's platform |
| `listCommandNames(commands)` | Lists all command names from the config |
| `resolveScriptPath(commands, commandName, platform)` | Returns the file path to the script on disk |
| `loadScriptContent(commands, commandName, platform)` | Reads and returns script file content as a string |

Tests and `server.js` both use this module.

## Testing

### Run Tests

```bash
npm test
```

The test suite runs via Jest (`jest.config.js`).

### Offline Checks (No SSH Credentials Required)

Even without `TEST_SSH_*` credentials, the suite validates:

- **Script structure** — Verifies `scripts/ps1/` and `scripts/bash/` exist with expected files
- **Mock data layout** — Checks `mock_data/ps1/` and `mock_data/bash/` contain expected outputs
- **Mock data convention** — Validates both mock files contain the same keys with matching types
- **Local bash execution** — Runs the bash stats script locally on the dev host and validates JSON parse
- **lib/scripts.js resolution** — Checks platform-aware command resolution works correctly
- **api-endpoints test** (`__tests__/api-endpoints.test.js`) — Validates `format=json` enforcement, `commandName` alias validation, HTTP status codes (400/500), and NDJSON output
- **mock-data-errors test** (`__tests__/mock-data-errors.test.js`) — Validates mock error data structure and error-presentation contract
- **dotenv-loading test** (`__tests__/dotenv-loading.test.js`) — Validates `.env` loading via explicit path and `getState` reporting

### Online Checks (SSH Credentials Required)

With `TEST_SSH_HOST`, `TEST_SSH_USER`, and `TEST_SSH_PASSWORD` set, the suite additionally performs real SSH exec:

- **`TEST_SSH_PLATFORM` unset or `"windows"`** — Tests the PowerShell flow (command with `ConvertTo-Json` appended)
- **`TEST_SSH_PLATFORM=linux`** — Tests the Bash flow (script prints JSON natively)

### Mock Data

The `mock_data/` directory contains expected JSON outputs and error fixtures:

- `mock_data/ps1/get_server_stats.json` — Expected output from the PowerShell script
- `mock_data/bash/get_server_stats.json` — Expected output from the Bash script
- `mock_data/ps1/get_server_stats_err.json` — PowerShell script error (stderr as JSON string)
- `mock_data/bash/get_server_stats_err.json` — Bash permission denied error (stderr as JSON string)
- `mock_data/bash/get_server_stats_err_127.json` — Bash command-not-found / awk missing (stderr as JSON string)

Error mock files follow a **location-based inference** convention:

| Property | Inferred From |
|----------|---------------|
| `platform` | Folder name (`ps1` / `bash`) |
| `command`  | File name without `_err[_<variant>].json` suffix |
| `id`       | `<platform>_<command>_err` (+ `_<variant>` when present) |
| `exitCode` | Numeric `<variant>` suffix, or `1` when absent |

**Convention**: script/command names must not themselves end in `_err` (the `_err` suffix is reserved for error fixtures).

Inferred error fixtures:

| File | Inferred id | Platform | Exit code |
|------|-------------|----------|-----------|
| `ps1/get_server_stats_err.json` | `ps1_get_server_stats_err` | ps1 | 1 |
| `bash/get_server_stats_err.json` | `bash_get_server_stats_err` | bash | 1 |
| `bash/get_server_stats_err_127.json` | `bash_get_server_stats_err_127` | bash | 127 |

Both mock data files use the same key convention:

```json
{
  "CPU Usage (%)": 0,
  "RAM Total (GB)": 0,
  "RAM Used (GB)": 0,
  "RAM Free (GB)": 0,
  "RAM Usage (%)": 0,
  "System Uptime": ""
}
```

Tests validate that real or mock output shapes match these expected files.

## Adding New Scripts

### Windows (PowerShell)

1. Create a script: `scripts/ps1/<name>.ps1`
2. The script should use `ConvertTo-Json` (either explicitly at the end, or rely on `require_converttojson` to append it)
3. Map it in `commands.json`:
   ```json
   {
     "commands": {
       "get_server_stats": "get_server_stats",
       "<new_command>": "<new_command>"
     }
   }
   ```
4. The server will discover `scripts/ps1/<new_command>.ps1` automatically

### Linux (Bash)

1. Create a script: `scripts/bash/<name>.sh`
2. The script must print a **single valid JSON line** — use the standard key convention:
   ```json
   {
     "CPU Usage (%)": 0,
     "RAM Total (GB)": 0,
     "RAM Used (GB)": 0,
     "RAM Free (GB)": 0,
     "RAM Usage (%)": 0,
     "System Uptime": ""
   }
   ```
3. Map it in `commands.json`:
   ```json
   {
     "commands": {
       "get_server_stats": "get_server_stats",
       "<new_command>": "<new_command>"
     }
   }
   ```
4. Add a corresponding mock data file: `mock_data/bash/<name>.json`
5. The server will discover `scripts/bash/<new_command>.sh` automatically

### Both Platforms

If a script exists on only one platform, it is still accessible to servers of the opposite platform (with a fallback). For best results, maintain both variants.

## Development

### Prerequisites

- Node.js (v14 or higher)
- npm or yarn

### Installation

```bash
npm install
```

### Running the Server

```bash
npm start
```

The server will start on port 3000 (or the port specified in `PORT` environment variable).

## License

This project is licensed under the **MIT License** — the full license text
is provided in [`LICENSE`](LICENSE).

>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

### Node.js Dependency Licenses

All npm dependencies installed under `node_modules/` retain their own
licenses. Direct dependencies:

| Package | Locked version | License |
| --- | --- | --- |
| `express` | 5.3.0 | MIT |
| `ssh2` | 1.17.0 | MIT |
| `dotenv` | 18.0.10 | BSD-2-Clause |
| `jest` (dev) | 30.5.2 | MIT |
| `babel-jest` (dev) | 30.5.2 | MIT |
| `ts-jest` (dev) | 29.4.15 | MIT |
| `@types/jest` (dev) | 30.0.0 | MIT |

Full transitive dependency tree (338 installed packages):

| License | Packages |
| --- | --- |
| MIT | 284 |
| ISC | 26 |
| BSD-3-Clause | 12 |
| BlueOak-1.0.0 | 6 (`glob`, `jackspeak`, `minimatch`, `minipass`, `package-json-from-dist`, `path-scurry`) |
| Apache-2.0 | 4 (`baseline-browser-mapping`, `detect-libc`, `human-signals`, `typescript`) |
| BSD-2-Clause | 3 (`dotenv`, `esprima`, `uglify-js`) |
| CC-BY-4.0 | 1 (`caniuse-lite`) |
| Unlicense | 1 (`tweetnacl`) |
| MIT OR CC0-1.0 | 1 (`type-fest`) |

All of these licenses are compatible with the MIT license. Two notes:

- `caniuse-lite` (CC-BY-4.0) is a **data-only** package (browser
  compatibility tables) used exclusively by the build/test toolchain
  (`browserslist`/`babel`), not part of the runtime server code. If you
  redistribute a bundled build that includes it, the CC-BY attribution
  requirement applies to that data file.
- `type-fest` is dual-licensed `(MIT OR CC0-1.0)` — both options are
  MIT-compatible.

Dependency licenses apply to the dependencies in their own right; the
MIT license above applies to this project's code.

---

*SSH Server Health — PowerShell & Bash* supports dual-platform server monitoring through platform-aware script execution, consistent NDJSON responses, and comprehensive offline/online test coverage.
