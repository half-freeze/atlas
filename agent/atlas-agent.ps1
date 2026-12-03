# atlas-agent for Windows - reports this PC's health to Homelab Atlas. It ONLY reports:
# it accepts no commands and changes nothing on this PC.
#
#   powershell -ExecutionPolicy Bypass -File atlas-agent.ps1 -Mode print   # show the report
#   powershell -ExecutionPolicy Bypass -File atlas-agent.ps1 -Mode once    # send one report
#   powershell -ExecutionPolicy Bypass -File atlas-agent.ps1 -Mode loop    # keep sending (the scheduled task runs this)
#   powershell -ExecutionPolicy Bypass -File atlas-agent.ps1 -Mode event -Job "Nightly copy" -Message "Copying" [-Status done] [-Item nas]
#                                                                          # tell Atlas a step of a job happened
#
# Settings: C:\ProgramData\AtlasAgent\config.json  {"url": "http://192.0.2.20:8080", "token": "atl_...", "interval": 60}
param([ValidateSet('print', 'once', 'loop', 'event', 'version')][string]$Mode = 'once', [string]$Job = '', [string]$Message = '', [ValidateSet('running', 'done', 'failed')][string]$Status = 'running', [string]$Item = '')
$ErrorActionPreference = 'Continue'
$AgentVersion = '1.3.0'
$Dir = Join-Path $env:ProgramData 'AtlasAgent'
$Cfg = @{ url = $env:ATLAS_URL; token = $env:ATLAS_TOKEN; interval = 60 }
$cfgFile = Join-Path $Dir 'config.json'
if (Test-Path $cfgFile) { $j = Get-Content $cfgFile -Raw | ConvertFrom-Json; foreach ($k in 'url', 'token', 'interval') { if ($j.$k) { $Cfg[$k] = $j.$k } } }

function Get-Updates {
  # Searching Windows Update is slow, so do it at most once an hour.
  $cache = Join-Path $Dir 'updates.json'
  if ((Test-Path $cache) -and ((Get-Date) - (Get-Item $cache).LastWriteTime).TotalMinutes -lt 60) { return Get-Content $cache -Raw | ConvertFrom-Json }
  $count = 0; $sec = 0
  try {
    $s = (New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher().Search('IsInstalled=0 and IsHidden=0')
    $count = $s.Updates.Count
    foreach ($u in $s.Updates) { if ($u.MsrcSeverity -in 'Critical', 'Important') { $sec++ } }
  } catch { }
  $reboot = Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired'
  $o = [ordered]@{ count = $count; security = $sec; reboot_required = $reboot }
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  $o | ConvertTo-Json | Set-Content $cache
  return $o
}

function Get-Schedules {
  # Your own scheduled tasks (Task Scheduler), not the ones Windows and apps bring.
  try {
    @(Get-ScheduledTask -ErrorAction Stop | Where-Object { $_.TaskPath -notmatch '^\\(Microsoft|Mozilla|GoogleSystem|Apple|Adobe|NVIDIA|Intel|OneDrive)' -and $_.State -ne 'Disabled' } | Select-Object -First 40 | ForEach-Object {
      $i = $_ | Get-ScheduledTaskInfo -ErrorAction SilentlyContinue
      $a = @($_.Actions)[0]
      $t = @($_.Triggers)[0]
      $when = if ($t) { ($t.CimClass.CimClassName -replace '^MSFT_Task|Trigger$', '') + $(if ($t.StartBoundary) { ' ' + ([datetime]$t.StartBoundary).ToString('HH:mm') } else { '' }) } else { '' }
      [ordered]@{ kind = 'task'; name = ($_.TaskPath + $_.TaskName); schedule = $when; user = [string]$_.Principal.UserId
        command = (([string]$a.Execute + ' ' + [string]$a.Arguments).Trim()); next = $(if ($i.NextRunTime) { $i.NextRunTime.ToString('s') } else { '' })
        last = $(if ($i.LastRunTime -and $i.LastRunTime.Year -gt 2000) { $i.LastRunTime.ToString('s') } else { '' })
        result = $(if ($null -eq $i.LastTaskResult -or $i.LastTaskResult -eq 267011) { '' } elseif ($i.LastTaskResult -eq 0) { 'success' } else { '0x{0:X}' -f $i.LastTaskResult }) }
    })
  } catch { @() }
}

function Get-Report {
  $os = Get-CimInstance Win32_OperatingSystem
  $cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
  $cores = (Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum
  $disks = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { [ordered]@{ mount = $_.DeviceID; total = [int64]$_.Size; used = [int64]($_.Size - $_.FreeSpace) } })
  $failed = @(Get-Service | Where-Object { $_.StartType -eq 'Automatic' -and $_.Status -ne 'Running' -and $_.Name -notmatch '^(gupdate|edgeupdate|sppsvc|RemoteRegistry|MapsBroker|wuauserv|BITS|TrustedInstaller|clr_optimization)' } | Select-Object -First 30 | ForEach-Object { $_.Name })
  $procs = @{}; Get-Process | ForEach-Object { $procs[$_.Id] = $_.ProcessName }
  $ports = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Sort-Object LocalPort -Unique | Select-Object -First 80 | ForEach-Object { [ordered]@{ proto = 'tcp'; address = $_.LocalAddress; port = [int]$_.LocalPort; process = $procs[[int]$_.OwningProcess] } })
  $users = @()
  try { $users = @((quser 2>$null) | Select-Object -Skip 1 | ForEach-Object { $p = ($_.Trim() -replace '\s{2,}', '|').Split('|'); [ordered]@{ name = $p[0].TrimStart('>'); tty = $p[1]; since = $p[-1]; from = '' } }) } catch { }
  $ips = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' } | Select-Object -First 8 | ForEach-Object { $_.IPAddress })
  $containers = @()
  if (Get-Command docker -ErrorAction SilentlyContinue) {
    try { $containers = @((docker ps -a --format '{{.Names}}|{{.Image}}|{{.State}}|{{.Status}}|{{.Ports}}' 2>$null) | Where-Object { $_ } | ForEach-Object { $p = $_.Split('|'); [ordered]@{ name = $p[0]; image = $p[1]; state = $p[2]; status = $p[3]; ports = $p[4] } }) } catch { }
  }
  [ordered]@{
    agent_version = $AgentVersion; platform = 'windows'; kind = 'host'; hostname = $env:COMPUTERNAME
    os = $os.Caption; kernel = $os.Version; uptime = [int]((Get-Date) - $os.LastBootUpTime).TotalSeconds; interval = [int]$Cfg.interval
    cpu = [ordered]@{ percent = [int]$cpu; load1 = 0; cores = [int]$cores }
    memory = [ordered]@{ total = [int64]$os.TotalVisibleMemorySize * 1024; used = [int64]($os.TotalVisibleMemorySize - $os.FreePhysicalMemory) * 1024 }
    ips = $ips; disks = $disks; failed_services = $failed; containers = $containers; users = $users; ports = $ports; schedules = @(Get-Schedules); updates = Get-Updates
  }
}

function Send-Report {
  if (-not $Cfg.url -or -not $Cfg.token) { Write-Error "Set url and token in $cfgFile"; return $false }
  $body = Get-Report | ConvertTo-Json -Depth 5 -Compress
  try {
    Invoke-RestMethod -Method Post -Uri ("{0}/api/agent/report" -f $Cfg.url.TrimEnd('/')) -Headers @{ Authorization = "Bearer $($Cfg.token)" } -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 20 | Out-Null
    return $true
  } catch { Write-Warning "atlas-agent: report failed: $($_.Exception.Message)"; return $false }
}

function Send-Event {
  if (-not $Cfg.url -or -not $Cfg.token) { Write-Error "Set url and token in $cfgFile"; return }
  if (-not $Job) { Write-Error 'Usage: -Mode event -Job "Job name" -Message "What happened" [-Status running|done|failed] [-Item name]'; return }
  $body = [ordered]@{ job = $Job; message = $Message; status = $Status; item = $Item; hostname = $env:COMPUTERNAME } | ConvertTo-Json -Compress
  Invoke-RestMethod -Method Post -Uri ("{0}/api/activity" -f $Cfg.url.TrimEnd('/')) -Headers @{ Authorization = "Bearer $($Cfg.token)" } -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 15 | Out-Null
}

switch ($Mode) {
  'version' { $AgentVersion }
  'event' { Send-Event }
  'print' { Get-Report | ConvertTo-Json -Depth 5 }
  'once' { if (Send-Report) { 'Report sent.' } }
  'loop' { while ($true) { Send-Report | Out-Null; Start-Sleep -Seconds ([int]$Cfg.interval) } }
}
