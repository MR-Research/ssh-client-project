# Validation Pipeline Guide

This guide explains how maintainers can test new (or modified) scripts against a real server and automatically capture the output as mock data fixtures.

## Overview

The validation pipeline (`npm validate`) connects to a dedicated test server over SSH, executes each script, and stores the successful JSON output in the appropriate `mock_data/` directory. This ensures mock mode always reflects real script behavior.

## Prerequisites

1. A test server accessible via SSH (Windows or Linux)
2. The scripts you want to validate are in place (`scripts/ps1/` or `scripts/bash/`)
3. `commands.json` lists the commands

## Step 1: Configure the Test Server

Copy the example and fill in your test server's details:

```bash
cp testserver.example.js testserver.js
```

Edit `testserver.js`:

```js
module.exports = {
  host: '192.168.1.100',      // Test server IP/hostname
  port: 22,                    // SSH port
  user: 'Administrator',       // SSH username
  password: 'your-password',   // SSH password
  platform: 'windows'          // 'windows' or 'linux'
};
```

> **Note:** `testserver.js` is gitignored. Never commit real credentials.

## Step 2: Ensure Scripts Are Registered

In `commands.json`, make sure your script's command name is in the `commands` array:

```json
{
  "commands": ["get_server_stats", "my_new_script"],
  "command_settings": {},
  "require_converttojson": true,
  "powershell_wrapper": true
}
```

The script file must exist at:
- Windows: `scripts/ps1/my_new_script.ps1`
- Linux: `scripts/bash/my_new_script.sh`

## Step 3: Run Validation

```bash
npm validate
```

### What happens:

1. The script loads `testserver.js` for connection details
2. For each command in `commands.json`:
   - Checks if a valid mock already exists in `mock_data/<platform>/<script>.json`
   - **If mock exists and is valid JSON** → skipped (reported as "skipped-valid"), but its `commands.json` field schema is re-synced from the mock
   - **If mock is missing or invalid** → executes the script on the test server via real SSH
   - **If execution succeeds** (output parses as JSON) → saves the response to `mock_data/<platform>/<script>.json`
   - **If execution fails** → reported as failed, mock is NOT updated
3. Platform mismatch: if the test server is Linux but the command only has a PowerShell variant (or vice versa), it's reported as "not-validatable"

### commands.json auto-generation

On every successful validation (and on every skipped-valid re-sync), `validate.js` updates `commands.json` automatically:

- The command name is added to the `commands` array if missing
- **Round 4 (R4-a): there is no command-level `chart_type` anymore.** Chart type is declared PER FIELD in `command_settings[name].fields` as object form `{ "type": ..., "chart_type": ... }` (values: `barplot` | `scatter` | `pie` | `calendar`). `validate` never writes a command-level `chart_type`; a legacy command-level value found during sync is migrated into every field lacking one and the key is deleted (warned once) — existing per-field `chart_type`/`enum` values are never overwritten, and `hidden` / `grouping_var` / `grouping_agg` keys are preserved verbatim, never invented. New fields sync as object form `{ "type": ... , "chart_type": "barplot" }`
- `command_settings[name].fields` maps **each result property name → data type** (`string`, `number`, `boolean`, `object`, `array`), inferred from the captured mock output. Fields with an empty (`""`) or missing type are filled in; types you set explicitly are preserved as overrides. R4-a view/grouping keys per field: `hidden` (`true` = hidden from pickers/pinned columns, still coerced/persisted), `grouping_var` (sibling field name or reserved row token `site` | `server` | `platform` | `os`), `grouping_agg` (`sum` default | `mean`)

Example after validating `my_new_script`:

```json
{
  "command_settings": {
    "my_new_script": {
      "fields": {
        "Disk Free (GB)": { "type": "number", "chart_type": "barplot" },
        "Disk Total (GB)": { "type": "number", "chart_type": "barplot" },
        "Health": { "type": "string", "chart_type": "barplot" }
      }
    }
  }
}
```

### Output example:

```
Test server: 192.168.1.100 (windows)

Commands to validate:
  ✓ get_server_stats [windows] — SKIPPED (valid mock exists)
  ✓ my_new_script [windows] — EXECUTED successfully, mock saved to mock_data/ps1/my_new_script.json
  ✗ broken_script [windows] — FAILED: exit code 1, stderr: "Command not found"

Summary: 1 skipped, 1 validated, 1 failed
Exit code: 1
```

## Step 4: Verify Mock Data

After a successful validation, the new mock file is immediately usable by mock mode:

```bash
npm run mock
```

The new command's output will appear in the NDJSON stream when targeting the appropriate platform.

## Adding a New Script (Full Workflow)

1. **Write the script**: Create `scripts/ps1/my_command.ps1` (and/or `scripts/bash/my_command.sh`)
   - PowerShell: should output a PSCustomObject; `ConvertTo-Json` is appended automatically if `require_converttojson` is true
   - Bash: must print a single-line JSON document to stdout

2. **Register in commands.json**: Add the name to the `commands` array:
   ```json
   { "commands": ["get_server_stats", "my_command"], ... }
   ```

3. **Configure test server**: Set up `testserver.js` pointing to a server matching your script's platform

4. **Run validation**: `npm validate`
   - First run: executes on test server, saves mock
   - Subsequent runs: skips (mock already exists)

5. **Add to allowed_commands** (in `servers.json`): Add the new command name to the appropriate `allowed_commands` arrays

6. **Run tests**: `npm test` to ensure the full suite still passes

7. **Commit**: Stage the new script, updated `commands.json`, and the generated `mock_data/` file

## Troubleshooting

| Issue | Cause | Fix |
|-------|-------|-----|
| "testserver.js not found" | You didn't create it | `cp testserver.example.js testserver.js` and fill in credentials |
| "ECONNREFUSED" | Test server unreachable | Check network connectivity, firewall, SSH port |
| "Authentication failed" | Wrong credentials | Verify user/password in testserver.js |
| "No output received" (Windows) | PowerShell wrapper issue | Ensure `powershell_wrapper` is true in commands.json |
| "Output is not valid JSON" | Script doesn't produce JSON | Fix the script to output valid JSON |
| "not-validatable" | Platform mismatch | Use a test server matching the script's platform |

## Re-validating After Script Changes

If you modify a script and need to re-capture its mock:

1. Delete the existing mock file: `rm mock_data/ps1/my_command.json`
2. Run `npm validate` again
3. The pipeline will re-execute and save the new output

Or force re-validation by removing the mock and running validate.
