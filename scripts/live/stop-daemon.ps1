# Stops this checkout's daemon on the live port through its own /shutdown route and waits for its PROCESS to exit: the port
# closes right after the drain while daemon.lock is held until the exit; the daemon's stop ceiling is 85 s (S7 R8).
# A daemon of another copy, the user's installed one above all, is named and left alone (S38 R25).
# PowerShell exception: thin glue over one HTTP call and a process wait.
# Usage: pwsh -File scripts/live/stop-daemon.ps1. Prints "down=True|False". Exit 0 down or never this checkout's, 1 still up.
#Requires -Version 7.6
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-StrictMode -Version 3.0

$tokenFile = Join-Path $env:LOCALAPPDATA 'ExileWorkbench\daemon-token'
$listening = { [bool](Get-NetTCPConnection -LocalPort 17860 -State Listen -ErrorAction SilentlyContinue) }
# Under strict mode a property of no connection throws: nothing listening = no owner.
$connection = Get-NetTCPConnection -LocalPort 17860 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
$owner = if ($null -ne $connection) { $connection.OwningProcess } else { $null }
$dist = (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'apps\daemon\dist').ToLowerInvariant()
$command = if ($owner) { "$((Get-CimInstance Win32_Process -Filter "ProcessId=$owner").CommandLine)" } else { '' }
if ($owner -and -not $command.Replace('/', '\').ToLowerInvariant().Contains("$dist\")) {
  "down=True (process $owner on the port is not this checkout's, left alone: $command)"
  exit 0
}
if ($owner -and (Test-Path -LiteralPath $tokenFile)) {
  $headers = @{ 'X-APT-Token' = [IO.File]::ReadAllText($tokenFile).Trim() }
  try { Invoke-WebRequest http://127.0.0.1:17860/shutdown -Method Post -Headers $headers -TimeoutSec 10 | Out-Null }
  catch { Write-Verbose "shutdown route: $($_.Exception.Message)" }
}
$alive = $false
if ($owner) {
  $process = Get-Process -Id $owner -ErrorAction SilentlyContinue
  if ($process) { $alive = -not $process.WaitForExit(90000) }
}
$down = -not (& $listening) -and -not $alive
"down=$down"
exit $(if ($down) { 0 } else { 1 })
