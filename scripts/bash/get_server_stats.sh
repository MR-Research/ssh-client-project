#!/bin/bash
# Force C locale so awk/printf always use '.' as decimal separator
# (prevents '61,31' on pt_BR/de_DE systems which would break JSON parsing)
export LC_ALL=C
# get_server_stats.sh — Linux server stats (CPU, RAM, uptime)
#
# Bash equivalent of scripts/ps1/get_server_stats.ps1.
# By contract it prints a single-line JSON document with exactly these keys/types:
#   "CPU Usage (%)"     : string  (e.g. "12.34 %")
#   "RAM Total (GB)"    : number  (2 decimal places)
#   "RAM Used (GB)"     : number  (2 decimal places)
#   "RAM Free (GB)"     : number  (2 decimal places)
#   "RAM Usage (%)"     : string  (e.g. "44.27 %")
#   "System Uptime"     : string  (e.g. "42 Days, 7 Hours, 15 Minutes")
#
# Uses only shell builtins + coreutils + awk (no jq, no python).
# The body is intentionally POSIX sh compatible (no bash arrays / no
# bash-specific syntax): when sent over SSH exec it runs under the remote
# user's login shell, which may be bash, zsh (1-based arrays) or sh.

# ── CPU Usage (%) ─────────────────────────────────────────────────────────
# Sample /proc/stat twice, 1 s apart, compute usage from the delta.
# /proc/stat cpu line: cpu user nice system idle iowait irq softirq steal [guest ...]
read -r _ user1 nice1 system1 idle1 iowait1 irq1 softirq1 steal1 _ < /proc/stat
sleep 1
read -r _ user2 nice2 system2 idle2 iowait2 irq2 softirq2 steal2 _ < /proc/stat

d_user=$(( user2 - user1 ))
d_nice=$(( nice2 - nice1 ))
d_system=$(( system2 - system1 ))
d_idle=$(( idle2 - idle1 ))
d_iowait=$(( iowait2 - iowait1 ))
d_irq=$(( irq2 - irq1 ))
d_softirq=$(( softirq2 - softirq1 ))
d_steal=$(( steal2 - steal1 ))

d_total=$(( d_user + d_nice + d_system + d_idle + d_iowait + d_irq + d_softirq + d_steal ))
d_idle_total=$(( d_idle + d_iowait ))

if [ "$d_total" -le 0 ]; then
    cpu_usage="0.00"
else
    cpu_usage=$(awk "BEGIN{printf \"%.2f\", 100 * (1 - $d_idle_total / $d_total)}")
fi

# ── RAM (Total / Used / Free in GB, Usage %) ─────────────────────────────
# /proc/meminfo values are in kB.
mem_total_kb=$(awk '/^MemTotal:/{print $2}' /proc/meminfo)
mem_available_kb=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)

# Fall back to MemFree if MemAvailable is absent
if [ -z "$mem_available_kb" ]; then
    mem_available_kb=$(awk '/^MemFree:/{print $2}' /proc/meminfo)
fi

mem_used_kb=$(( mem_total_kb - mem_available_kb ))

gb_divisor=1048576  # 1024^3

ram_total_gb=$(awk "BEGIN{printf \"%.2f\", $mem_total_kb / $gb_divisor}")
ram_used_gb=$(awk "BEGIN{printf \"%.2f\", $mem_used_kb / $gb_divisor}")
ram_free_gb=$(awk "BEGIN{printf \"%.2f\", $mem_available_kb / $gb_divisor}")

if [ "$mem_total_kb" -le 0 ]; then
    ram_pct="0.00"
else
    ram_pct=$(awk "BEGIN{printf \"%.2f\", ($mem_used_kb / $mem_total_kb) * 100}")
fi
ram_usage="${ram_pct} %"

# ── System Uptime (days, hours, minutes) ──────────────────────────────────
# /proc/uptime: first field is seconds (may be fractional)
uptime_sec_raw=$(awk '{print $1}' /proc/uptime)
uptime_sec=$(( ${uptime_sec_raw%.*} ))  # integer truncation

uptime_days=$(( uptime_sec / 86400 ))
uptime_rem=$(( uptime_sec % 86400 ))
uptime_hours=$(( uptime_rem / 3600 ))
uptime_rem=$(( uptime_rem % 3600 ))
uptime_minutes=$(( uptime_rem / 60 ))

# ── Print JSON (single line, valid) ──────────────────────────────────────
# Keys with special chars: "CPU Usage (%)" and "RAM Usage (%)"
# Use printf with %s for string values, bare numbers for numeric.
printf '{"CPU Usage (%%)":"%s %%","RAM Total (GB)":%s,"RAM Used (GB)":%s,"RAM Free (GB)":%s,"RAM Usage (%%)":"%s %%","System Uptime":"%d Days, %d Hours, %d Minutes"}\n' \
    "$cpu_usage" \
    "$ram_total_gb" \
    "$ram_used_gb" \
    "$ram_free_gb" \
    "$ram_pct" \
    "$uptime_days" \
    "$uptime_hours" \
    "$uptime_minutes"
