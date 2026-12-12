# multi_cmd_demo: emits a mixed-type JSON payload exercising the full field
# type system (numbers, percentage strings, categorical, binary, datetimes,
# duration in seconds).
$payload = [PSCustomObject]@{
  'Disk Used (GB)'  = 412.7
  'Disk Free (GB)'  = 307.3
  'Disk Usage (%)'  = '57.2 %'
  'Health'          = 'healthy'        # healthy | degraded | critical
  'Backup Enabled'  = 'enabled'        # enabled | disabled
  'Last Check'      = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  'Report Date'     = (Get-Date).ToString('yyyy-MM-dd')
  'Check Time'      = (Get-Date).ToString('HH:mm:ss')
  'Uptime (s)'      = 10986120        # elapsed seconds (sample: 127d 3h 42m)
}
$payload | ConvertTo-Json
