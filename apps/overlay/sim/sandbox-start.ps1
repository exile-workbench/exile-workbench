# Starts Windows Sandbox on a .wsb minimized and not activated. Layer 1: CreateProcess with STARTF_USESHOWWINDOW and
# wShowWindow = SW_SHOWMINNOACTIVE. The client may ignore it (unverified: WindowsSandbox.exe hands off to its client
# process), so layer 2 minimizes every WindowsSandbox* window by handle with ShowWindow(SW_SHOWMINNOACTIVE) for
# -WatchSeconds. It never calls SetForegroundWindow. Prints "started pid <n>" first.
# Usage: pwsh -NoProfile -File sandbox-start.ps1 -Wsb <path> [-WatchSeconds 90]. Exit 0 started, 2 did not run.
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [string]$Wsb,
  [int]$WatchSeconds = 90
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$exe = 'C:\Windows\System32\WindowsSandbox.exe'
if (-not (Test-Path -LiteralPath $exe)) { "did not run: $exe is missing"; exit 2 }
if (-not (Test-Path -LiteralPath $Wsb)) { "did not run: $Wsb is missing"; exit 2 }

Add-Type -Namespace EwSim -Name Win32 -MemberDefinition @'
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct STARTUPINFO {
  public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
  public int dwX; public int dwY; public int dwXSize; public int dwYSize; public int dwXCountChars; public int dwYCountChars;
  public int dwFillAttribute; public int dwFlags; public short wShowWindow; public short cbReserved2;
  public System.IntPtr lpReserved2; public System.IntPtr hStdInput; public System.IntPtr hStdOutput; public System.IntPtr hStdError;
}
[StructLayout(LayoutKind.Sequential)]
public struct PROCESS_INFORMATION { public System.IntPtr hProcess; public System.IntPtr hThread; public int dwProcessId; public int dwThreadId; }
[DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern bool CreateProcess(string lpApplicationName, System.Text.StringBuilder lpCommandLine, System.IntPtr lpProcessAttributes,
  System.IntPtr lpThreadAttributes, bool bInheritHandles, int dwCreationFlags, System.IntPtr lpEnvironment, string lpCurrentDirectory,
  ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);
[DllImport("kernel32.dll")] public static extern bool CloseHandle(System.IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr hWnd, int nCmdShow);
[DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr hWnd);
'@
$SW_SHOWMINNOACTIVE = 7
$STARTF_USESHOWWINDOW = 1

$si = New-Object EwSim.Win32+STARTUPINFO
$si.cb = [Runtime.InteropServices.Marshal]::SizeOf($si)
$si.dwFlags = $STARTF_USESHOWWINDOW
$si.wShowWindow = $SW_SHOWMINNOACTIVE
$pi = New-Object EwSim.Win32+PROCESS_INFORMATION
$line = [Text.StringBuilder]::new("`"$exe`" `"$Wsb`"")
# PowerShell binds $null to a .NET string parameter as "", and CreateProcess refuses an empty lpCurrentDirectory with
# Win32 error 123 (ERROR_INVALID_NAME). [NullString]::Value passes a real null: the caller's directory.
if (-not [EwSim.Win32]::CreateProcess($exe, $line, [IntPtr]::Zero, [IntPtr]::Zero, $false, 0, [IntPtr]::Zero, [NullString]::Value, [ref]$si, [ref]$pi)) {
  "did not run: CreateProcess failed with Win32 error $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"
  exit 2
}
[void][EwSim.Win32]::CloseHandle($pi.hThread)
[void][EwSim.Win32]::CloseHandle($pi.hProcess)
"started pid $($pi.dwProcessId)"

$seen = @{}
$end = (Get-Date).AddSeconds($WatchSeconds)
while ((Get-Date) -lt $end) {
  foreach ($p in @(Get-Process | Where-Object { $_.ProcessName -like 'WindowsSandbox*' -and $_.MainWindowHandle -ne 0 })) {
    if (-not [EwSim.Win32]::IsIconic($p.MainWindowHandle)) {
      [void][EwSim.Win32]::ShowWindow($p.MainWindowHandle, $SW_SHOWMINNOACTIVE)
      if (-not $seen.ContainsKey($p.Id)) { "minimized $($p.ProcessName) pid $($p.Id)"; $seen[$p.Id] = $true }
    }
  }
  Start-Sleep -Milliseconds 250
}
if ($seen.Count -eq 0) { 'note: no WindowsSandbox* window needed minimizing' }
exit 0
