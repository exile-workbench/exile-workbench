# Overlay simulator

Proves the overlay's live paths without PoE2: a fake game window titled `Path of Exile 2` that answers
Ctrl+C like the game, the real overlay (APT main + EE2 renderer from `.build/vendor/apt/main/dist`), the
fake daemon (`../test/fake-daemon.ts`) and real key presses through the OS.

## The isolation rule

A desktop scenario shows windows, takes focus and sends real keys. It never runs on the user's desktop:
the runner refuses it unless both `EW_SIM_ISOLATED=1` and the user is `WDAGUtilityAccount` (the Windows
Sandbox guest account, `isolation.ts`), and the window, overlay, focus and key paths check again. The
isolated desktop is Windows Sandbox (`run-sandbox.ts`). Host scenarios show no window, take no focus, send
no key, never touch the system clipboard and start no process named like a real overlay, so they run anywhere.

Desktop scenarios run only while the user is away from the PC. Microsoft's Windows Sandbox
execution page (learn.microsoft.com, `windows/apps/dev-tools/winapp-cli/sandbox-execution`) states that
"Real input and recording require a connected, nonminimized Sandbox client" and that "A cold connection or
reconnect can briefly take focus": the minimized start below cannot keep a run that sends keys off his screen.
Everything that needs no real key runs hidden instead, in `../test/e2e/`: its wrapper main
(`wrapper-main.ts`) refuses and records every window show or focus, dialog, global shortcut and uiohook key
press, and points the overlay at a random window title, so a running game is never attached to. Pages are
captured with `capturePage({ stayHidden: true })`. Not covered there: the OS key path, the real attach, and
uiohook's global keyboard hook, which still starts and listens.

## Scenarios (`scenarios.ts`, data: a new one is a new entry)

| Name                 | Where   | Paths         | What it proves                                                                                                                                                                                         |
| -------------------- | ------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `copy-answer`        | host    | 3 (part)      | the hidden fake game, given Ctrl+C inside its own page, puts the item fixture on its in-memory board (hidden = no system clipboard)                                                                    |
| `old-overlay-detect` | host    | 5 (part)      | `guardOldOverlay` over the real `tasklist` output, the row of an idle dummy `ew-sim-idle-dummy.exe` renamed `APT Plus.exe` in the injected list, answers `old-overlay`, `hotkeys` after the dummy ends |
| `price-hold`         | sandbox | 1, 2, 3, 4, 6 | Ctrl+D (hold): attach, visible overlay, hotkey fired, uiohook saw the keys, APT's Ctrl+C reached the game, one `/price` for poe2 with the item, panel ok, clipboard = the shown price                  |
| `price-locked`       | sandbox | 1, 2, 3, 4, 6 | the same through Ctrl+Alt+D                                                                                                                                                                            |
| `old-overlay`        | sandbox | 5             | the dummy runs: the notice is shown, no hotkey registered, Ctrl+D sends no `/price`, clipboard untouched                                                                                               |

Paths: 1 attach and show, 2 hotkey through the OS, 3 copy, 4 auto-copy, 5 old overlay, 6 Electron 42
native addons. A path is PROVEN only by desktop checks: host checks prove their part and say so.

## Run

Prerequisites: `node apps/overlay/build/build-overlay.mjs` (APT main build and the Electron binary).

- `node apps/overlay/sim/run.ts --list` names the scenarios.
- `node apps/overlay/sim/run.ts` (or `--host`) runs the host scenarios. `--scenario <name>`, `--all`,
  `--repo <dir>`, `--out <dir>` (default `.build/sim/<scenario>/`: `report.json`, PNGs, logs).
- `node apps/overlay/sim/run-sandbox.ts --i-asked-the-owner`: the sandbox client is a window on the user's
  desktop, so the launcher starts nothing without this flag, given only after the user agreed to the run.
  `sandbox-start.ps1` starts it minimized and not activated: `CreateProcess` with `STARTF_USESHOWWINDOW` and
  `SW_SHOWMINNOACTIVE`, then, since the client may ignore that (unverified), `ShowWindow(SW_SHOWMINNOACTIVE)`
  on every `WindowsSandbox*` window for the whole run, never `SetForegroundWindow`. Without the flag it writes
  `.build/sim-sandbox/ew-sim.wsb` and `logon.cmd` and stops. With it, Windows Sandbox opens on the .wsb (the
  repo mapped read-only at `C:\ew\repo`, the out folder read-write at `C:\ew\out`, no network, no clipboard
  sharing), the launcher waits for `exit-code.txt` (`--timeout-min`, default 15) and prints PROVEN / NOT
  PROVEN per path. On a timeout or Ctrl+C it ends the minimizer and every `WindowsSandbox*` process that
  appeared after its start, by PID tree (whether that also ends the guest VM is unverified). Inside,
  `logon.cmd` sets `EW_SIM_ISOLATED=1`, runs `run.ts --all` with the repo's pinned `tools/node/node.exe` and
  the overlay's Electron dist, then shuts the sandbox down.
- Test: `sim.e2e.test.ts` runs the guard and the sandbox config always, the host scenarios with
  `EW_SIM=1`, and `price-hold` only with `EW_SIM=1` inside the sandbox.
- `poe1-sim.e2e.test.ts` (S24 AC22, `EW_SIM=1`, host only): two real hidden starts on one temp app-data
  folder through the e2e harness (`../test/e2e/overlay-app.ts` `startSecond`); the second, flagged with the
  other game, ends on the shared single-instance lock with no window, no choice-file write and no presence
  post, the first keeps its profile. Beside it, S24 AC20 in part: an unflagged start (the e2e harness's `game: null`)
  next to hidden fake games titled `Path of Exile` and `Path of Exile 2` chooses by the real windows (Electron's only), else the
  last choice. The tray's game switch from each profile (the wrapper's tray-click mark) exits the instance and its
  relaunch starts with the other `--game=` on the same folders; the harness then ends the relaunched one.

Exit codes: 0 every check passed (sandbox launcher: every path proven), 1 a check failed, 2 did not run.

## How the overlay is observed

`overlay-host.ts` runs APT main behind a wrapper that only listens: `electron-overlay-window` attach,
focus and blur events, `uiohook-napi` keydowns, `globalShortcut` registrations and firings,
`dialog.showMessageBox` (the old-overlay notice), and the window list on request. The panel is read over
CDP. The fake game takes the screenshot (`desktopCapturer`, cropped to its window, so the overlay on top
is in it) and reads the clipboard.

## What it cannot prove

- The real game's window: its class, fullscreen modes, DPI scaling, or a game run as administrator
  (`hasAccess: false`).
- PoE2's own Ctrl+C: its timing, the advanced (Alt) copy text. The fake answers instantly with a fixture.
- Real input hardware: keys come from SendInput (injected), which `RegisterHotKey` and the
  low-level hook may treat differently from a keyboard.
- The real daemon and real prices: the fake daemon answers a contract fixture.
- A minimized client may starve the guest (unverified for Sandbox, known for RDP:
  `RemoteDesktop_SuppressWhenMinimized`): the guest may stop rendering and SendInput may go nowhere. A
  desktop scenario then fails its check "the sent keys reached the guest desktop" (keys sent, no hook
  event within 5 s) and every path it proves reads NOT PROVEN with that reason, instead of hanging.
- Untested in a sandbox yet: the process names `sandbox-start.ps1` minimizes (`WindowsSandbox*`), whether pnpm's relative symlinks under the read-only mapped repo resolve,
  and whether Electron's GPU-less start works there.

## Notes for readers of APT

- The price hotkey goes through Electron's `globalShortcut` (`Shortcuts.ts` `register`), not
  `uiohook-napi`. uiohook presses the copy keys (`keyToggle` / `keyTap`) and listens for keydown, wheel.
- Hotkeys are registered only while the game window is the active one (`active-change` from
  `electron-overlay-window`), so a desktop scenario must bring the fake game to the foreground.
