# 1. Get Uptime
$os = Get-CimInstance -ClassName Win32_OperatingSystem
$uptime = (Get-Date) - $os.LastBootUpTime
$uptimeString = "{0} Days, {1} Hours, {2} Minutes" -f $uptime.Days, $uptime.Hours, $uptime.Minutes

# 2. Get CPU Usage (Takes a 1-second sample for accuracy)
$cpu = (Get-Counter -Counter "\Processor(_Total)\% Processor Time" -SampleInterval 1 -MaxSamples 1).CounterSamples.CookedValue
$cpuRounded = [Math]::Round($cpu, 2)

# 3. Get RAM Usage
$totalRam = [Math]::Round($os.TotalVisibleMemorySize / 1GB, 2) # Converts KB to GB
$freeRam  = [Math]::Round($os.FreePhysicalMemory / 1GB, 2)
$usedRam  = [Math]::Round($totalRam - $freeRam, 2)
$ramPercent = [Math]::Round(($usedRam / $totalRam) * 100, 2)

# Output Results
[PSCustomObject]@{
    "CPU Usage (%)"   = "$cpuRounded %"
    "RAM Total (GB)"  = $totalRam
    "RAM Used (GB)"   = $usedRam
    "RAM Free (GB)"   = $freeRam
    "RAM Usage (%)"   = "$ramPercent %"
    "System Uptime"   = $uptimeString
} | ConvertTo-Json