# Overlay

APT main hosting EE2's renderer and our price panel (S6). Vendored trees: [`VENDOR.md`](VENDOR.md).

- Build: `node apps/overlay/build/build-overlay.mjs`. It brands the exes first
  (`.build/bin/electron/exile-workbench.exe`, `.build/bin/exile-workbench-daemon.exe`, icon from
  [`packages/ui/brand/`](../../packages/ui/brand/README.md)) and fails, before touching the vendor trees, when a running
  overlay holds a copy it must rewrite.
- Start: `pwsh -File scripts/start-overlay.ps1` runs `.build/bin/electron/exile-workbench.exe .build/vendor/apt/main`.
  The overlay starts the daemon on the branded node copy, and refuses it when its stamp does not match
  `tools/node/node.sha256`. A build is redone first only when a file it reads changed since
  (`build-inputs.json` beside each build, S16 R47).
- The user's shortcut opens their installed copy (`%LOCALAPPDATA%\Programs\ExileWorkbench\current`, S38 R20 to R25), never the
  checkout. An installer puts it there.
  While it is open, `start-overlay.ps1` refuses.

## If a game release changes the window title

- Game detection (`src/main/game-choice/detect.ts`, S24 R19) reads each window's process image and title. A known client
  image (`PathOfExile`, `_x64`, `_KG`, `_x64_KG`, `Steam`, `_x64Steam` `.exe`) is the game when its title is
  `Path of Exile 2` / `Path of Exile`, or that name followed by a non-alphanumeric character (`Path of Exile 2 (1.0.0)`,
  `Path of Exile 2 - Conquerors of Wraeclast`); PoE2 is tried first, and `Path of Exile 20` or `Path of Exile 3` is
  neither. Any other image counts only with the exact plain name (an unlisted launcher variant keeps the overlay), and
  Explorer, browsers, Discord, Steam and the Epic launcher never count.
- The overlay host attaches to one window title, exactly, read once when the overlay starts. When the chosen game is
  running at that start, the host gets that window's full title (logged as `game-choice: the poe2 window is titled ...`
  when it is not the plain name), so a suffixed 1.0 title needs no setting.
- If the game starts after the overlay (or restarts with another title), the 5 s game poll sees its window with a
  title the host does not wait for and restarts the overlay for the same game through the tray switch's path
  (`auto-switch: the poe2 window is titled ... -> restart poe2`). It is deferred while a price check runs, for 30 s
  after a price answer (APT's hold panel takes no focus, so main cannot see it open), and while an overlay window has
  focus. Across restarts (the relaunch carries `--ew-retitled=` records), a title restarts at most once and all titles
  together at most twice per 10 minutes; at that cap one line `retitle: restart cap reached, ...` asks to set
  `windowTitle`, and the window stays unattached until the 10 minutes pass.
- A window named like the game whose image is not a known client image (an unlisted launcher variant) is not attached
  to when its title has a suffix: one line `<image> titled "..." is not a known client image` asks to set
  `windowTitle`. A title that the console code page may have garbled (`?` or U+FFFD) is replaced by the plain name, with
  one line.
- A `windowTitle` other than the default (Settings, General, "Window title", or `windowTitle` in
  `apt-data/config.json`; the tray menu opens that folder) always wins: no title seen at start replaces it and no
  restart is made for it.
