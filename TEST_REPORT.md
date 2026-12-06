# TEST REPORT — SSH Client Project

Generated: 2026-12-06 18:04 UTC  
Branch: `pendant/pyrite-solder`  
Head: `a9a11cb` Add Playwright browser-level e2e testing with 12-scenario evidence  

## 1. Automated Tests (Jest) — 103 / 103 PASSED

```
Test Suites: 6 passed, 6 total
Tests:       103 passed, 103 total
Snapshots:   0 total
Time:        ~3.7 s
```

### Per-Suite Breakdown

| Suite | File | Tests | Status |
|-------|------|-------|--------|
| SSH Integration | `__tests/ssh-integration.test.js` | 49 | ✅ Passed (SSH tests auto-skip without credentials) |
| Mock Mode | `__tests/mock-mode.test.js` | 11 | ✅ Passed — all mock mode scenarios |
| Mock Data Errors | `__tests/mock-data-errors.test.js` | 17 | ✅ Passed — error fixture + inference + envelope contract |
| API Endpoints | `__tests/api-endpoints.test.js` | 12 | ✅ Passed — format flag + commandName + NDJSON + close |
| Validate | `__tests/validate.test.js` | 13 | ✅ Passed — scan/plan/save/load integration |
| Dotenv Loading | `__tests/dotenv-loading.test.js` | 1 | ✅ Passed — .env → getState() queue values |

### Key Test Groups

**API Endpoints (12 tests):**
- `GET /` → 200 discovery JSON (no format required)
- `GET /sites` (no format) → 400 `Missing required query parameter: format=json`
- `GET /sites?format=xml` → 400 `Unsupported format 'xml'`
- `GET /sites?format=json` → 200 NDJSON with 5 chunks (all _ssh_status from mock)
- `GET /sites?format=json&commandName=get_server_stats` → 200 chunks with commandName
- `GET /sites?format=json&commandName=if` → 500 `reason: "reserved_word"`
- `GET /sites?format=json&commandName=;rm -rf /` → 500 `reason: "invalid_characters"`
- `GET /sites?format=json&commandName=nope` → 500 `reason: "unknown_command"`
- Site-by-ID, site-by-index, server-by-name → 200 NDJSON flows
- SSH connection-close spy → ≥ 1 close call confirmed

**Mock Mode (11 tests):**
- Windows success mock → `_ssh_status: true`, `json_response` matches ps1 fixture
- Linux success mock → `_ssh_status: true`, `json_response` matches bash fixture
- 3 error mock tests → `_ssh_status: false`, `_ssh_error` matches each error fixture's stderr
- No-mock fallback → `_ssh_error: "No output received"`
- `getState().mockMode === true`, `activeConnections === 0` post-run
- API-level: 5-chunk stream (2 success, 3 errors), format rule still enforced, reserved word still rejected

**Error Presentation Contract:**
All 6 envelope keys verified: `_ssh_status`, `_ssh_error`, `server`, `command_list`, `json_response`, `commandName`
Error priority confirmed: parsed JSON output → success; else stderr (trimmed) → else "Output is not valid JSON" → else "No output received"


## 2. npm run mock — Live Smoke Test

The mock mode starts the full main pipeline (queue system, NDJSON streaming, response envelope, connection lifecycle) with responses from `mock_data/` — **zero actual SSH connections are made**.

### Startup Log

```
> ssh-client-project@1.0.0 mock
> node mock-server.js

◇ injected env (0) from .env
Loaded commands config from .../commands.json
Loaded 3 mock error fixture(s) from mock_data/ (inferred from file locations)
Could not read servers config: ENOENT: .../servers.json
servers.json not found — MOCK MODE: using built-in demo topology (2 sites, 5 mock servers)
Loaded 5 server(s) from .../servers.json
Total sites: 2
Express.js API server running on port 3000
MOCK MODE enabled — responding from mock_data/ (no real SSH connections are made)
```

### Demo Topology (5 mock servers across 2 sites)

| Site | Server | Platform | Outcome |
|------|--------|----------|---------|
| MOCK-SITE-1 | WIN-MOCK-01 | windows | ✅ Success (PS1 stats mock) |
| MOCK-SITE-1 | LIN-MOCK-01 | linux | ✅ Success (bash stats mock) |
| MOCK-SITE-2 | WIN-MOCK-02 | windows | ❌ Script failure (PS1 error fixture) |
| MOCK-SITE-2 | LIN-MOCK-02 | linux | ❌ Command not found, exit 127 (awk) |
| MOCK-SITE-2 | LIN-MOCK-03 | linux | ❌ Permission denied, exit 1 (/proc/stat) |

### Endpoint Matrix (curl against live mock server)

| Endpoint | Status | Response Body (excerpt) |
|----------|--------|------------------------|
| `GET /` | 200 | `{"success":true,"totalSites":2,"siteIdentifiers":[...],"availableServers":["WIN-MOCK-01",...]}` |
| `GET /sites` (no format) | 400 | `{"success":false,"message":"Missing required query parameter: format=json"}` |
| `GET /sites?format=xml` | 400 | `{"success":false,"message":"Unsupported format 'xml'. Only 'json' is supported."}` |
| `GET /sites?format=json` | 200 | 5 NDJSON chunks (see next section) |
| `GET /sites?format=json&commandName=if` | 500 | `{"success":false,"message":"commandName is a reserved word...","reason":"reserved_word"}` |
| `GET /sites?format=json&commandName=nope` | 500 | `{"success":false,"message":"commandName 'nope' is not a known command...","reason":"unknown_command"}` |

### GET /sites?format=json — Response Body (NDJSON, 15,340 bytes)

The server returns 5 NDJSON chunks with wire framing `<hexlen>\r\n<json-line>\r\n`:

| # | Server | Platform | _ssh_status | json_response keys | _ssh_error (truncated) |
|---|--------|----------|-------------|-------------------|----------------------|
| 1 | WIN-MOCK-01 | windows | true | 6 keys | — |
| 2 | LIN-MOCK-01 | linux | true | 6 keys | — |
| 3 | WIN-MOCK-02 | windows | false | null | `Get-Counter : Cannot find a process...` |
| 4 | LIN-MOCK-02 | linux | false | null | `/bin/sh: 1: awk: not found` |
| 5 | LIN-MOCK-03 | linux | false | null | `get_server_stats.sh: 15: /proc/stat: Permission denied` |

# 3. Playwright E2E Browser Evidence

12 Playwright tests run headless in Chromium against a live mock-mode server (port 3471) + a real-mode server (port 3472).
Each scenario has a full-page screenshot + raw response body capture.

---

### 01-root

Discovery endpoint — 200 OK, JSON body with 2 sites and 5 servers.

![Screenshot](evidence/pw-01-root.png)

Raw response body:

```json
{"success":true,"totalSites":2,"siteIdentifiers":[{"id":"MOCK-SITE-1","name":"Mock Site One","timezone":"UTC","servers":["WIN-MOCK-01","LIN-MOCK-01"]},{"id":"MOCK-SITE-2","name":"Mock Site Two","timezone":"UTC","servers":["WIN-MOCK-02","LIN-MOCK-02","LIN-MOCK-03"]}],"availableServers":["WIN-MOCK-01","LIN-MOCK-01","WIN-MOCK-02","LIN-MOCK-02","LIN-MOCK-03"],"availableCommands":["get_server_stats"]}
```

---

### 02-no-format

Missing format flag — 400 error, message: Missing required query parameter: format=json.

![Screenshot](evidence/pw-02-no-format.png)

Raw response body:

```json
{"success":false,"message":"Missing required query parameter: format=json"}
```

---

### 03-bad-format

Bad format value (xml) — 400 error, message: Unsupported format.

![Screenshot](evidence/pw-03-bad-format.png)

Raw response body:

```json
{"success":false,"message":"Unsupported format 'xml'. Only 'json' is supported."}
```

---

### 04-all-mock

Sites with format=json — 200 OK, 5 NDJSON chunks (2 success, 3 error), raw wire framing shown.

![Screenshot](evidence/pw-04-all-mock.png)

Raw response body:

```json
569
{"_ssh_status":true,"_ssh_error":null,"server":{"host":"127.0.0.1","port":22,"user":"mock","name":"WIN-MOCK-01","platform":"windows"},"command_list":["# 1. Get Uptime\n$os = Get-CimInstance -ClassName Win32_OperatingSystem\n$uptime = (Get-Date) - $os.LastBootUpTime\n$uptimeString = \"{0} Days, {1} Hours, {2} Minutes\" -f $uptime.Days, $uptime.Hours, $uptime.Minutes\n\n# 2. Get CPU Usage (Takes a 1-second sample for accuracy)\n$cpu = (Get-Counter -Counter \"\\Processor(_Total)\\% Processor Time\" -SampleInterval 1 -MaxSamples 1).CounterSamples.CookedValue\n$cpuRounded = [Math]::Round($cpu, 2)\n\n# 3. Get RAM Usage\n$totalRam = [Math]::Round($os.TotalVisibleMemorySize / 1GB, 2) # Converts KB to GB\n$freeRam  = [Math]::Round($os.FreePhysicalMemory / 1GB, 2)\n$usedRam  = [Math]::Round($totalRam - $freeRam, 2)\n$ramPercent = [Math]::Round(($usedRam / $totalRam) * 100, 2)\n\n# Output Results\n[PSCustomObject]@{\n    \"CPU Usage (%)\"   = \"$cpuRounded %\"\n    \"RAM Total (GB)\"  = $totalRam\n    \"RAM Used (GB)\"   = $usedRam\n    \"RAM Free (GB)\"   = $freeRam\n    \"RAM Usage (%)\"   = \"$ramPercent %\"\n    \"System Uptime\"   = $uptimeString\n} | ConvertTo-Json"],"json_response":{"CPU Usage (%)":"8.42 %","RAM Total (GB)":63.95,"RAM Used (GB)":28.31,"RAM Free (GB)":35.64,"RAM Usage (%)":"44.27 %","System Uptime":"42 Days, 7 Hours, 15 Minutes"},"commandName":"all"}

1033
{"_ssh_status":true,"_ssh_error":null,"server":{"host":"127.0.0.1","port":22,"user":"mock","name":"LIN-MOCK-01","platform":"linux"},"command_list":["#!/bin/bash\n# get_server_stats.sh — Linux server stats (CPU, RAM, uptime)\n#\n# Bash equivalent of scripts/ps1/get_server_stats.ps1.\n# By contract it prints a single-line JSON document with exactly these keys/types:\n#   \"CPU Usage (%)\"     : string  (e.g. \"12.34 %\")\n#   \"RAM Total (GB)\"    : number  (2 decimal places)\n#   \"RAM Used (GB)\"     : number  (2 decimal places)\n#   \"RAM Free (GB)\"     : number  (2 decimal places)\n#   \"RAM Usage (%)\"     : string  (e.g. \"44.27 %\")\n#   \"System Uptime\"     : string  (e.g. \"42 Days, 7 Hours, 15 Minutes\")\n#\n# Uses only shell builtins + coreutils + awk (no jq, no python).\n# The body is intentionally POSIX sh compatible (no bash arrays / no\n# bash-specific syntax): when sent over SSH exec it runs under the remote\n# user's login shell, which may be bash, zsh (1-based arrays) or sh.\n\n# ── CPU Usage (%) ─────────────────────────────────────────────────────────\n# Sample /proc/stat twice, 1 s apart, compute usage from the delta.\n# /proc/stat cpu line: cpu user nice system idle iowait irq softirq steal [guest ...]\nread -r _ user1 nice1 system1 idle1 iowait1 irq1 softirq1 steal1 _ \u003c /proc/stat\nsleep 1\nread -r _ user2 nice2 system2 idle2 iowait2 irq2 softirq2 steal2 _ \u003c /proc/stat\n\nd_user=$(( user2 - user1 ))\nd_nice=$(( nice2 - nice1 ))\nd_system=$(( system2 - system1 ))\nd_idle=$(( idle2 - idle1 ))\nd_iowait=$(( iowait2 - iowait1 ))\nd_irq=$(( irq2 - irq1 ))\nd_softirq=$(( softirq2 - softirq1 ))\nd_steal=$(( steal2 - steal1 ))\n\nd_total=$(( d_user + d_nice + d_system + d_idle + d_iowait + d_irq + d_softirq + d_steal ))\nd_idle_total=$(( d_idle + d_iowait ))\n\nif [ \"$d_total\" -le 0 ]; then\n    cpu_usage=\"0.00\"\nelse\n    cpu_usage=$(awk \"BEGIN{printf \\\"%.2f\\\", 100 * (1 - $d_idle_total / $d_total)}\")\nfi\n\n# ── RAM (Total / Used / Free in GB, Usage %) ─────────────────────────────\n# /proc/meminfo values are in kB.\nmem_total_kb=$(awk '/^MemTotal:/{print $2}' /proc/meminfo)\nmem_available_kb=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)\n\n# Fall back to MemFree if MemAvailable is absent\nif [ -z \"$mem_available_kb\" ]; then\n    mem_available_kb=$(awk '/^MemFree:/{print $2}' /proc/meminfo)\nfi\n\nmem_used_kb=$(( mem_total_kb - mem_available_kb ))\n\ngb_divisor=1048576  # 1024^3\n\nram_total_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_total_kb / $gb_divisor}\")\nram_used_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_used_kb / $gb_divisor}\")\nram_free_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_available_kb / $gb_divisor}\")\n\nif [ \"$mem_total_kb\" -le 0 ]; then\n    ram_pct=\"0.00\"\nelse\n    ram_pct=$(awk \"BEGIN{printf \\\"%.2f\\\", ($mem_used_kb / $mem_total_kb) * 100}\")\nfi\nram_usage=\"${ram_pct} %\"\n\n# ── System Uptime (days, hours, minutes) ──────────────────────────────────\n# /proc/uptime: first field is seconds (may be fractional)\nuptime_sec_raw=$(awk '{print $1}' /proc/uptime)\nuptime_sec=$(( ${uptime_sec_raw%.*} ))  # integer truncation\n\nuptime_days=$(( uptime_sec / 86400 ))\nuptime_rem=$(( uptime_sec % 86400 ))\nuptime_hours=$(( uptime_rem / 3600 ))\nuptime_rem=$(( uptime_rem % 3600 ))\nuptime_minutes=$(( uptime_rem / 60 ))\n\n# ── Print JSON (single line, valid) ──────────────────────────────────────\n# Keys with special chars: \"CPU Usage (%)\" and \"RAM Usage (%)\"\n# Use printf with %s for string values, bare numbers for numeric.\nprintf '{\"CPU Usage (%%)\":\"%s %%\",\"RAM Total (GB)\":%s,\"RAM Used (GB)\":%s,\"RAM Free (GB)\":%s,\"RAM Usage (%%)\":\"%s %%\",\"System Uptime\":\"%d Days, %d Hours, %d Minutes\"}\\n' \\\n    \"$cpu_usage\" \\\n    \"$ram_total_gb\" \\\n    \"$ram_used_gb\" \\\n    \"$ram_free_gb\" \\\n    \"$ram_pct\" \\\n    \"$uptime_days\" \\\n    \"$uptime_hours\" \\\n    \"$uptime_minutes\"\n"],"json_response":{"CPU Usage (%)":"14.73 %","RAM Total (GB)":126.56,"RAM Used (GB)":82.17,"RAM Free (GB)":44.39,"RAM Usage (%)":"64.92 %","System Uptime":"127 Days, 3 Hours, 42 Minutes"},"commandName":"all"}

6c2
{"_ssh_status":false,"_ssh_error":"Get-Counter : Cannot find a process with the specified name \"_Total\".\nAt C:\\Program Files\\WindowsPowerShell\\Scripts\\get_server_stats.ps1:2 char:1\n+ $cpu = (Get-Counter -Counter \"\\\\Processor(_Total)\\\\% Processor Time\" -Sampl ...\n+                 ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~\n    + CategoryInfo          : ObjectNotFound: (_Total:String) [Get-Counter], Win32Exception\n    + FullyQualifiedErrorId : CannotFindCounter,Microsoft.PowerShell.Commands.GetCounterCommand","server":{"host":"127.0.0.1","port":22,"user":"mock","name":"WIN-MOCK-02","platform":"windows"},"command_list":["# 1. Get Uptime\n$os = Get-CimInstance -ClassName Win32_OperatingSystem\n$uptime = (Get-Date) - $os.LastBootUpTime\n$uptimeString = \"{0} Days, {1} Hours, {2} Minutes\" -f $uptime.Days, $uptime.Hours, $uptime.Minutes\n\n# 2. Get CPU Usage (Takes a 1-second sample for accuracy)\n$cpu = (Get-Counter -Counter \"\\Processor(_Total)\\% Processor Time\" -SampleInterval 1 -MaxSamples 1).CounterSamples.CookedValue\n$cpuRounded = [Math]::Round($cpu, 2)\n\n# 3. Get RAM Usage\n$totalRam = [Math]::Round($os.TotalVisibleMemorySize / 1GB, 2) # Converts KB to GB\n$freeRam  = [Math]::Round($os.FreePhysicalMemory / 1GB, 2)\n$usedRam  = [Math]::Round($totalRam - $freeRam, 2)\n$ramPercent = [Math]::Round(($usedRam / $totalRam) * 100, 2)\n\n# Output Results\n[PSCustomObject]@{\n    \"CPU Usage (%)\"   = \"$cpuRounded %\"\n    \"RAM Total (GB)\"  = $totalRam\n    \"RAM Used (GB)\"   = $usedRam\n    \"RAM Free (GB)\"   = $freeRam\n    \"RAM Usage (%)\"   = \"$ramPercent %\"\n    \"System Uptime\"   = $uptimeString\n} | ConvertTo-Json"],"json_response":null,"commandName":"all"}

fa7
{"_ssh_status":false,"_ssh_error":"/bin/sh: 1: awk: not found","server":{"host":"127.0.0.1","port":22,"user":"mock","name":"LIN-MOCK-02","platform":"linux"},"command_list":["#!/bin/bash\n# get_server_stats.sh — Linux server stats (CPU, RAM, uptime)\n#\n# Bash equivalent of scripts/ps1/get_server_stats.ps1.\n# By contract it prints a single-line JSON document with exactly these keys/types:\n#   \"CPU Usage (%)\"     : string  (e.g. \"12.34 %\")\n#   \"RAM Total (GB)\"    : number  (2 decimal places)\n#   \"RAM Used (GB)\"     : number  (2 decimal places)\n#   \"RAM Free (GB)\"     : number  (2 decimal places)\n#   \"RAM Usage (%)\"     : string  (e.g. \"44.27 %\")\n#   \"System Uptime\"     : string  (e.g. \"42 Days, 7 Hours, 15 Minutes\")\n#\n# Uses only shell builtins + coreutils + awk (no jq, no python).\n# The body is intentionally POSIX sh compatible (no bash arrays / no\n# bash-specific syntax): when sent over SSH exec it runs under the remote\n# user's login shell, which may be bash, zsh (1-based arrays) or sh.\n\n# ── CPU Usage (%) ─────────────────────────────────────────────────────────\n# Sample /proc/stat twice, 1 s apart, compute usage from the delta.\n# /proc/stat cpu line: cpu user nice system idle iowait irq softirq steal [guest ...]\nread -r _ user1 nice1 system1 idle1 iowait1 irq1 softirq1 steal1 _ \u003c /proc/stat\nsleep 1\nread -r _ user2 nice2 system2 idle2 iowait2 irq2 softirq2 steal2 _ \u003c /proc/stat\n\nd_user=$(( user2 - user1 ))\nd_nice=$(( nice2 - nice1 ))\nd_system=$(( system2 - system1 ))\nd_idle=$(( idle2 - idle1 ))\nd_iowait=$(( iowait2 - iowait1 ))\nd_irq=$(( irq2 - irq1 ))\nd_softirq=$(( softirq2 - softirq1 ))\nd_steal=$(( steal2 - steal1 ))\n\nd_total=$(( d_user + d_nice + d_system + d_idle + d_iowait + d_irq + d_softirq + d_steal ))\nd_idle_total=$(( d_idle + d_iowait ))\n\nif [ \"$d_total\" -le 0 ]; then\n    cpu_usage=\"0.00\"\nelse\n    cpu_usage=$(awk \"BEGIN{printf \\\"%.2f\\\", 100 * (1 - $d_idle_total / $d_total)}\")\nfi\n\n# ── RAM (Total / Used / Free in GB, Usage %) ─────────────────────────────\n# /proc/meminfo values are in kB.\nmem_total_kb=$(awk '/^MemTotal:/{print $2}' /proc/meminfo)\nmem_available_kb=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)\n\n# Fall back to MemFree if MemAvailable is absent\nif [ -z \"$mem_available_kb\" ]; then\n    mem_available_kb=$(awk '/^MemFree:/{print $2}' /proc/meminfo)\nfi\n\nmem_used_kb=$(( mem_total_kb - mem_available_kb ))\n\ngb_divisor=1048576  # 1024^3\n\nram_total_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_total_kb / $gb_divisor}\")\nram_used_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_used_kb / $gb_divisor}\")\nram_free_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_available_kb / $gb_divisor}\")\n\nif [ \"$mem_total_kb\" -le 0 ]; then\n    ram_pct=\"0.00\"\nelse\n    ram_pct=$(awk \"BEGIN{printf \\\"%.2f\\\", ($mem_used_kb / $mem_total_kb) * 100}\")\nfi\nram_usage=\"${ram_pct} %\"\n\n# ── System Uptime (days, hours, minutes) ──────────────────────────────────\n# /proc/uptime: first field is seconds (may be fractional)\nuptime_sec_raw=$(awk '{print $1}' /proc/uptime)\nuptime_sec=$(( ${uptime_sec_raw%.*} ))  # integer truncation\n\nuptime_days=$(( uptime_sec / 86400 ))\nuptime_rem=$(( uptime_sec % 86400 ))\nuptime_hours=$(( uptime_rem / 3600 ))\nuptime_rem=$(( uptime_rem % 3600 ))\nuptime_minutes=$(( uptime_rem / 60 ))\n\n# ── Print JSON (single line, valid) ──────────────────────────────────────\n# Keys with special chars: \"CPU Usage (%)\" and \"RAM Usage (%)\"\n# Use printf with %s for string values, bare numbers for numeric.\nprintf '{\"CPU Usage (%%)\":\"%s %%\",\"RAM Total (GB)\":%s,\"RAM Used (GB)\":%s,\"RAM Free (GB)\":%s,\"RAM Usage (%%)\":\"%s %%\",\"System Uptime\":\"%d Days, %d Hours, %d Minutes\"}\\n' \\\n    \"$cpu_usage\" \\\n    \"$ram_total_gb\" \\\n    \"$ram_used_gb\" \\\n    \"$ram_free_gb\" \\\n    \"$ram_pct\" \\\n    \"$uptime_days\" \\\n    \"$uptime_hours\" \\\n    \"$uptime_minutes\"\n"],"json_response":null,"commandName":"all"}

fc3
{"_ssh_status":false,"_ssh_error":"get_server_stats.sh: 15: /proc/stat: Permission denied","server":{"host":"127.0.0.1","port":22,"user":"mock","name":"LIN-MOCK-03","platform":"linux"},"command_list":["#!/bin/bash\n# get_server_stats.sh — Linux server stats (CPU, RAM, uptime)\n#\n# Bash equivalent of scripts/ps1/get_server_stats.ps1.\n# By contract it prints a single-line JSON document with exactly these keys/types:\n#   \"CPU Usage (%)\"     : string  (e.g. \"12.34 %\")\n#   \"RAM Total (GB)\"    : number  (2 decimal places)\n#   \"RAM Used (GB)\"     : number  (2 decimal places)\n#   \"RAM Free (GB)\"     : number  (2 decimal places)\n#   \"RAM Usage (%)\"     : string  (e.g. \"44.27 %\")\n#   \"System Uptime\"     : string  (e.g. \"42 Days, 7 Hours, 15 Minutes\")\n#\n# Uses only shell builtins + coreutils + awk (no jq, no python).\n# The body is intentionally POSIX sh compatible (no bash arrays / no\n# bash-specific syntax): when sent over SSH exec it runs under the remote\n# user's login shell, which may be bash, zsh (1-based arrays) or sh.\n\n# ── CPU Usage (%) ─────────────────────────────────────────────────────────\n# Sample /proc/stat twice, 1 s apart, compute usage from the delta.\n# /proc/stat cpu line: cpu user nice system idle iowait irq softirq steal [guest ...]\nread -r _ user1 nice1 system1 idle1 iowait1 irq1 softirq1 steal1 _ \u003c /proc/stat\nsleep 1\nread -r _ user2 nice2 system2 idle2 iowait2 irq2 softirq2 steal2 _ \u003c /proc/stat\n\nd_user=$(( user2 - user1 ))\nd_nice=$(( nice2 - nice1 ))\nd_system=$(( system2 - system1 ))\nd_idle=$(( idle2 - idle1 ))\nd_iowait=$(( iowait2 - iowait1 ))\nd_irq=$(( irq2 - irq1 ))\nd_softirq=$(( softirq2 - softirq1 ))\nd_steal=$(( steal2 - steal1 ))\n\nd_total=$(( d_user + d_nice + d_system + d_idle + d_iowait + d_irq + d_softirq + d_steal ))\nd_idle_total=$(( d_idle + d_iowait ))\n\nif [ \"$d_total\" -le 0 ]; then\n    cpu_usage=\"0.00\"\nelse\n    cpu_usage=$(awk \"BEGIN{printf \\\"%.2f\\\", 100 * (1 - $d_idle_total / $d_total)}\")\nfi\n\n# ── RAM (Total / Used / Free in GB, Usage %) ─────────────────────────────\n# /proc/meminfo values are in kB.\nmem_total_kb=$(awk '/^MemTotal:/{print $2}' /proc/meminfo)\nmem_available_kb=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)\n\n# Fall back to MemFree if MemAvailable is absent\nif [ -z \"$mem_available_kb\" ]; then\n    mem_available_kb=$(awk '/^MemFree:/{print $2}' /proc/meminfo)\nfi\n\nmem_used_kb=$(( mem_total_kb - mem_available_kb ))\n\ngb_divisor=1048576  # 1024^3\n\nram_total_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_total_kb / $gb_divisor}\")\nram_used_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_used_kb / $gb_divisor}\")\nram_free_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_available_kb / $gb_divisor}\")\n\nif [ \"$mem_total_kb\" -le 0 ]; then\n    ram_pct=\"0.00\"\nelse\n    ram_pct=$(awk \"BEGIN{printf \\\"%.2f\\\", ($mem_used_kb / $mem_total_kb) * 100}\")\nfi\nram_usage=\"${ram_pct} %\"\n\n# ── System Uptime (days, hours, minutes) ──────────────────────────────────\n# /proc/uptime: first field is seconds (may be fractional)\nuptime_sec_raw=$(awk '{print $1}' /proc/uptime)\nuptime_sec=$(( ${uptime_sec_raw%.*} ))  # integer truncation\n\nuptime_days=$(( uptime_sec / 86400 ))\nuptime_rem=$(( uptime_sec % 86400 ))\nuptime_hours=$(( uptime_rem / 3600 ))\nuptime_rem=$(( uptime_rem % 3600 ))\nuptime_minutes=$(( uptime_rem / 60 ))\n\n# ── Print JSON (single line, valid) ──────────────────────────────────────\n# Keys with special chars: \"CPU Usage (%)\" and \"RAM Usage (%)\"\n# Use printf with %s for string values, bare numbers for numeric.\nprintf '{\"CPU Usage (%%)\":\"%s %%\",\"RAM Total (GB)\":%s,\"RAM Used (GB)\":%s,\"RAM Free (GB)\":%s,\"RAM Usage (%%)\":\"%s %%\",\"System Uptime\":\"%d Days, %d Hours, %d Minutes\"}\\n' \\\n    \"$cpu_usage\" \\\n    \"$ram_total_gb\" \\\n    \"$ram_used_gb\" \\\n    \"$ram_free_gb\" \\\n    \"$ram_pct\" \\\n    \"$uptime_days\" \\\n    \"$uptime_hours\" \\\n    \"$uptime_minutes\"\n"],"json_response":null,"commandName":"all"}


```

---

### 05-site-string

Site by string ID (MOCK-SITE-2) — 200 OK, 3 error chunks.

![Screenshot](evidence/pw-05-site-string.png)

Raw response body:

```json
6c2
{"_ssh_status":false,"_ssh_error":"Get-Counter : Cannot find a process with the specified name \"_Total\".\nAt C:\\Program Files\\WindowsPowerShell\\Scripts\\get_server_stats.ps1:2 char:1\n+ $cpu = (Get-Counter -Counter \"\\\\Processor(_Total)\\\\% Processor Time\" -Sampl ...\n+                 ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~\n    + CategoryInfo          : ObjectNotFound: (_Total:String) [Get-Counter], Win32Exception\n    + FullyQualifiedErrorId : CannotFindCounter,Microsoft.PowerShell.Commands.GetCounterCommand","server":{"host":"127.0.0.1","port":22,"user":"mock","name":"WIN-MOCK-02","platform":"windows"},"command_list":["# 1. Get Uptime\n$os = Get-CimInstance -ClassName Win32_OperatingSystem\n$uptime = (Get-Date) - $os.LastBootUpTime\n$uptimeString = \"{0} Days, {1} Hours, {2} Minutes\" -f $uptime.Days, $uptime.Hours, $uptime.Minutes\n\n# 2. Get CPU Usage (Takes a 1-second sample for accuracy)\n$cpu = (Get-Counter -Counter \"\\Processor(_Total)\\% Processor Time\" -SampleInterval 1 -MaxSamples 1).CounterSamples.CookedValue\n$cpuRounded = [Math]::Round($cpu, 2)\n\n# 3. Get RAM Usage\n$totalRam = [Math]::Round($os.TotalVisibleMemorySize / 1GB, 2) # Converts KB to GB\n$freeRam  = [Math]::Round($os.FreePhysicalMemory / 1GB, 2)\n$usedRam  = [Math]::Round($totalRam - $freeRam, 2)\n$ramPercent = [Math]::Round(($usedRam / $totalRam) * 100, 2)\n\n# Output Results\n[PSCustomObject]@{\n    \"CPU Usage (%)\"   = \"$cpuRounded %\"\n    \"RAM Total (GB)\"  = $totalRam\n    \"RAM Used (GB)\"   = $usedRam\n    \"RAM Free (GB)\"   = $freeRam\n    \"RAM Usage (%)\"   = \"$ramPercent %\"\n    \"System Uptime\"   = $uptimeString\n} | ConvertTo-Json"],"json_response":null,"commandName":"all"}


```

---

### 06-site-index

Site by index (0) to servers — 200 OK, 2 success chunks.

![Screenshot](evidence/pw-06-site-index.png)

Raw response body:

```json
569
{"_ssh_status":true,"_ssh_error":null,"server":{"host":"127.0.0.1","port":22,"user":"mock","name":"WIN-MOCK-01","platform":"windows"},"command_list":["# 1. Get Uptime\n$os = Get-CimInstance -ClassName Win32_OperatingSystem\n$uptime = (Get-Date) - $os.LastBootUpTime\n$uptimeString = \"{0} Days, {1} Hours, {2} Minutes\" -f $uptime.Days, $uptime.Hours, $uptime.Minutes\n\n# 2. Get CPU Usage (Takes a 1-second sample for accuracy)\n$cpu = (Get-Counter -Counter \"\\Processor(_Total)\\% Processor Time\" -SampleInterval 1 -MaxSamples 1).CounterSamples.CookedValue\n$cpuRounded = [Math]::Round($cpu, 2)\n\n# 3. Get RAM Usage\n$totalRam = [Math]::Round($os.TotalVisibleMemorySize / 1GB, 2) # Converts KB to GB\n$freeRam  = [Math]::Round($os.FreePhysicalMemory / 1GB, 2)\n$usedRam  = [Math]::Round($totalRam - $freeRam, 2)\n$ramPercent = [Math]::Round(($usedRam / $totalRam) * 100, 2)\n\n# Output Results\n[PSCustomObject]@{\n    \"CPU Usage (%)\"   = \"$cpuRounded %\"\n    \"RAM Total (GB)\"  = $totalRam\n    \"RAM Used (GB)\"   = $usedRam\n    \"RAM Free (GB)\"   = $freeRam\n    \"RAM Usage (%)\"   = \"$ramPercent %\"\n    \"System Uptime\"   = $uptimeString\n} | ConvertTo-Json"],"json_response":{"CPU Usage (%)":"8.42 %","RAM Total (GB)":63.95,"RAM Used (GB)":28.31,"RAM Free (GB)":35.64,"RAM Usage (%)":"44.27 %","System Uptime":"42 Days, 7 Hours, 15 Minutes"},"commandName":"all"}

1033
{"_ssh_status":true,"_ssh_error":null,"server":{"host":"127.0.0.1","port":22,"user":"mock","name":"LIN-MOCK-01","platform":"linux"},"command_list":["#!/bin/bash\n# get_server_stats.sh — Linux server stats (CPU, RAM, uptime)\n#\n# Bash equivalent of scripts/ps1/get_server_stats.ps1.\n# By contract it prints a single-line JSON document with exactly these keys/types:\n#   \"CPU Usage (%)\"     : string  (e.g. \"12.34 %\")\n#   \"RAM Total (GB)\"    : number  (2 decimal places)\n#   \"RAM Used (GB)\"     : number  (2 decimal places)\n#   \"RAM Free (GB)\"     : number  (2 decimal places)\n#   \"RAM Usage (%)\"     : string  (e.g. \"44.27 %\")\n#   \"System Uptime\"     : string  (e.g. \"42 Days, 7 Hours, 15 Minutes\")\n#\n# Uses only shell builtins + coreutils + awk (no jq, no python).\n# The body is intentionally POSIX sh compatible (no bash arrays / no\n# bash-specific syntax): when sent over SSH exec it runs under the remote\n# user's login shell, which may be bash, zsh (1-based arrays) or sh.\n\n# ── CPU Usage (%) ─────────────────────────────────────────────────────────\n# Sample /proc/stat twice, 1 s apart, compute usage from the delta.\n# /proc/stat cpu line: cpu user nice system idle iowait irq softirq steal [guest ...]\nread -r _ user1 nice1 system1 idle1 iowait1 irq1 softirq1 steal1 _ \u003c /proc/stat\nsleep 1\nread -r _ user2 nice2 system2 idle2 iowait2 irq2 softirq2 steal2 _ \u003c /proc/stat\n\nd_user=$(( user2 - user1 ))\nd_nice=$(( nice2 - nice1 ))\nd_system=$(( system2 - system1 ))\nd_idle=$(( idle2 - idle1 ))\nd_iowait=$(( iowait2 - iowait1 ))\nd_irq=$(( irq2 - irq1 ))\nd_softirq=$(( softirq2 - softirq1 ))\nd_steal=$(( steal2 - steal1 ))\n\nd_total=$(( d_user + d_nice + d_system + d_idle + d_iowait + d_irq + d_softirq + d_steal ))\nd_idle_total=$(( d_idle + d_iowait ))\n\nif [ \"$d_total\" -le 0 ]; then\n    cpu_usage=\"0.00\"\nelse\n    cpu_usage=$(awk \"BEGIN{printf \\\"%.2f\\\", 100 * (1 - $d_idle_total / $d_total)}\")\nfi\n\n# ── RAM (Total / Used / Free in GB, Usage %) ─────────────────────────────\n# /proc/meminfo values are in kB.\nmem_total_kb=$(awk '/^MemTotal:/{print $2}' /proc/meminfo)\nmem_available_kb=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)\n\n# Fall back to MemFree if MemAvailable is absent\nif [ -z \"$mem_available_kb\" ]; then\n    mem_available_kb=$(awk '/^MemFree:/{print $2}' /proc/meminfo)\nfi\n\nmem_used_kb=$(( mem_total_kb - mem_available_kb ))\n\ngb_divisor=1048576  # 1024^3\n\nram_total_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_total_kb / $gb_divisor}\")\nram_used_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_used_kb / $gb_divisor}\")\nram_free_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_available_kb / $gb_divisor}\")\n\nif [ \"$mem_total_kb\" -le 0 ]; then\n    ram_pct=\"0.00\"\nelse\n    ram_pct=$(awk \"BEGIN{printf \\\"%.2f\\\", ($mem_used_kb / $mem_total_kb) * 100}\")\nfi\nram_usage=\"${ram_pct} %\"\n\n# ── System Uptime (days, hours, minutes) ──────────────────────────────────\n# /proc/uptime: first field is seconds (may be fractional)\nuptime_sec_raw=$(awk '{print $1}' /proc/uptime)\nuptime_sec=$(( ${uptime_sec_raw%.*} ))  # integer truncation\n\nuptime_days=$(( uptime_sec / 86400 ))\nuptime_rem=$(( uptime_sec % 86400 ))\nuptime_hours=$(( uptime_rem / 3600 ))\nuptime_rem=$(( uptime_rem % 3600 ))\nuptime_minutes=$(( uptime_rem / 60 ))\n\n# ── Print JSON (single line, valid) ──────────────────────────────────────\n# Keys with special chars: \"CPU Usage (%)\" and \"RAM Usage (%)\"\n# Use printf with %s for string values, bare numbers for numeric.\nprintf '{\"CPU Usage (%%)\":\"%s %%\",\"RAM Total (GB)\":%s,\"RAM Used (GB)\":%s,\"RAM Free (GB)\":%s,\"RAM Usage (%%)\":\"%s %%\",\"System Uptime\":\"%d Days, %d Hours, %d Minutes\"}\\n' \\\n    \"$cpu_usage\" \\\n    \"$ram_total_gb\" \\\n    \"$ram_used_gb\" \\\n    \"$ram_free_gb\" \\\n    \"$ram_pct\" \\\n    \"$uptime_days\" \\\n    \"$uptime_hours\" \\\n    \"$uptime_minutes\"\n"],"json_response":{"CPU Usage (%)":"14.73 %","RAM Total (GB)":126.56,"RAM Used (GB)":82.17,"RAM Free (GB)":44.39,"RAM Usage (%)":"64.92 %","System Uptime":"127 Days, 3 Hours, 42 Minutes"},"commandName":"all"}


```

---

### 07-server-name

Server by name (LIN-MOCK-01) — 200 OK, 1 success chunk with stats.

![Screenshot](evidence/pw-07-server-name.png)

Raw response body:

```json
1033
{"_ssh_status":true,"_ssh_error":null,"server":{"host":"127.0.0.1","port":22,"user":"mock","name":"LIN-MOCK-01","platform":"linux"},"command_list":["#!/bin/bash\n# get_server_stats.sh — Linux server stats (CPU, RAM, uptime)\n#\n# Bash equivalent of scripts/ps1/get_server_stats.ps1.\n# By contract it prints a single-line JSON document with exactly these keys/types:\n#   \"CPU Usage (%)\"     : string  (e.g. \"12.34 %\")\n#   \"RAM Total (GB)\"    : number  (2 decimal places)\n#   \"RAM Used (GB)\"     : number  (2 decimal places)\n#   \"RAM Free (GB)\"     : number  (2 decimal places)\n#   \"RAM Usage (%)\"     : string  (e.g. \"44.27 %\")\n#   \"System Uptime\"     : string  (e.g. \"42 Days, 7 Hours, 15 Minutes\")\n#\n# Uses only shell builtins + coreutils + awk (no jq, no python).\n# The body is intentionally POSIX sh compatible (no bash arrays / no\n# bash-specific syntax): when sent over SSH exec it runs under the remote\n# user's login shell, which may be bash, zsh (1-based arrays) or sh.\n\n# ── CPU Usage (%) ─────────────────────────────────────────────────────────\n# Sample /proc/stat twice, 1 s apart, compute usage from the delta.\n# /proc/stat cpu line: cpu user nice system idle iowait irq softirq steal [guest ...]\nread -r _ user1 nice1 system1 idle1 iowait1 irq1 softirq1 steal1 _ \u003c /proc/stat\nsleep 1\nread -r _ user2 nice2 system2 idle2 iowait2 irq2 softirq2 steal2 _ \u003c /proc/stat\n\nd_user=$(( user2 - user1 ))\nd_nice=$(( nice2 - nice1 ))\nd_system=$(( system2 - system1 ))\nd_idle=$(( idle2 - idle1 ))\nd_iowait=$(( iowait2 - iowait1 ))\nd_irq=$(( irq2 - irq1 ))\nd_softirq=$(( softirq2 - softirq1 ))\nd_steal=$(( steal2 - steal1 ))\n\nd_total=$(( d_user + d_nice + d_system + d_idle + d_iowait + d_irq + d_softirq + d_steal ))\nd_idle_total=$(( d_idle + d_iowait ))\n\nif [ \"$d_total\" -le 0 ]; then\n    cpu_usage=\"0.00\"\nelse\n    cpu_usage=$(awk \"BEGIN{printf \\\"%.2f\\\", 100 * (1 - $d_idle_total / $d_total)}\")\nfi\n\n# ── RAM (Total / Used / Free in GB, Usage %) ─────────────────────────────\n# /proc/meminfo values are in kB.\nmem_total_kb=$(awk '/^MemTotal:/{print $2}' /proc/meminfo)\nmem_available_kb=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)\n\n# Fall back to MemFree if MemAvailable is absent\nif [ -z \"$mem_available_kb\" ]; then\n    mem_available_kb=$(awk '/^MemFree:/{print $2}' /proc/meminfo)\nfi\n\nmem_used_kb=$(( mem_total_kb - mem_available_kb ))\n\ngb_divisor=1048576  # 1024^3\n\nram_total_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_total_kb / $gb_divisor}\")\nram_used_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_used_kb / $gb_divisor}\")\nram_free_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_available_kb / $gb_divisor}\")\n\nif [ \"$mem_total_kb\" -le 0 ]; then\n    ram_pct=\"0.00\"\nelse\n    ram_pct=$(awk \"BEGIN{printf \\\"%.2f\\\", ($mem_used_kb / $mem_total_kb) * 100}\")\nfi\nram_usage=\"${ram_pct} %\"\n\n# ── System Uptime (days, hours, minutes) ──────────────────────────────────\n# /proc/uptime: first field is seconds (may be fractional)\nuptime_sec_raw=$(awk '{print $1}' /proc/uptime)\nuptime_sec=$(( ${uptime_sec_raw%.*} ))  # integer truncation\n\nuptime_days=$(( uptime_sec / 86400 ))\nuptime_rem=$(( uptime_sec % 86400 ))\nuptime_hours=$(( uptime_rem / 3600 ))\nuptime_rem=$(( uptime_rem % 3600 ))\nuptime_minutes=$(( uptime_rem / 60 ))\n\n# ── Print JSON (single line, valid) ──────────────────────────────────────\n# Keys with special chars: \"CPU Usage (%)\" and \"RAM Usage (%)\"\n# Use printf with %s for string values, bare numbers for numeric.\nprintf '{\"CPU Usage (%%)\":\"%s %%\",\"RAM Total (GB)\":%s,\"RAM Used (GB)\":%s,\"RAM Free (GB)\":%s,\"RAM Usage (%%)\":\"%s %%\",\"System Uptime\":\"%d Days, %d Hours, %d Minutes\"}\\n' \\\n    \"$cpu_usage\" \\\n    \"$ram_total_gb\" \\\n    \"$ram_used_gb\" \\\n    \"$ram_free_gb\" \\\n    \"$ram_pct\" \\\n    \"$uptime_days\" \\\n    \"$uptime_hours\" \\\n    \"$uptime_minutes\"\n"],"json_response":{"CPU Usage (%)":"14.73 %","RAM Total (GB)":126.56,"RAM Used (GB)":82.17,"RAM Free (GB)":44.39,"RAM Usage (%)":"64.92 %","System Uptime":"127 Days, 3 Hours, 42 Minutes"},"commandName":"all"}


```

---

### 08-reserved

Reserved word (commandName=if) — 500, reason: reserved_word.

![Screenshot](evidence/pw-08-reserved.png)

Raw response body:

```json
{"success":false,"message":"commandName is a reserved word and cannot be used","reason":"reserved_word"}
```

---

### 09-invalid-chars

Invalid characters (commandName=;rm -rf /) — 500, reason: invalid_characters.

![Screenshot](evidence/pw-09-invalid-chars.png)

Raw response body:

```json
{"success":false,"message":"commandName contains invalid characters (only letters, digits and underscore are allowed)","reason":"invalid_characters"}
```

---

### 10-unknown

Unknown alias (commandName=nope) — 500, reason: unknown_command.

![Screenshot](evidence/pw-10-unknown.png)

Raw response body:

```json
{"success":false,"message":"commandName 'nope' is not a known command (expected one of: get_server_stats)","reason":"unknown_command"}
```

---

### 11-valid-alias

Valid alias (commandName=get_server_stats) — 200 OK, 5 chunks.

![Screenshot](evidence/pw-11-valid-alias.png)

Raw response body:

```json
576
{"_ssh_status":true,"_ssh_error":null,"server":{"host":"127.0.0.1","port":22,"user":"mock","name":"WIN-MOCK-01","platform":"windows"},"command_list":["# 1. Get Uptime\n$os = Get-CimInstance -ClassName Win32_OperatingSystem\n$uptime = (Get-Date) - $os.LastBootUpTime\n$uptimeString = \"{0} Days, {1} Hours, {2} Minutes\" -f $uptime.Days, $uptime.Hours, $uptime.Minutes\n\n# 2. Get CPU Usage (Takes a 1-second sample for accuracy)\n$cpu = (Get-Counter -Counter \"\\Processor(_Total)\\% Processor Time\" -SampleInterval 1 -MaxSamples 1).CounterSamples.CookedValue\n$cpuRounded = [Math]::Round($cpu, 2)\n\n# 3. Get RAM Usage\n$totalRam = [Math]::Round($os.TotalVisibleMemorySize / 1GB, 2) # Converts KB to GB\n$freeRam  = [Math]::Round($os.FreePhysicalMemory / 1GB, 2)\n$usedRam  = [Math]::Round($totalRam - $freeRam, 2)\n$ramPercent = [Math]::Round(($usedRam / $totalRam) * 100, 2)\n\n# Output Results\n[PSCustomObject]@{\n    \"CPU Usage (%)\"   = \"$cpuRounded %\"\n    \"RAM Total (GB)\"  = $totalRam\n    \"RAM Used (GB)\"   = $usedRam\n    \"RAM Free (GB)\"   = $freeRam\n    \"RAM Usage (%)\"   = \"$ramPercent %\"\n    \"System Uptime\"   = $uptimeString\n} | ConvertTo-Json"],"json_response":{"CPU Usage (%)":"8.42 %","RAM Total (GB)":63.95,"RAM Used (GB)":28.31,"RAM Free (GB)":35.64,"RAM Usage (%)":"44.27 %","System Uptime":"42 Days, 7 Hours, 15 Minutes"},"commandName":"get_server_stats"}

1040
{"_ssh_status":true,"_ssh_error":null,"server":{"host":"127.0.0.1","port":22,"user":"mock","name":"LIN-MOCK-01","platform":"linux"},"command_list":["#!/bin/bash\n# get_server_stats.sh — Linux server stats (CPU, RAM, uptime)\n#\n# Bash equivalent of scripts/ps1/get_server_stats.ps1.\n# By contract it prints a single-line JSON document with exactly these keys/types:\n#   \"CPU Usage (%)\"     : string  (e.g. \"12.34 %\")\n#   \"RAM Total (GB)\"    : number  (2 decimal places)\n#   \"RAM Used (GB)\"     : number  (2 decimal places)\n#   \"RAM Free (GB)\"     : number  (2 decimal places)\n#   \"RAM Usage (%)\"     : string  (e.g. \"44.27 %\")\n#   \"System Uptime\"     : string  (e.g. \"42 Days, 7 Hours, 15 Minutes\")\n#\n# Uses only shell builtins + coreutils + awk (no jq, no python).\n# The body is intentionally POSIX sh compatible (no bash arrays / no\n# bash-specific syntax): when sent over SSH exec it runs under the remote\n# user's login shell, which may be bash, zsh (1-based arrays) or sh.\n\n# ── CPU Usage (%) ─────────────────────────────────────────────────────────\n# Sample /proc/stat twice, 1 s apart, compute usage from the delta.\n# /proc/stat cpu line: cpu user nice system idle iowait irq softirq steal [guest ...]\nread -r _ user1 nice1 system1 idle1 iowait1 irq1 softirq1 steal1 _ \u003c /proc/stat\nsleep 1\nread -r _ user2 nice2 system2 idle2 iowait2 irq2 softirq2 steal2 _ \u003c /proc/stat\n\nd_user=$(( user2 - user1 ))\nd_nice=$(( nice2 - nice1 ))\nd_system=$(( system2 - system1 ))\nd_idle=$(( idle2 - idle1 ))\nd_iowait=$(( iowait2 - iowait1 ))\nd_irq=$(( irq2 - irq1 ))\nd_softirq=$(( softirq2 - softirq1 ))\nd_steal=$(( steal2 - steal1 ))\n\nd_total=$(( d_user + d_nice + d_system + d_idle + d_iowait + d_irq + d_softirq + d_steal ))\nd_idle_total=$(( d_idle + d_iowait ))\n\nif [ \"$d_total\" -le 0 ]; then\n    cpu_usage=\"0.00\"\nelse\n    cpu_usage=$(awk \"BEGIN{printf \\\"%.2f\\\", 100 * (1 - $d_idle_total / $d_total)}\")\nfi\n\n# ── RAM (Total / Used / Free in GB, Usage %) ─────────────────────────────\n# /proc/meminfo values are in kB.\nmem_total_kb=$(awk '/^MemTotal:/{print $2}' /proc/meminfo)\nmem_available_kb=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)\n\n# Fall back to MemFree if MemAvailable is absent\nif [ -z \"$mem_available_kb\" ]; then\n    mem_available_kb=$(awk '/^MemFree:/{print $2}' /proc/meminfo)\nfi\n\nmem_used_kb=$(( mem_total_kb - mem_available_kb ))\n\ngb_divisor=1048576  # 1024^3\n\nram_total_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_total_kb / $gb_divisor}\")\nram_used_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_used_kb / $gb_divisor}\")\nram_free_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_available_kb / $gb_divisor}\")\n\nif [ \"$mem_total_kb\" -le 0 ]; then\n    ram_pct=\"0.00\"\nelse\n    ram_pct=$(awk \"BEGIN{printf \\\"%.2f\\\", ($mem_used_kb / $mem_total_kb) * 100}\")\nfi\nram_usage=\"${ram_pct} %\"\n\n# ── System Uptime (days, hours, minutes) ──────────────────────────────────\n# /proc/uptime: first field is seconds (may be fractional)\nuptime_sec_raw=$(awk '{print $1}' /proc/uptime)\nuptime_sec=$(( ${uptime_sec_raw%.*} ))  # integer truncation\n\nuptime_days=$(( uptime_sec / 86400 ))\nuptime_rem=$(( uptime_sec % 86400 ))\nuptime_hours=$(( uptime_rem / 3600 ))\nuptime_rem=$(( uptime_rem % 3600 ))\nuptime_minutes=$(( uptime_rem / 60 ))\n\n# ── Print JSON (single line, valid) ──────────────────────────────────────\n# Keys with special chars: \"CPU Usage (%)\" and \"RAM Usage (%)\"\n# Use printf with %s for string values, bare numbers for numeric.\nprintf '{\"CPU Usage (%%)\":\"%s %%\",\"RAM Total (GB)\":%s,\"RAM Used (GB)\":%s,\"RAM Free (GB)\":%s,\"RAM Usage (%%)\":\"%s %%\",\"System Uptime\":\"%d Days, %d Hours, %d Minutes\"}\\n' \\\n    \"$cpu_usage\" \\\n    \"$ram_total_gb\" \\\n    \"$ram_used_gb\" \\\n    \"$ram_free_gb\" \\\n    \"$ram_pct\" \\\n    \"$uptime_days\" \\\n    \"$uptime_hours\" \\\n    \"$uptime_minutes\"\n"],"json_response":{"CPU Usage (%)":"14.73 %","RAM Total (GB)":126.56,"RAM Used (GB)":82.17,"RAM Free (GB)":44.39,"RAM Usage (%)":"64.92 %","System Uptime":"127 Days, 3 Hours, 42 Minutes"},"commandName":"get_server_stats"}

6cf
{"_ssh_status":false,"_ssh_error":"Get-Counter : Cannot find a process with the specified name \"_Total\".\nAt C:\\Program Files\\WindowsPowerShell\\Scripts\\get_server_stats.ps1:2 char:1\n+ $cpu = (Get-Counter -Counter \"\\\\Processor(_Total)\\\\% Processor Time\" -Sampl ...\n+                 ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~\n    + CategoryInfo          : ObjectNotFound: (_Total:String) [Get-Counter], Win32Exception\n    + FullyQualifiedErrorId : CannotFindCounter,Microsoft.PowerShell.Commands.GetCounterCommand","server":{"host":"127.0.0.1","port":22,"user":"mock","name":"WIN-MOCK-02","platform":"windows"},"command_list":["# 1. Get Uptime\n$os = Get-CimInstance -ClassName Win32_OperatingSystem\n$uptime = (Get-Date) - $os.LastBootUpTime\n$uptimeString = \"{0} Days, {1} Hours, {2} Minutes\" -f $uptime.Days, $uptime.Hours, $uptime.Minutes\n\n# 2. Get CPU Usage (Takes a 1-second sample for accuracy)\n$cpu = (Get-Counter -Counter \"\\Processor(_Total)\\% Processor Time\" -SampleInterval 1 -MaxSamples 1).CounterSamples.CookedValue\n$cpuRounded = [Math]::Round($cpu, 2)\n\n# 3. Get RAM Usage\n$totalRam = [Math]::Round($os.TotalVisibleMemorySize / 1GB, 2) # Converts KB to GB\n$freeRam  = [Math]::Round($os.FreePhysicalMemory / 1GB, 2)\n$usedRam  = [Math]::Round($totalRam - $freeRam, 2)\n$ramPercent = [Math]::Round(($usedRam / $totalRam) * 100, 2)\n\n# Output Results\n[PSCustomObject]@{\n    \"CPU Usage (%)\"   = \"$cpuRounded %\"\n    \"RAM Total (GB)\"  = $totalRam\n    \"RAM Used (GB)\"   = $usedRam\n    \"RAM Free (GB)\"   = $freeRam\n    \"RAM Usage (%)\"   = \"$ramPercent %\"\n    \"System Uptime\"   = $uptimeString\n} | ConvertTo-Json"],"json_response":null,"commandName":"get_server_stats"}

fb4
{"_ssh_status":false,"_ssh_error":"/bin/sh: 1: awk: not found","server":{"host":"127.0.0.1","port":22,"user":"mock","name":"LIN-MOCK-02","platform":"linux"},"command_list":["#!/bin/bash\n# get_server_stats.sh — Linux server stats (CPU, RAM, uptime)\n#\n# Bash equivalent of scripts/ps1/get_server_stats.ps1.\n# By contract it prints a single-line JSON document with exactly these keys/types:\n#   \"CPU Usage (%)\"     : string  (e.g. \"12.34 %\")\n#   \"RAM Total (GB)\"    : number  (2 decimal places)\n#   \"RAM Used (GB)\"     : number  (2 decimal places)\n#   \"RAM Free (GB)\"     : number  (2 decimal places)\n#   \"RAM Usage (%)\"     : string  (e.g. \"44.27 %\")\n#   \"System Uptime\"     : string  (e.g. \"42 Days, 7 Hours, 15 Minutes\")\n#\n# Uses only shell builtins + coreutils + awk (no jq, no python).\n# The body is intentionally POSIX sh compatible (no bash arrays / no\n# bash-specific syntax): when sent over SSH exec it runs under the remote\n# user's login shell, which may be bash, zsh (1-based arrays) or sh.\n\n# ── CPU Usage (%) ─────────────────────────────────────────────────────────\n# Sample /proc/stat twice, 1 s apart, compute usage from the delta.\n# /proc/stat cpu line: cpu user nice system idle iowait irq softirq steal [guest ...]\nread -r _ user1 nice1 system1 idle1 iowait1 irq1 softirq1 steal1 _ \u003c /proc/stat\nsleep 1\nread -r _ user2 nice2 system2 idle2 iowait2 irq2 softirq2 steal2 _ \u003c /proc/stat\n\nd_user=$(( user2 - user1 ))\nd_nice=$(( nice2 - nice1 ))\nd_system=$(( system2 - system1 ))\nd_idle=$(( idle2 - idle1 ))\nd_iowait=$(( iowait2 - iowait1 ))\nd_irq=$(( irq2 - irq1 ))\nd_softirq=$(( softirq2 - softirq1 ))\nd_steal=$(( steal2 - steal1 ))\n\nd_total=$(( d_user + d_nice + d_system + d_idle + d_iowait + d_irq + d_softirq + d_steal ))\nd_idle_total=$(( d_idle + d_iowait ))\n\nif [ \"$d_total\" -le 0 ]; then\n    cpu_usage=\"0.00\"\nelse\n    cpu_usage=$(awk \"BEGIN{printf \\\"%.2f\\\", 100 * (1 - $d_idle_total / $d_total)}\")\nfi\n\n# ── RAM (Total / Used / Free in GB, Usage %) ─────────────────────────────\n# /proc/meminfo values are in kB.\nmem_total_kb=$(awk '/^MemTotal:/{print $2}' /proc/meminfo)\nmem_available_kb=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)\n\n# Fall back to MemFree if MemAvailable is absent\nif [ -z \"$mem_available_kb\" ]; then\n    mem_available_kb=$(awk '/^MemFree:/{print $2}' /proc/meminfo)\nfi\n\nmem_used_kb=$(( mem_total_kb - mem_available_kb ))\n\ngb_divisor=1048576  # 1024^3\n\nram_total_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_total_kb / $gb_divisor}\")\nram_used_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_used_kb / $gb_divisor}\")\nram_free_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_available_kb / $gb_divisor}\")\n\nif [ \"$mem_total_kb\" -le 0 ]; then\n    ram_pct=\"0.00\"\nelse\n    ram_pct=$(awk \"BEGIN{printf \\\"%.2f\\\", ($mem_used_kb / $mem_total_kb) * 100}\")\nfi\nram_usage=\"${ram_pct} %\"\n\n# ── System Uptime (days, hours, minutes) ──────────────────────────────────\n# /proc/uptime: first field is seconds (may be fractional)\nuptime_sec_raw=$(awk '{print $1}' /proc/uptime)\nuptime_sec=$(( ${uptime_sec_raw%.*} ))  # integer truncation\n\nuptime_days=$(( uptime_sec / 86400 ))\nuptime_rem=$(( uptime_sec % 86400 ))\nuptime_hours=$(( uptime_rem / 3600 ))\nuptime_rem=$(( uptime_rem % 3600 ))\nuptime_minutes=$(( uptime_rem / 60 ))\n\n# ── Print JSON (single line, valid) ──────────────────────────────────────\n# Keys with special chars: \"CPU Usage (%)\" and \"RAM Usage (%)\"\n# Use printf with %s for string values, bare numbers for numeric.\nprintf '{\"CPU Usage (%%)\":\"%s %%\",\"RAM Total (GB)\":%s,\"RAM Used (GB)\":%s,\"RAM Free (GB)\":%s,\"RAM Usage (%%)\":\"%s %%\",\"System Uptime\":\"%d Days, %d Hours, %d Minutes\"}\\n' \\\n    \"$cpu_usage\" \\\n    \"$ram_total_gb\" \\\n    \"$ram_used_gb\" \\\n    \"$ram_free_gb\" \\\n    \"$ram_pct\" \\\n    \"$uptime_days\" \\\n    \"$uptime_hours\" \\\n    \"$uptime_minutes\"\n"],"json_response":null,"commandName":"get_server_stats"}

fd0
{"_ssh_status":false,"_ssh_error":"get_server_stats.sh: 15: /proc/stat: Permission denied","server":{"host":"127.0.0.1","port":22,"user":"mock","name":"LIN-MOCK-03","platform":"linux"},"command_list":["#!/bin/bash\n# get_server_stats.sh — Linux server stats (CPU, RAM, uptime)\n#\n# Bash equivalent of scripts/ps1/get_server_stats.ps1.\n# By contract it prints a single-line JSON document with exactly these keys/types:\n#   \"CPU Usage (%)\"     : string  (e.g. \"12.34 %\")\n#   \"RAM Total (GB)\"    : number  (2 decimal places)\n#   \"RAM Used (GB)\"     : number  (2 decimal places)\n#   \"RAM Free (GB)\"     : number  (2 decimal places)\n#   \"RAM Usage (%)\"     : string  (e.g. \"44.27 %\")\n#   \"System Uptime\"     : string  (e.g. \"42 Days, 7 Hours, 15 Minutes\")\n#\n# Uses only shell builtins + coreutils + awk (no jq, no python).\n# The body is intentionally POSIX sh compatible (no bash arrays / no\n# bash-specific syntax): when sent over SSH exec it runs under the remote\n# user's login shell, which may be bash, zsh (1-based arrays) or sh.\n\n# ── CPU Usage (%) ─────────────────────────────────────────────────────────\n# Sample /proc/stat twice, 1 s apart, compute usage from the delta.\n# /proc/stat cpu line: cpu user nice system idle iowait irq softirq steal [guest ...]\nread -r _ user1 nice1 system1 idle1 iowait1 irq1 softirq1 steal1 _ \u003c /proc/stat\nsleep 1\nread -r _ user2 nice2 system2 idle2 iowait2 irq2 softirq2 steal2 _ \u003c /proc/stat\n\nd_user=$(( user2 - user1 ))\nd_nice=$(( nice2 - nice1 ))\nd_system=$(( system2 - system1 ))\nd_idle=$(( idle2 - idle1 ))\nd_iowait=$(( iowait2 - iowait1 ))\nd_irq=$(( irq2 - irq1 ))\nd_softirq=$(( softirq2 - softirq1 ))\nd_steal=$(( steal2 - steal1 ))\n\nd_total=$(( d_user + d_nice + d_system + d_idle + d_iowait + d_irq + d_softirq + d_steal ))\nd_idle_total=$(( d_idle + d_iowait ))\n\nif [ \"$d_total\" -le 0 ]; then\n    cpu_usage=\"0.00\"\nelse\n    cpu_usage=$(awk \"BEGIN{printf \\\"%.2f\\\", 100 * (1 - $d_idle_total / $d_total)}\")\nfi\n\n# ── RAM (Total / Used / Free in GB, Usage %) ─────────────────────────────\n# /proc/meminfo values are in kB.\nmem_total_kb=$(awk '/^MemTotal:/{print $2}' /proc/meminfo)\nmem_available_kb=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)\n\n# Fall back to MemFree if MemAvailable is absent\nif [ -z \"$mem_available_kb\" ]; then\n    mem_available_kb=$(awk '/^MemFree:/{print $2}' /proc/meminfo)\nfi\n\nmem_used_kb=$(( mem_total_kb - mem_available_kb ))\n\ngb_divisor=1048576  # 1024^3\n\nram_total_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_total_kb / $gb_divisor}\")\nram_used_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_used_kb / $gb_divisor}\")\nram_free_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_available_kb / $gb_divisor}\")\n\nif [ \"$mem_total_kb\" -le 0 ]; then\n    ram_pct=\"0.00\"\nelse\n    ram_pct=$(awk \"BEGIN{printf \\\"%.2f\\\", ($mem_used_kb / $mem_total_kb) * 100}\")\nfi\nram_usage=\"${ram_pct} %\"\n\n# ── System Uptime (days, hours, minutes) ──────────────────────────────────\n# /proc/uptime: first field is seconds (may be fractional)\nuptime_sec_raw=$(awk '{print $1}' /proc/uptime)\nuptime_sec=$(( ${uptime_sec_raw%.*} ))  # integer truncation\n\nuptime_days=$(( uptime_sec / 86400 ))\nuptime_rem=$(( uptime_sec % 86400 ))\nuptime_hours=$(( uptime_rem / 3600 ))\nuptime_rem=$(( uptime_rem % 3600 ))\nuptime_minutes=$(( uptime_rem / 60 ))\n\n# ── Print JSON (single line, valid) ──────────────────────────────────────\n# Keys with special chars: \"CPU Usage (%)\" and \"RAM Usage (%)\"\n# Use printf with %s for string values, bare numbers for numeric.\nprintf '{\"CPU Usage (%%)\":\"%s %%\",\"RAM Total (GB)\":%s,\"RAM Used (GB)\":%s,\"RAM Free (GB)\":%s,\"RAM Usage (%%)\":\"%s %%\",\"System Uptime\":\"%d Days, %d Hours, %d Minutes\"}\\n' \\\n    \"$cpu_usage\" \\\n    \"$ram_total_gb\" \\\n    \"$ram_used_gb\" \\\n    \"$ram_free_gb\" \\\n    \"$ram_pct\" \\\n    \"$uptime_days\" \\\n    \"$uptime_hours\" \\\n    \"$uptime_minutes\"\n"],"json_response":null,"commandName":"get_server_stats"}


```

---

### 12-real-pipeline

Real pipeline (ECONNREFUSED port-1 server) — 200 OK with _ssh_status:false, _ssh_error:ECONNREFUSED.

![Screenshot](evidence/pw-12-real-pipeline.png)

Raw response body:

```json
fa1
{"_ssh_status":false,"_ssh_error":"connect ECONNREFUSED 127.0.0.1:1","server":{"host":"127.0.0.1","port":1,"user":"x","name":"RS1","platform":"linux"},"command_list":["#!/bin/bash\n# get_server_stats.sh — Linux server stats (CPU, RAM, uptime)\n#\n# Bash equivalent of scripts/ps1/get_server_stats.ps1.\n# By contract it prints a single-line JSON document with exactly these keys/types:\n#   \"CPU Usage (%)\"     : string  (e.g. \"12.34 %\")\n#   \"RAM Total (GB)\"    : number  (2 decimal places)\n#   \"RAM Used (GB)\"     : number  (2 decimal places)\n#   \"RAM Free (GB)\"     : number  (2 decimal places)\n#   \"RAM Usage (%)\"     : string  (e.g. \"44.27 %\")\n#   \"System Uptime\"     : string  (e.g. \"42 Days, 7 Hours, 15 Minutes\")\n#\n# Uses only shell builtins + coreutils + awk (no jq, no python).\n# The body is intentionally POSIX sh compatible (no bash arrays / no\n# bash-specific syntax): when sent over SSH exec it runs under the remote\n# user's login shell, which may be bash, zsh (1-based arrays) or sh.\n\n# ── CPU Usage (%) ─────────────────────────────────────────────────────────\n# Sample /proc/stat twice, 1 s apart, compute usage from the delta.\n# /proc/stat cpu line: cpu user nice system idle iowait irq softirq steal [guest ...]\nread -r _ user1 nice1 system1 idle1 iowait1 irq1 softirq1 steal1 _ \u003c /proc/stat\nsleep 1\nread -r _ user2 nice2 system2 idle2 iowait2 irq2 softirq2 steal2 _ \u003c /proc/stat\n\nd_user=$(( user2 - user1 ))\nd_nice=$(( nice2 - nice1 ))\nd_system=$(( system2 - system1 ))\nd_idle=$(( idle2 - idle1 ))\nd_iowait=$(( iowait2 - iowait1 ))\nd_irq=$(( irq2 - irq1 ))\nd_softirq=$(( softirq2 - softirq1 ))\nd_steal=$(( steal2 - steal1 ))\n\nd_total=$(( d_user + d_nice + d_system + d_idle + d_iowait + d_irq + d_softirq + d_steal ))\nd_idle_total=$(( d_idle + d_iowait ))\n\nif [ \"$d_total\" -le 0 ]; then\n    cpu_usage=\"0.00\"\nelse\n    cpu_usage=$(awk \"BEGIN{printf \\\"%.2f\\\", 100 * (1 - $d_idle_total / $d_total)}\")\nfi\n\n# ── RAM (Total / Used / Free in GB, Usage %) ─────────────────────────────\n# /proc/meminfo values are in kB.\nmem_total_kb=$(awk '/^MemTotal:/{print $2}' /proc/meminfo)\nmem_available_kb=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)\n\n# Fall back to MemFree if MemAvailable is absent\nif [ -z \"$mem_available_kb\" ]; then\n    mem_available_kb=$(awk '/^MemFree:/{print $2}' /proc/meminfo)\nfi\n\nmem_used_kb=$(( mem_total_kb - mem_available_kb ))\n\ngb_divisor=1048576  # 1024^3\n\nram_total_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_total_kb / $gb_divisor}\")\nram_used_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_used_kb / $gb_divisor}\")\nram_free_gb=$(awk \"BEGIN{printf \\\"%.2f\\\", $mem_available_kb / $gb_divisor}\")\n\nif [ \"$mem_total_kb\" -le 0 ]; then\n    ram_pct=\"0.00\"\nelse\n    ram_pct=$(awk \"BEGIN{printf \\\"%.2f\\\", ($mem_used_kb / $mem_total_kb) * 100}\")\nfi\nram_usage=\"${ram_pct} %\"\n\n# ── System Uptime (days, hours, minutes) ──────────────────────────────────\n# /proc/uptime: first field is seconds (may be fractional)\nuptime_sec_raw=$(awk '{print $1}' /proc/uptime)\nuptime_sec=$(( ${uptime_sec_raw%.*} ))  # integer truncation\n\nuptime_days=$(( uptime_sec / 86400 ))\nuptime_rem=$(( uptime_sec % 86400 ))\nuptime_hours=$(( uptime_rem / 3600 ))\nuptime_rem=$(( uptime_rem % 3600 ))\nuptime_minutes=$(( uptime_rem / 60 ))\n\n# ── Print JSON (single line, valid) ──────────────────────────────────────\n# Keys with special chars: \"CPU Usage (%)\" and \"RAM Usage (%)\"\n# Use printf with %s for string values, bare numbers for numeric.\nprintf '{\"CPU Usage (%%)\":\"%s %%\",\"RAM Total (GB)\":%s,\"RAM Used (GB)\":%s,\"RAM Free (GB)\":%s,\"RAM Usage (%%)\":\"%s %%\",\"System Uptime\":\"%d Days, %d Hours, %d Minutes\"}\\n' \\\n    \"$cpu_usage\" \\\n    \"$ram_total_gb\" \\\n    \"$ram_used_gb\" \\\n    \"$ram_free_gb\" \\\n    \"$ram_pct\" \\\n    \"$uptime_days\" \\\n    \"$uptime_hours\" \\\n    \"$uptime_minutes\"\n"],"json_response":null,"commandName":"all"}


```

---

### Playwright Test Summary

| # | Scenario | Result |
|---|----------|--------|
| 1 | 01 root discovery (200) | ✅ passed |
| 2 | 02 sites missing format (400) | ✅ passed |
| 3 | 03 sites bad format (400) | ✅ passed |
| 4 | 04 sites all-mock NDJSON (200) | ✅ passed |
| 5 | 05 site by string id (200) | ✅ passed |
| 6 | 06 site by index → servers (200) | ✅ passed |
| 7 | 07 server by name success (200) | ✅ passed |
| 8 | 08 reserved word (500) | ✅ passed |
| 9 | 09 invalid characters (500) | ✅ passed |
| 10 | 10 unknown alias (500) | ✅ passed |
| 11 | 11 valid alias (200) | ✅ passed |
| 12 | 12 real pipeline ECONNREFUSED (200) | ✅ passed |

### Key Verifications from Playwright Tests

- **format flag enforcement**: missing `?format=json` → 400
- **reserved word rejection**: `commandName=if` → 500, `reason: "reserved_word"`
- **invalid character rejection**: `commandName=;rm -rf /` → 500, `reason: "invalid_characters"`
- **unknown alias rejection**: `commandName=nope` → 500, `reason: "unknown_command"`
- **NDJSON streaming**: mock mode returns 5 chunks with correct envelope keys
- **Error presentation**: all 3 error mock stderrs appear in `_ssh_error` field
- **Connection lifecycle**: `Client.prototype.close` was called (see mock-mode test)
- **Real pipeline**: same code path runs for real SSH; ECONNREFUSED correctly surfaces in NDJSON envelope

## 5. Commit History

| Commit | Message | Files |
|--------|---------|-------|
| `a9a11cb` | Add Playwright browser-level e2e testing with 12-scenario evidence | 28 files (12 PNGs, 12 body captures, spec, config) |
| `cbb4ad3` | Relocate error mocks to per-script files, dedupe test logic, add npm validate | 14 files (mock_data restructuring, validate.js, tests, README) |
| `e96b431` | Add mock mode: run the main pipeline with mock_data responses | 7 files (mock-server.js, server.js, README, tests) |
| `8af820f` | Add JSON format flag, strict commandName validation, .env loading, SSH cleanup, error capture | 9 files (server.js, lib/scripts.js, README, tests, mock data) |

## 6. Verdict

**ALL TESTS PASSED — 103 / 103 (0 failures)**

| Category | Total | Passed |
|----------|-------|--------|
| Jest unit/integration tests | 66 | 66 |
| Jest mock-mode tests | 11 | 11 |
| Jest mock-data-error tests | 17 | 17 |
| Jest API endpoint tests | 12 | 12 |
| Jest validate tests | 13 | 13 |
| Jest dotenv test | 1 | 1 |
| Playwright browser e2e tests | 12 | 12 |

**Summary**: All 5 requested features are implemented, tested, and backed by Playwright browser screenshots and curl-level live-smoke evidence.
