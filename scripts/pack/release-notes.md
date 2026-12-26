# Exile Workbench

Before you install over an older copy or uninstall: quit Exile Workbench from its tray icon. The
installer ends a running copy at once, with no time to close its databases.

Your data is not part of the program. It lives in two folders that an install, an update and an
uninstall leave alone:

- `%LOCALAPPDATA%\ExileWorkbench`: settings, the trade sign-in, prices, backups.
- `%APPDATA%\ExileWorkbench-overlay`: the overlay's windows and hotkeys.

Two things would delete data, so do not do them:

- Do not install into a folder that holds your files. `Setup.exe --installto <folder>` takes that
  folder for the program and deletes everything in it, at the install and again at the uninstall.
- Do not keep backups inside the program's own folder, `%LOCALAPPDATA%\ExileWB`. Exile Workbench
  refuses such a backup folder.
