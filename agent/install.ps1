# Install (or update) the atlas-agent on Windows. Open PowerShell **as Administrator** and run:
#
#   $env:ATLAS_URL='http://<atlas>:8080'; $env:ATLAS_TOKEN='atl_...'; irm http://<atlas>:8080/agent/install.ps1 | iex
#
# Remove it again (as Administrator):
#   Unregister-ScheduledTask -TaskName 'Atlas agent' -Confirm:$false; Remove-Item -Recurse -Force "$env:ProgramData\AtlasAgent"
$ErrorActionPreference = 'Stop'
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Open PowerShell as Administrator (right-click → Run as administrator) and try again.' }
if (-not $env:ATLAS_URL -or -not $env:ATLAS_TOKEN) { throw 'Set $env:ATLAS_URL and $env:ATLAS_TOKEN first (Atlas → Settings → Agents → Add a machine shows the exact line).' }
$Dir = Join-Path $env:ProgramData 'AtlasAgent'
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
Write-Host "==> Downloading atlas-agent from $($env:ATLAS_URL)"
Invoke-WebRequest -UseBasicParsing -Uri ("{0}/agent/atlas-agent.ps1" -f $env:ATLAS_URL.TrimEnd('/')) -OutFile (Join-Path $Dir 'atlas-agent.ps1')
[ordered]@{ url = $env:ATLAS_URL.TrimEnd('/'); token = $env:ATLAS_TOKEN; interval = 60 } | ConvertTo-Json | Set-Content (Join-Path $Dir 'config.json')
# Only administrators and SYSTEM may read the folder (it holds the token).
icacls $Dir /inheritance:r /grant:r 'Administrators:(OI)(CI)F' 'SYSTEM:(OI)(CI)F' | Out-Null
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ("-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"{0}`" -Mode loop" -f (Join-Path $Dir 'atlas-agent.ps1'))
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName 'Atlas agent' -Action $action -Trigger $trigger -Settings $settings -User 'SYSTEM' -RunLevel Highest -Force | Out-Null
Start-ScheduledTask -TaskName 'Atlas agent'
Write-Host '==> Sending a first report'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Dir 'atlas-agent.ps1') -Mode once
Write-Host 'Done. This PC now shows on the Atlas map (as an AI guess if Atlas did not know it yet).'
