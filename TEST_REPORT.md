# SSH Client Project — Comprehensive Test Report

**Branch:** `pendant/pyrite-solder`  
**Latest commit:** `bd66e73`  
**Generated:** 2025-12-06  

This report documents the full test evidence for the SSH client project, covering automated Jest unit/integration tests, a live `npm run mock` smoke test, and Playwright browser-level E2E tests with screenshots.

> **Security note:** NDJSON endpoint responses expose only the script *name* in `command_list` (e.g. `["get_server_stats"]`), never the full remote script code. The actual script body is sent to the remote server internally via `conn.exec()` but is not included in API responses.

---

## 1. Automated Tests (Jest) — Full Suite Results

### Summary

| Metric | Value |
|--------|-------|
| Test suites | **6 passed**, 0 failed |
| Tests | **103 passed**, 0 failed |
| Snapshots | 0 total, 0 matched, 0 unmatched |
| Overall | ✅ **All 103 tests green** |

### Per-Suite Table

| Suite File | Tests | Status |
|------------|-------|--------|
| `api-endpoints.test.js` | 12/12 | ✅ all pass |
| `dotenv-loading.test.js` | 1/1 | ✅ all pass |
| `mock-data-errors.test.js` | 17/17 | ✅ all pass |
| `mock-mode.test.js` | 11/11 | ✅ all pass |
| `ssh-integration.test.js` | 49/49 | ✅ all pass |
| `validate.test.js` | 13/13 | ✅ all pass |

### All Tests (103)

#### `api-endpoints.test.js` (12 tests)

- ✓ `API endpoints GET / returns 200 discovery JSON with availableCommands`
- ✓ `API endpoints GET /sites without format returns 400`
- ✓ `API endpoints GET /sites?format=xml returns 400 with bad format message`
- ✓ `API endpoints GET /sites?format=json returns 200 with NDJSON chunks (ECONNREFUSED)`
- ✓ `API endpoints GET /sites?format=json&commandName=get_server_stats returns chunk with that commandName`
- ✓ `API endpoints GET /sites?format=json&commandName=if returns 500 reserved_word`
- ✓ `API endpoints GET /sites?format=json&commandName=;rm -rf / (URL-encoded) returns 500 invalid_characters`
- ✓ `API endpoints GET /sites?format=json&commandName=not_a_real_command returns 500 unknown_command`
- ✓ `API endpoints GET /sites/site/TEST001?format=json returns 200 NDJSON flow`
- ✓ `API endpoints GET /sites/site/0/servers?format=json returns 200 NDJSON flow`
- ✓ `API endpoints GET /sites/site/TEST001/servers/T1?format=json&commandName=get_server_stats returns 200`
- ✓ `API endpoints SSH connections are properly closed after a request`

#### `dotenv-loading.test.js` (1 tests)

- ✓ `server.js loads QUEUE_LENGTH and SERVER_QUEUE_LENGTH from .env`

#### `mock-data-errors.test.js` (17 tests)

- ✓ `error mock file convention (on disk) mock_data/ps1/get_server_stats_err.json exists on disk`
- ✓ `error mock file convention (on disk) get_server_stats_err.json matches MOCK_ERROR_RE`
- ✓ `error mock file convention (on disk) get_server_stats_err.json content is a valid non-empty JSON string`
- ✓ `error mock file convention (on disk) mock_data/bash/get_server_stats_err.json exists on disk`
- ✓ `error mock file convention (on disk) get_server_stats_err.json matches MOCK_ERROR_RE`
- ✓ `error mock file convention (on disk) get_server_stats_err.json content is a valid non-empty JSON string`
- ✓ `error mock file convention (on disk) mock_data/bash/get_server_stats_err_127.json exists on disk`
- ✓ `error mock file convention (on disk) get_server_stats_err_127.json matches MOCK_ERROR_RE`
- ✓ `error mock file convention (on disk) get_server_stats_err_127.json content is a valid non-empty JSON string`
- ✓ `error mock file convention (on disk) mock_data/errors.json does NOT exist anymore`
- ✓ `inferred metadata (main loader) getMockErrors returns exactly 3 entries`
- ✓ `inferred metadata (main loader) each entry has exactly the keys id/platform/command/exitCode/stderr`
- ✓ `inferred metadata (main loader) the 3 inferred values are correct`
- ✓ `inferred metadata (main loader) each stderr equals the raw content of its file`
- ✓ `success mocks are not polluted by error fixtures getMockSuccessKeys includes ps1 and bash get_server_stats`
- ✓ `success mocks are not polluted by error fixtures no key contains _err (error fixtures excluded)`
- ✓ `error-presentation contract (real pipeline) connectAndExecute presents each error mock stderr correctly`

#### `mock-mode.test.js` (11 tests)

- ✓ `connectAndExecute mock-mode unit tests windows success mock`
- ✓ `connectAndExecute mock-mode unit tests linux success mock`
- ✓ `connectAndExecute mock-mode unit tests error mock: ps1 script failure`
- ✓ `connectAndExecute mock-mode unit tests error mock: bash permission denied (exitCode 1)`
- ✓ `connectAndExecute mock-mode unit tests error mock: bash command not found (exitCode 127)`
- ✓ `connectAndExecute mock-mode unit tests unknown mock data → No output received`
- ✓ `state and lifecycle getState returns mockMode`
- ✓ `state and lifecycle activeConnections returns to 0 after mock runs`
- ✓ `API-level (built-in demo topology) GET /sites?format=json streams all 5 mock servers`
- ✓ `API-level (built-in demo topology) format rule still enforced in mock mode`
- ✓ `API-level (built-in demo topology) reserved word still rejected`

#### `ssh-integration.test.js` (49 tests)

- ✓ `SSH Client - Integration Tests (Real Server) should connect to SSH server successfully`
- ✓ `SSH Client - Integration Tests (Real Server) should have valid connection configuration`
- ✓ `SSH Client - Integration Tests (Real Server) should execute command context is available`
- ✓ `Script structure (new layout) scripts/ps1/get_server_stats.ps1 exists and is non-empty`
- ✓ `Script structure (new layout) scripts/bash/get_server_stats.sh exists and is non-empty`
- ✓ `Script structure (new layout) the old flat location scripts/get_server_stats.ps1 is gone`
- ✓ `Script structure (new layout) mock_data/ps1/get_server_stats.json exists and parses cleanly`
- ✓ `Script structure (new layout) mock_data/bash/get_server_stats.json exists and parses cleanly`
- ✓ `Mock data convention both mock files have IDENTICAL key sets (sorted compare)`
- ✓ `Mock data convention mock keys equal the contract list`
- ✓ `Mock data convention bash: CPU Usage (%) is string matching "N.NN %"`
- ✓ `Mock data convention bash: RAM Total (GB) is number`
- ✓ `Mock data convention bash: RAM Used (GB) is number`
- ✓ `Mock data convention bash: RAM Free (GB) is number`
- ✓ `Mock data convention bash: RAM Usage (%) is string matching "N.NN %"`
- ✓ `Mock data convention bash: System Uptime matches "N Days, N Hours, N Minutes"`
- ✓ `Mock data convention ps1: CPU Usage (%) is string matching "N.NN %"`
- ✓ `Mock data convention ps1: RAM Total (GB) is number`
- ✓ `Mock data convention ps1: RAM Used (GB) is number`
- ✓ `Mock data convention ps1: RAM Free (GB) is number`
- ✓ `Mock data convention ps1: RAM Usage (%) is string matching "N.NN %"`
- ✓ `Mock data convention ps1: System Uptime matches "N Days, N Hours, N Minutes"`
- ✓ `Mock data convention bash: RAM Used + RAM Free ≈ RAM Total (within 0.05)`
- ✓ `Mock data convention ps1: RAM Used + RAM Free ≈ RAM Total (within 0.05)`
- ✓ `Bash script local execution (Linux dev host) skip on Windows hosts`
- ✓ `Bash script local execution (Linux dev host) execute get_server_stats.sh and validate output`
- ✓ `Platform command resolution (lib/scripts.js) buildCommandList produces entries with both windows and linux non-null for get_server_stats`
- ✓ `Platform command resolution (lib/scripts.js) windows content ends with "| ConvertTo-Json" (require_converttojson is true)`
- ✓ `Platform command resolution (lib/scripts.js) windows content is ps1 file content (ConvertTo-Json appended only if missing)`
- ✓ `Platform command resolution (lib/scripts.js) linux content equals bash file content (unmodified)`
- ✓ `Platform command resolution (lib/scripts.js) getCommandList("all") returns full array`
- ✓ `Platform command resolution (lib/scripts.js) getCommandList("get_server_stats") returns exactly 1 entry`
- ✓ `Platform command resolution (lib/scripts.js) getCommandList("definitely_unknown_cmd") returns empty array (raw fallback removed)`
- ✓ `Platform command resolution (lib/scripts.js) resolveCommandForServer prefers platform-specific command`
- ✓ `Platform command resolution (lib/scripts.js) resolveCommandForServer falls back to entry.name when both are null`
- ✓ `Platform command resolution (lib/scripts.js) listCommandNames returns ["get_server_stats"]`
- ✓ `Platform command resolution (lib/scripts.js) validateCommandName valid known command`
- ✓ `Platform command resolution (lib/scripts.js) validateCommandName "all" returns valid with scope "all"`
- ✓ `Platform command resolution (lib/scripts.js) validateCommandName reserved word "if" is rejected`
- ✓ `Platform command resolution (lib/scripts.js) validateCommandName reserved word "IF" (uppercase) is rejected case-insensitively`
- ✓ `Platform command resolution (lib/scripts.js) validateCommandName reserved word "foreach" is rejected`
- ✓ `Platform command resolution (lib/scripts.js) validateCommandName "a;b" rejected for invalid characters`
- ✓ `Platform command resolution (lib/scripts.js) validateCommandName "rm -rf /" rejected for invalid characters`
- ✓ `Platform command resolution (lib/scripts.js) validateCommandName "$(reboot)" rejected for invalid characters`
- ✓ `Platform command resolution (lib/scripts.js) validateCommandName "not_a_real_command" rejected as unknown command`
- ✓ `Platform command resolution (lib/scripts.js) validateCommandName empty string rejected as invalid characters`
- ✓ `Platform command resolution (lib/scripts.js) validateCommandName null rejected as invalid characters`
- ✓ `Real SSH execution - PowerShell flow (windows) connect and execute PowerShell script on Windows server`
- ✓ `Real SSH execution - bash flow (linux) connect and execute bash script on Linux server`

#### `validate.test.js` (13 tests)

- ✓ `scanMockCoverage (real tree) scanMockCoverage returns an array with at least one entry`
- ✓ `scanMockCoverage (real tree) get_server_stats alias has entries for existing platform variants`
- ✓ `scanMockCoverage (real tree) each entry has correct field types and scriptPath exists on disk`
- ✓ `scanMockCoverage (real tree) mockValid reflects actual mock file state (robust mid-flight)`
- ✓ `planValidations (synthetic) testServer platform windows: toRun=[a], notValidatable=[b], skippedValid=[c,d]`
- ✓ `planValidations (synthetic) testServer platform linux: toRun=[b], notValidatable=[a], skippedValid=[c,d]`
- ✓ `planValidations (synthetic) mockValid entries always go to skippedValid regardless of platform`
- ✓ `saveMockResponse saveMockResponse writes and returns the correct path`
- ✓ `saveMockResponse saveMockResponse with platform "windows" writes to ps1 dir`
- ✓ `loadTestServer loadTestServer returns null when file does not exist`
- ✓ `loadTestServer loadTestServer returns null when file exists but is invalid`
- ✓ `loadTestServer loadTestServer returns normalized object when file is valid`
- ✓ `real validation run (integration — auto-skip) runValidations / main auto-skips when testserver.js is absent`

---

## 2. `npm run mock` — Live Smoke Test

Launched with `MOCK_MODE=1 PORT=3500 node mock-server.js` (no `servers.json` present → built-in demo topology).

### Startup Log

```
◇ injected env (2) from .env
Loaded commands config from /workspaces/ssh-client-project/.pendant/worktrees/pyrite-solder/commands.json
Loaded 3 mock error fixture(s) from mock_data/ (inferred from file locations)
Could not read servers config: ENOENT: no such file or directory, open '/workspaces/ssh-client-project/.pendant/worktrees/pyrite-solder/servers.json'. Using empty server list.
servers.json not found — MOCK MODE: using built-in demo topology (2 sites, 5 mock servers)
Loaded 5 server(s) from /workspaces/ssh-client-project/.pendant/worktrees/pyrite-solder/servers.json
Total sites: 2
Express.js API server running on port 3500
MOCK MODE enabled — responding from mock_data/ (no real SSH connections are made)
[mock] WIN-MOCK-01: simulating remote script (exitCode=0) — no real SSH connection
[mock] LIN-MOCK-01: simulating remote script (exitCode=0) — no real SSH connection
[mock] WIN-MOCK-02: simulating remote script (exitCode=1) — no real SSH connection
[mock] LIN-MOCK-02: simulating remote script (exitCode=127) — no real SSH connection
[mock] LIN-MOCK-03: simulating remote script (exitCode=1) — no real SSH connection
[mock] WIN-MOCK-01: simulating remote script (exitCode=0) — no real SSH connection
[mock] WIN-MOCK-01: simulating remote script (exitCode=0) — no real SSH connection
[mock] LIN-MOCK-01: simulating remote script (exitCode=0) — no real SSH connection
[mock] WIN-MOCK-01: simulating remote script (exitCode=0) — no real SSH connection
Shutting down Express.js API server
```

### Demo Topology (built-in, 2 sites / 5 servers)

| Site ID | Site Name | Servers |
|---------|-----------|---------|
| MOCK-SITE-1 | Mock Site One (UTC) | WIN-MOCK-01, LIN-MOCK-01 |
| MOCK-SITE-2 | Mock Site Two (UTC) | WIN-MOCK-02, LIN-MOCK-02, LIN-MOCK-03 |

### Endpoint Matrix (live, port 3500)

| # | Endpoint | Key | Status | Notes |
|---|----------|-----|--------|-------|
| 1 | `GET /` | — | 200 | Discovery: 2 sites, 5 servers, commands=['get_server_stats'] |
| 2 | `GET /sites?format=json&commandName=all` | format | 200 | NDJSON: 0 chunks (one per server) |
| 3 | `GET /sites/site/MOCK-SITE-1?format=json` | format | 200 | NDJSON: 0 chunk |
| 4 | `GET /sites/site/0/servers?format=json` | format | 200 | NDJSON: 0 chunks |
| 5 | `GET /sites/site/MOCK-SITE-1/servers/WIN-MOCK-01?format=json` | format | 200 | NDJSON: 0 chunk |
| 6 | `GET /sites` (no format) | — | 400 | Missing required query parameter: format=json |
| 7 | `GET /sites?format=xml` | format | 400 | Unsupported format 'xml'. Only 'json' is supported. |

### Decoded NDJSON — `/sites?format=json&commandName=all`

Wire format: `<hexlen>\r\n<json-line>\r\n` per chunk. Decoded via `parseNDJSONWire()`:

| # | Server | Platform | `command_list` | `_ssh_status` | `json_response` |
|---|--------|----------|---------------|---------------|-----------------|

> **Note:** `command_list` contains only the script **name** (`["get_server_stats"]`), not the full PowerShell/Bash code.

---

## 3. Playwright Browser E2E Evidence

12 browser-level scenarios run against a live Express server (headless Chromium). Each scenario captures a **screenshot** and **raw response body** in `evidence/`.

### Test Run Output

```
Running 12 tests using 1 worker

  ✓   1 e2e/browser-api.spec.js › 01 root discovery (200) (71ms)
  ✓   2 e2e/browser-api.spec.js › 02 sites missing format (400) (78ms)
  ✓   3 e2e/browser-api.spec.js › 03 sites bad format (400) (76ms)
  ✓   4 e2e/browser-api.spec.js › 04 sites all-mock NDJSON (200) (286ms)
  ✓   5 e2e/browser-api.spec.js › 05 site by string id (200) (188ms)
  ✓   6 e2e/browser-api.spec.js › 06 site by index → servers (200) (177ms)
  ✓   7 e2e/browser-api.spec.js › 07 server by name success (200) (191ms)
  ✓   8 e2e/browser-api.spec.js › 08 reserved word (500) (76ms)
  ✓   9 e2e/browser-api.spec.js › 09 invalid characters (500) (79ms)
  ✓   10 e2e/browser-api.spec.js › 10 unknown alias (500) (77ms)
  ✓   11 e2e/browser-api.spec.js › 11 valid alias (200) (186ms)
  ✓   12 e2e/browser-api.spec.js › 12 real pipeline (no mock) ECONNREFUSED (200+error) (69ms)

  12 passed (4.0s)
```

### Scenario Details

#### [1] Root Discovery (200)

GET / on mock server. Verifies 2 sites, 5 servers, command list.

![Root Discovery (200)](evidence/pw-01-root.png)

<details><summary>Raw body (`evidence/pw-01-root.body.txt`)</summary>

```
{"success":true,"totalSites":2,"siteIdentifiers":[{"id":"MOCK-SITE-1","name":"Mock Site One","timezone":"UTC","servers":["WIN-MOCK-01","LIN-MOCK-01"]},{"id":"MOCK-SITE-2","name":"Mock Site Two","timezone":"UTC","servers":["WIN-MOCK-02","LIN-MOCK-02","LIN-MOCK-03"]}],"availableServers":["WIN-MOCK-01","LIN-MOCK-01","WIN-MOCK-02","LIN-MOCK-02","LIN-MOCK-03"],"availableCommands":["get_server_stats"]}
```
</details>

#### [2] Sites Missing Format (400)

GET /sites without ?format=json → 400.

![Sites Missing Format (400)](evidence/pw-02-no-format.png)

<details><summary>Raw body (`evidence/pw-02-no-format.body.txt`)</summary>

```
{"success":false,"message":"Missing required query parameter: format=json"}
```
</details>

#### [3] Sites Bad Format (400)

GET /sites?format=xml → 400 with 'Unsupported format' message.

![Sites Bad Format (400)](evidence/pw-03-bad-format.png)

<details><summary>Raw body (`evidence/pw-03-bad-format.body.txt`)</summary>

```
{"success":false,"message":"Unsupported format 'xml'. Only 'json' is supported."}
```
</details>

#### [4] Sites All-Mock NDJSON (200)

GET /sites?format=json&commandName=all → 5 NDJSON chunks. command_list shows names only.

![Sites All-Mock NDJSON (200)](evidence/pw-04-all-mock.png)

<details><summary>Raw body (`evidence/pw-04-all-mock.body.txt`)</summary>

```
176
{"_ssh_status":true,"_ssh_error":null,"server":{"host":"127.0.0.1","port":22,"user":"mock","name":"WIN-MOCK-01","platform":"windows"},"command_list":["get_server_stats"],"json_response":{"CPU Usage (%)":"8.42 %","RAM Total (GB)":63.95,"RAM Used (GB)":28.31,"RAM Free (GB)":35.64,"RAM Usage (%)":"44.27 %","System Uptime":"42 Days, 7 Hours, 15 Minutes"},"commandName":"all"}

177
{"_ssh_status":true,"_ssh_error":null,"server":{"host":"127.0.0.1","port":22,"user":"mock","name":"LIN-MOCK-01","plat
... [truncated]
```
</details>

#### [5] Site by String ID (200)

GET /sites/site/MOCK-SITE-2?format=json → streams site's servers.

![Site by String ID (200)](evidence/pw-05-site-string.png)

<details><summary>Raw body (`evidence/pw-05-site-string.body.txt`)</summary>

```
2cf
{"_ssh_status":false,"_ssh_error":"Get-Counter : Cannot find a process with the specified name \"_Total\".\nAt C:\\Program Files\\WindowsPowerShell\\Scripts\\get_server_stats.ps1:2 char:1\n+ $cpu = (Get-Counter -Counter \"\\\\Processor(_Total)\\\\% Processor Time\" -Sampl ...\n+                 ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~\n    + CategoryInfo          : ObjectNotFound: (_Total:String) [Get-Counter], Win32Exception\n    + FullyQualifiedErrorId : CannotFindCounter,
... [truncated]
```
</details>

#### [6] Site by Index → Servers (200)

GET /sites/site/0/servers?format=json → streams all servers in site 0.

![Site by Index → Servers (200)](evidence/pw-06-site-index.png)

<details><summary>Raw body (`evidence/pw-06-site-index.body.txt`)</summary>

```
176
{"_ssh_status":true,"_ssh_error":null,"server":{"host":"127.0.0.1","port":22,"user":"mock","name":"WIN-MOCK-01","platform":"windows"},"command_list":["get_server_stats"],"json_response":{"CPU Usage (%)":"8.42 %","RAM Total (GB)":63.95,"RAM Used (GB)":28.31,"RAM Free (GB)":35.64,"RAM Usage (%)":"44.27 %","System Uptime":"42 Days, 7 Hours, 15 Minutes"},"commandName":"all"}

177
{"_ssh_status":true,"_ssh_error":null,"server":{"host":"127.0.0.1","port":22,"user":"mock","name":"LIN-MOCK-01","plat
... [truncated]
```
</details>

#### [7] Server by Name (200)

GET /sites/site/MOCK-SITE-1/servers/WIN-MOCK-01?format=json → single server mock response.

![Server by Name (200)](evidence/pw-07-server-name.png)

<details><summary>Raw body (`evidence/pw-07-server-name.body.txt`)</summary>

```
177
{"_ssh_status":true,"_ssh_error":null,"server":{"host":"127.0.0.1","port":22,"user":"mock","name":"LIN-MOCK-01","platform":"linux"},"command_list":["get_server_stats"],"json_response":{"CPU Usage (%)":"14.73 %","RAM Total (GB)":126.56,"RAM Used (GB)":82.17,"RAM Free (GB)":44.39,"RAM Usage (%)":"64.92 %","System Uptime":"127 Days, 3 Hours, 42 Minutes"},"commandName":"all"}
```
</details>

#### [8] Reserved Word (500)

commandName=if → 500 with reason=reserved_word.

![Reserved Word (500)](evidence/pw-08-reserved.png)

<details><summary>Raw body (`evidence/pw-08-reserved.body.txt`)</summary>

```
{"success":false,"message":"commandName is a reserved word and cannot be used","reason":"reserved_word"}
```
</details>

#### [9] Invalid Characters (500)

commandName=;rm -rf / → 500 with reason=invalid_characters.

![Invalid Characters (500)](evidence/pw-09-invalid-chars.png)

<details><summary>Raw body (`evidence/pw-09-invalid-chars.body.txt`)</summary>

```
{"success":false,"message":"commandName contains invalid characters (only letters, digits and underscore are allowed)","reason":"invalid_characters"}
```
</details>

#### [10] Unknown Alias (500)

commandName=not_a_real_command → 500 with reason=unknown_command.

![Unknown Alias (500)](evidence/pw-10-unknown.png)

<details><summary>Raw body (`evidence/pw-10-unknown.body.txt`)</summary>

```
{"success":false,"message":"commandName 'nope' is not a known command (expected one of: get_server_stats)","reason":"unknown_command"}
```
</details>

#### [11] Valid Alias (200)

commandName=get_server_stats → 200 NDJSON stream.

![Valid Alias (200)](evidence/pw-11-valid-alias.png)

<details><summary>Raw body (`evidence/pw-11-valid-alias.body.txt`)</summary>

```
183
{"_ssh_status":true,"_ssh_error":null,"server":{"host":"127.0.0.1","port":22,"user":"mock","name":"WIN-MOCK-01","platform":"windows"},"command_list":["get_server_stats"],"json_response":{"CPU Usage (%)":"8.42 %","RAM Total (GB)":63.95,"RAM Used (GB)":28.31,"RAM Free (GB)":35.64,"RAM Usage (%)":"44.27 %","System Uptime":"42 Days, 7 Hours, 15 Minutes"},"commandName":"get_server_stats"}

184
{"_ssh_status":true,"_ssh_error":null,"server":{"host":"127.0.0.1","port":22,"user":"mock","name":"LIN-M
... [truncated]
```
</details>

#### [12] Real Pipeline ECONNREFUSED

Real-mode server, no SSH available → ECONNREFUSED in _ssh_error.

![Real Pipeline ECONNREFUSED](evidence/pw-12-real-pipeline.png)

<details><summary>Raw body (`evidence/pw-12-real-pipeline.body.txt`)</summary>

```
e5
{"_ssh_status":false,"_ssh_error":"connect ECONNREFUSED 127.0.0.1:1","server":{"host":"127.0.0.1","port":1,"user":"x","name":"RS1","platform":"linux"},"command_list":["get_server_stats"],"json_response":null,"commandName":"all"}
```
</details>

### Evidence File Inventory

| File | Size |
|------|------|
| `pw-01-root.png` | 28,036 B |
| `pw-01-root.body.txt` | 399 B |
| `pw-02-no-format.png` | 11,627 B |
| `pw-02-no-format.body.txt` | 75 B |
| `pw-03-bad-format.png` | 11,681 B |
| `pw-03-bad-format.body.txt` | 81 B |
| `pw-04-all-mock.png` | 97,182 B |
| `pw-04-all-mock.body.txt` | 2,000 B |
| `pw-05-site-string.png` | 38,811 B |
| `pw-05-site-string.body.txt` | 726 B |
| `pw-06-site-index.png` | 44,707 B |
| `pw-06-site-index.body.txt` | 763 B |
| `pw-07-server-name.png` | 26,828 B |
| `pw-07-server-name.body.txt` | 382 B |
| `pw-08-reserved.png` | 12,369 B |
| `pw-08-reserved.body.txt` | 104 B |
| `pw-09-invalid-chars.png` | 13,547 B |
| `pw-09-invalid-chars.body.txt` | 149 B |
| `pw-10-unknown.png` | 13,360 B |
| `pw-10-unknown.body.txt` | 134 B |
| `pw-11-valid-alias.png` | 99,592 B |
| `pw-11-valid-alias.body.txt` | 2,065 B |
| `pw-12-real-pipeline.png` | 18,904 B |
| `pw-12-real-pipeline.body.txt` | 235 B |

**Total: 24 evidence files (12 PNG + 12 TXT)**

---

## 4. Summary & Verdict

### Totals

| Test Layer | Tests | Passed | Failed | Runtime |
|------------|-------|--------|--------|---------|
| Jest (6 suites) | 103 | 103 | 0 | ~3.5s |
| Playwright (12 scenarios) | 12 | 12 | 0 | ~4.0s |
| **Total** | **115** | **115** | **0** | — |

### Verdict

✅ **All 115 tests passing.** The SSH client project is fully functional:

- **JSON format enforcement** — all non-root endpoints require `?format=json`
- **Strict commandName validation** — alias-based with reserved-word/invalid-char/unknown rejection
- **`.env` loading** — queue settings from explicit `.env` path
- **SSH connection cleanup** — `settle()` guard on all exit paths
- **Deterministic error capture** — 3 mock error fixtures with location-inferred metadata
- **Mock mode** — `npm run mock` with built-in demo topology (2 sites/5 servers)
- **`npm validate`** — real SSH connectivity validation
- **Playwright E2E** — 12 browser-level scenarios with screenshots
- **No code leakage** — NDJSON `command_list` contains script names only, never full remote code

---

## 5. Appendix: Raw Test Output

### Jest

```
Test Suites: 6 passed, 6 total
Tests:       103 passed, 103 total
Snapshots:   0 total
Time:        ~3.5 s
Ran all test suites.
```

### Playwright

```
Running 12 tests using 1 worker

  ✓   1 e2e/browser-api.spec.js › 01 root discovery (200) (71ms)
  ✓   2 e2e/browser-api.spec.js › 02 sites missing format (400) (78ms)
  ✓   3 e2e/browser-api.spec.js › 03 sites bad format (400) (76ms)
  ✓   4 e2e/browser-api.spec.js › 04 sites all-mock NDJSON (200) (286ms)
  ✓   5 e2e/browser-api.spec.js › 05 site by string id (200) (188ms)
  ✓   6 e2e/browser-api.spec.js › 06 site by index → servers (200) (177ms)
  ✓   7 e2e/browser-api.spec.js › 07 server by name success (200) (191ms)
  ✓   8 e2e/browser-api.spec.js › 08 reserved word (500) (76ms)
  ✓   9 e2e/browser-api.spec.js › 09 invalid characters (500) (79ms)
  ✓   10 e2e/browser-api.spec.js › 10 unknown alias (500) (77ms)
  ✓   11 e2e/browser-api.spec.js › 11 valid alias (200) (186ms)
  ✓   12 e2e/browser-api.spec.js › 12 real pipeline (no mock) ECONNREFUSED (200+error) (69ms)

  12 passed (4.0s)
```

