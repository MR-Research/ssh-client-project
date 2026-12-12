#!/usr/bin/env bash
# multi_cmd_demo: emits a mixed-type JSON payload exercising the full field
# type system (numbers, percentage strings, categorical, binary, datetimes,
# duration in seconds).
printf '{"Disk Used (GB)": 858.1, "Disk Free (GB)": 461.9, "Disk Usage (%%)": "65.0 %%", "Health": "degraded", "Backup Enabled": "disabled", "Last Check": "%s", "Report Date": "%s", "Check Time": "%s", "Uptime (s)": 468000}\n' \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(date -u +%Y-%m-%d)" "$(date -u +%H:%M:%S)"
