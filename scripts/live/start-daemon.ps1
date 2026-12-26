# Starts the live daemon on this machine, hidden, from apps/daemon/dist, and waits for its /status.
# It starts through ShellExecute (Start-Process with no redirection), so it inherits no handle of the caller: a
# background call running this script ends with the script, never with the daemon. 12.12.2026: a redirected start
# kept a landing's call alive 30 minutes after the landing had failed. The daemon keeps its own log in its data folder.
# The daemon starts and stops with the overlay (S6 R25, 23.12.2026): with no overlay open this starts nothing, so a rollout
# while Exile Workbench is closed leaves it closed. settings.json's daemon.keepRunning, or -Alone, starts it without one:
# it runs until an overlay that is opened later quits, or until stop-daemon.ps1.
# PowerShell exception: Start-Process is the one-line detached start of a process on Windows.
# Usage: pwsh -File scripts/live/start-daemon.ps1 [-Alone]. Prints "up=True|False" and why. Exit 0 up, 1 not up in 60 s,
# 2 not built, 3 not started: no overlay runs, the open one is another copy's, or an installed copy exists (S38 R25; -Alone passes the last).
#Requires -Version 7.6
[CmdletBinding()]
param([switch]$Alone)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-StrictMode -Version 3.0

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$up = { try { (Invoke-WebRequest http://127.0.0.1:17860/status -TimeoutSec 3).StatusCode -eq 200 } catch { $false } }
if (& $up) {
  # Named, so that a start of this checkout's never passes for one while the installed copy's answers (S38 R25).
  $holder = Get-NetTCPConnection -LocalPort 17860 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  $command = if ($null -ne $holder) { (Get-CimInstance Win32_Process -Filter "ProcessId=$($holder.OwningProcess)").CommandLine } else { 'its process is not known' }
  "up=True (already running: $command)"
  exit 0
}
$data = Join-Path $env:LOCALAPPDATA 'ExileWorkbench'
# A file that is missing or does not parse keeps nothing running, as for the overlay's quit.
$keepRunning = try {
  $settings = Get-Content -LiteralPath (Join-Path $data 'settings.json') -Raw -ErrorAction Stop | ConvertFrom-Json -AsHashtable
  ($settings['daemon'] ?? @{})['keepRunning'] -eq $true
} catch { $false }
$overlays = @(Get-Process -Name 'exile-workbench' -ErrorAction SilentlyContinue)
$foreign = @($overlays | Where-Object { "$($_.Path)" -ne (Join-Path $root '.build\bin\electron\exile-workbench.exe') })
if ($foreign.Count -gt 0) {
  "up=False (not started: the open Exile Workbench is another copy, $($foreign[0].Path), and starts its own daemon)"
  exit 3
}
if (-not $Alone -and (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'Programs\ExileWorkbench\current'))) {
  'up=False (not started: his installed copy starts its own daemon; -Alone starts this one on his data)'
  exit 3
}
if (-not $Alone -and -not $keepRunning -and $overlays.Count -eq 0) {
  'up=False (not started: no overlay runs, the daemon starts and stops with it; -Alone starts one without)'
  exit 3
}
$entry = Join-Path $root 'apps\daemon\dist\daemon.mjs'
if (-not (Test-Path -LiteralPath $entry)) {
  [Console]::Error.WriteLine("start-daemon: $entry is missing. Fix: build the daemon first")
  exit 2
}
# The folder is named, as the overlay's own start names it: a quit knows by it whose daemon a starting one is.
Start-Process -FilePath node -ArgumentList "`"$entry`" --data-dir `"$data`"" -WorkingDirectory $root -WindowStyle Hidden
$deadline = (Get-Date).AddSeconds(60)
while (-not (& $up) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
$ok = & $up
"up=$ok"
exit $(if ($ok) { 0 } else { 1 })
