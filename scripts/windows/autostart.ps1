# Helper for the .bat files. Manages the Windows Scheduled Task that runs the app at startup,
# and the Windows Firewall rule for port 3000.
#   -Action install | uninstall | stop | start | status
param(
  [Parameter(Mandatory = $true)][ValidateSet('install', 'uninstall', 'stop', 'start', 'status')][string]$Action,
  [string]$AppDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
)
$ErrorActionPreference = 'Stop'
$TaskName = 'Mechaneches Meeting System'
$RuleName = 'Mechaneches Meeting System (TCP 3000)'
$Port = 3000
$AppDir = $AppDir.TrimEnd('\')

function Stop-AppProcesses {
  # Stop the task and any node.exe still running this app's files.
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  }
  $procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like "*$AppDir*" }
  foreach ($p in $procs) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
}

# Accounts by their fixed number (SID), so this also works on Windows in other languages.
$SidAdmins = 'S-1-5-32-544'; $SidSystem = 'S-1-5-18'; $SidUsers = 'S-1-5-32-545'; $SidLocalService = 'S-1-5-19'
function Get-AccountName([string]$Sid) {
  (New-Object System.Security.Principal.SecurityIdentifier $Sid).Translate([System.Security.Principal.NTAccount]).Value
}

function Invoke-Icacls([string[]]$IcaclsArgs) {
  $out = & icacls.exe @IcaclsArgs
  if ($LASTEXITCODE -ne 0) { throw "Could not set the permissions of the app folder: $out" }
}

function Lock-AppFolder {
  # Only administrators may change the app. Everyone else (and the app itself) may only read it.
  # The data folder: the app (Local Service) may change it; apart from administrators nobody may even
  # read it, because it holds the database and the online-database password.
  $data = Join-Path $AppDir 'data'
  New-Item -ItemType Directory -Force -Path $data | Out-Null
  Write-Host 'Locking the app folder so only administrators can change it (this can take a minute)...'
  $a = "*$SidAdmins"; $s = "*$SidSystem"; $u = "*$SidUsers"; $l = "*$SidLocalService"
  Invoke-Icacls @($AppDir, '/reset', '/T', '/C', '/Q')
  Invoke-Icacls @($AppDir, '/setowner', $a, '/T', '/C', '/Q')
  Invoke-Icacls @($AppDir, '/inheritance:r', '/grant:r', "${a}:(OI)(CI)F", "${s}:(OI)(CI)F", "${u}:(OI)(CI)RX", "${l}:(OI)(CI)RX", '/Q')
  Invoke-Icacls @($data, '/inheritance:r', '/grant:r', "${a}:(OI)(CI)F", "${s}:(OI)(CI)F", "${l}:(OI)(CI)M", '/Q')
  Write-Host 'App folder locked: only administrators can change it.' -ForegroundColor Green
}

function Test-App {
  try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "http://localhost:$Port/api/auth/status" | Out-Null; return $true }
  catch { return $false }
}

function Show-Addresses {
  Write-Host ''
  Write-Host 'Office computers can open the app at:' -ForegroundColor Cyan
  Write-Host "   http://$($env:COMPUTERNAME):$Port" -ForegroundColor Cyan
  $ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' }
  foreach ($ip in $ips) { Write-Host "   http://$($ip.IPAddress):$Port   (if the name does not work)" }
  Write-Host ''
}

switch ($Action) {
  'install' {
    $node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
    if (-not $node) { throw 'Node.js was not found. Install the LTS version from https://nodejs.org first.' }
    # The app runs as the low-rights Windows account "Local Service", which cannot open anyone's personal folders.
    $usersDir = Join-Path $env:SystemDrive 'Users'
    if ($AppDir -like "$usersDir\*") {
      throw "The app folder is inside a personal folder ($AppDir). Move it to C:\MechanechesApp first, then run INSTALL-AUTOSTART.bat from there."
    }
    if ($node -like "$usersDir\*") {
      throw "Node.js is installed only for one person ($node). Install it from https://nodejs.org (the normal installer, for everyone) and try again."
    }
    $supervisor = Join-Path $AppDir 'scripts\supervisor.js'

    Stop-AppProcesses
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Lock-AppFolder

    $taskAction = New-ScheduledTaskAction -Execute $node -Argument "`"$supervisor`"" -WorkingDirectory $AppDir
    $trigger    = New-ScheduledTaskTrigger -AtStartup
    # Low rights: "Local Service" can run the app and change only the data folder (see Lock-AppFolder),
    # not the rest of the computer (was SYSTEM = full control).
    $principal  = New-ScheduledTaskPrincipal -UserId (Get-AccountName $SidLocalService) -LogonType ServiceAccount -RunLevel Limited
    $settings   = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
                    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
                    -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName $TaskName -Action $taskAction -Trigger $trigger -Principal $principal -Settings $settings `
      -Description "Runs the Mechaneches Meeting Scheduling System (port $Port) from $AppDir. Starts when the computer starts; restarts if it stops." | Out-Null
    Write-Host "Startup task '$TaskName' registered." -ForegroundColor Green

    Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -DisplayName $RuleName -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port `
      -Profile Private, Domain -Description 'Lets office computers on the school network open the Mechaneches app.' | Out-Null
    Write-Host "Firewall opened for port $Port (private and school-domain networks only, not public networks)." -ForegroundColor Green

    Start-ScheduledTask -TaskName $TaskName
    Write-Host 'Starting the app...'
    $ok = $false
    for ($i = 0; $i -lt 20 -and -not $ok; $i++) { Start-Sleep -Seconds 1; $ok = Test-App }
    if ($ok) { Write-Host 'The app is running.' -ForegroundColor Green; Show-Addresses }
    else { Write-Host "The task was registered, but the app did not answer yet. Check the log files in $AppDir\data\logs" -ForegroundColor Yellow }
  }
  'uninstall' {
    Stop-AppProcesses
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    Write-Host 'Automatic start removed and firewall rule deleted. Your data (the data folder) was NOT touched.' -ForegroundColor Green
    Write-Host 'The app folder stays locked: to start the app by hand, right-click START-APP.bat -> Run as administrator.'
  }
  'stop' { Stop-AppProcesses; Write-Host 'App stopped.' }
  'start' {
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
      Start-ScheduledTask -TaskName $TaskName
      $ok = $false
      for ($i = 0; $i -lt 20 -and -not $ok; $i++) { Start-Sleep -Seconds 1; $ok = Test-App }
      if ($ok) { Write-Host 'The app is running again.' -ForegroundColor Green } else { Write-Host 'The app did not answer yet - check data\logs.' -ForegroundColor Yellow }
    } else { Write-Host 'Automatic start is not installed. Use START-APP.bat to run the app.' }
  }
  'status' {
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }
  }
}
