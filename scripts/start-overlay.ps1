# Starts this checkout's overlay, for development: the user's shortcut opens their installed copy (S38 R24). The branded Electron copy on APT main's build, both from build-overlay.mjs, once
# apps/overlay/build/start-check.mjs rebuilt a missing or stale daemon or overlay build (S16 R33, R47). Thin glue: the decisions are the module's.
# PowerShell exception: Start-Process is the user's one-line start of a detached GUI app.
# Usage: pwsh -File scripts/start-overlay.ps1 [-Notice]. -Notice (the user's shortcut, which has no console): a message
# box while a rebuild runs and one when the overlay was not started (S16 R49) or is open already: then nothing is built and
# its daemon is left alone (R33). One that is still closing is waited for. The installed copy open = not started, it says so. The shortcut's command line, no window:
#   C:\Windows\System32\conhost.exe --headless "<pwsh.exe>" -NoProfile -File "<this file>" -Notice
# Exit 0 started or open already, 1 a rebuild failed, the closing overlay stays or the installed copy is open (its reason printed), 2 not built or not checked.
#Requires -Version 7.6
param([switch]$Notice)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-StrictMode -Version 3.0
$root = Split-Path -Parent $PSScriptRoot

# A box in its own process, so it can be closed from here. Started by hand, not by Start-Process -WindowStyle Hidden,
# which would hide the box too.
function Open-Notice([string]$Text) {
  $start = [Diagnostics.ProcessStartInfo]::new([Environment]::ProcessPath)
  $start.UseShellExecute = $false
  foreach ($argument in '-NoProfile', '-File', (Join-Path $PSScriptRoot 'start-notice.ps1'), '-Text', $Text) {
    $start.ArgumentList.Add($argument)
  }
  return [Diagnostics.Process]::Start($start)
}

# The check's 1 and 2 are answers, not errors. Its lines are printed as they come; the last one it said is the reason.
function Invoke-StartCheck([bool]$ShowRebuild) {
  $PSNativeCommandUseErrorActionPreference = $false
  $said = ''
  $box = $null
  try {
    & node (Join-Path $root 'apps\overlay\build\start-check.mjs') 2>&1 | ForEach-Object {
      $line = "$_"
      [Console]::Out.WriteLine($line)
      if ($line.StartsWith('start-overlay: ')) { $said = $line.Substring('start-overlay: '.Length) }
      if ($ShowRebuild -and $null -eq $box -and $line.StartsWith('start-overlay: rebuilding ')) {
        $box = Open-Notice "Exile Workbench is building its new version first. It starts by itself, and this box closes, when that is done.`n`n$said"
      }
    }
    return [pscustomobject]@{ Code = $LASTEXITCODE; Said = $said }
  } finally {
    if ($null -ne $box -and -not $box.HasExited) { $box.Kill() }
  }
}

# Whether this checkout's overlay is 'closed', 'open' or still 'closing'. A quitting overlay has closed its windows, each a
# renderer process, while its main process waits for the daemon; so has one that is just starting, which gets one soon.
function Wait-OverlayClosed([string]$Exe) {
  # The quit gives the daemon up after 90 s (stop-daemon.ts), its last ask may take 10 s more.
  $deadline = (Get-Date).AddSeconds(110)
  while (@(Get-Process -Name 'exile-workbench' -ErrorAction SilentlyContinue | Where-Object Path -EQ $Exe).Count -gt 0) {
    $windows = Get-CimInstance Win32_Process -Filter "Name='exile-workbench.exe'" |
      Where-Object { $_.ExecutablePath -eq $Exe -and "$($_.CommandLine)".Contains('--type=renderer') }
    if (@($windows).Count -gt 0) { return 'open' }
    if ((Get-Date) -gt $deadline) { return 'closing' }
    Start-Sleep -Milliseconds 500
  }
  return 'closed'
}

# The exe of an open installed copy, or null. It holds the data folder, the port and the overlay's lock: a second overlay would end at the lock unseen.
function Get-InstalledOpen {
  Get-Process -Name 'exile-workbench' -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $_.Path) 'ew-install.json')) } |
    Select-Object -First 1 -ExpandProperty Path
}

# Why the overlay was not started, with the exit code; Code 0 = started, or open already.
function Invoke-OverlayStart([bool]$ShowRebuild) {
  $exe = Join-Path $root '.build\bin\electron\exile-workbench.exe'
  $installed = Get-InstalledOpen
  if ($null -ne $installed) {
    return [pscustomobject]@{ Code = 1; Why = "the installed Exile Workbench is open ($installed), and both use one data folder and one port. Fix: quit it from its tray icon, then start this one" }
  }
  $now = Wait-OverlayClosed $exe
  if ($now -eq 'open') {
    if ($ShowRebuild) { (Open-Notice 'Exile Workbench is already open.').WaitForExit() }
    [Console]::Out.WriteLine('start-overlay: Exile Workbench is already open')
    return [pscustomobject]@{ Code = 0; Why = '' }
  }
  if ($now -eq 'closing') {
    return [pscustomobject]@{ Code = 1; Why = 'the last Exile Workbench is still closing. Fix: open Task Manager, on the Details tab end exile-workbench.exe, then start it again' }
  }
  $check = Invoke-StartCheck $ShowRebuild
  if ($check.Code -ne 0) {
    $why = if ($check.Said -eq '') { 'it said nothing, run scripts/start-overlay.ps1 in a terminal to see why' } else { $check.Said }
    return [pscustomobject]@{ Code = $check.Code; Why = "the build check answered $($check.Code): $why" }
  }
  $app = Join-Path $root '.build\vendor\apt\main'
  foreach ($path in $exe, (Join-Path $app 'dist\main.js')) {
    if (-not (Test-Path -LiteralPath $path)) {
      return [pscustomobject]@{ Code = 2; Why = "$path is missing. Fix: node apps/overlay/build/build-overlay.mjs" }
    }
  }
  Start-Process -FilePath $exe -ArgumentList "`"$app`"" -WorkingDirectory $root
  return [pscustomobject]@{ Code = 0; Why = '' }
}

# Every failure ends here, seen: a missing node or an exe Windows refuses is a reason like the others.
$result = try { Invoke-OverlayStart $Notice.IsPresent } catch { [pscustomobject]@{ Code = 2; Why = "$_" } }
if ($result.Code -ne 0) {
  [Console]::Error.WriteLine("start-overlay: not started, $($result.Why)")
  if ($Notice) { (Open-Notice "Exile Workbench was not started.`n`n$($result.Why)").WaitForExit() }
}
exit $result.Code
