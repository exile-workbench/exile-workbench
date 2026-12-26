# Shows the user one message box over the other windows and ends when it is closed (S16 R49). start-overlay.ps1 -Notice
# starts it: his shortcut has no console to print to.
# PowerShell exception: the one native box the repo can show with no Electron build and nothing to compile.
# Usage: pwsh -File scripts/start-notice.ps1 -Text '<text>'. Exit 0 closed, 1 the box was not shown.
#Requires -Version 7.6
param([Parameter(Mandatory)][ValidateNotNullOrEmpty()][string]$Text)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-StrictMode -Version 3.0
Add-Type -AssemblyName System.Windows.Forms
# A topmost owner, never shown itself: a box of a process with no window opens behind the others. MB_TOPMOST cast to
# MessageBoxOptions instead showed no box and no error (13.12.2026, pwsh 7.7.1).
$owner = [System.Windows.Forms.Form]@{ TopMost = $true }
$answer = [System.Windows.Forms.MessageBox]::Show($owner, $Text, 'Exile Workbench', 'OK', 'Information')
if ($answer -ne 'OK') { throw "start-notice: the box was not shown, Windows answered $answer" }
