# ADR-0010: Build and deploy only what changed

Status: accepted. The one script `scripts/ship.mjs` is not built: `scripts/build-inputs.mjs` and the overlay's build scripts
carry the rule for their own targets.

A build and a deploy touch only what changed, chosen by tooling. A slow
test -> build -> deploy loop is a downgrade.

## Decision

- **One script** (`scripts/ship.mjs`) runs selection -> test -> build -> deploy. The affected
  package set from `pnpm --filter "...[<base>]"` (ADR-0008) decides each target. The run-all
  triggers (lockfile, workspace, root configs, `patches/**`, submodule pins) mean every target.
- **Targets and what "deploy" means on this PC:**

  | Target | Built by | Deploy | Downtime |
  |---|---|---|---|
  | daemon | tsdown (npm 0.23.2) bundle | stop through `POST /shutdown` with the token, wait until the process is gone, start the new bundle, wait for `/status` ready with the new revision | target 1-3 s. Clients reconnect with back-off |
  | Hub web UI | Vite build into the folder the daemon serves | swap the folder, send a WS `reload` event | none |
  | overlay renderers | electron-vite (npm 6.0.0) | renderer change: reload the window. Main or preload change: restart the overlay | seconds, only on main changes |
  | patched upstream (submodule + patches) | copy + apply patches into `build/vendor/` | as overlay | keyed by a hash of (submodule commit, patch files). Skipped when unchanged |
  | browser extension | WXT (npm 0.21.4) | rebuild + extension reload hook | none |
  | plugins | their own script | daemon restart | as daemon |

- **Content hashes, not timestamps**, decide "changed" for the slow targets (submodule build, the
  extension zip). A miss re-builds, it never ships stale.
- **Dev loop**: `vitest` watch for tests, Vite HMR for the Hub, electron-vite dev for the overlay.
  `ship.mjs` is the same path for everyone.
- **Pre-flight**: refuse on a dirty tree, and refuse an overlay main restart while the game runs.
  Builds happen before anything is stopped.
- **Verification**: each deployed target is checked live and reports the commit it was built from
  (`/status` revision per target, the Hub page answers, the overlay window up). A target that was not
  rebuilt keeps its older revision, which is correct. The script exits 0 deployed and verified, 1 failed (the previous build
  stays), 2 did not run.
- **Rollback**: the previous build of each target is kept, and one command puts it back.
- **No task runner at the start** (ADR-0008). If measured build time grows, Turborepo's cache is
  added for build tasks only, with declared `inputs`.

## Target

Change -> deployed ≤ 60 s for a one-package change.

## Risks

- **A main-process overlay change restarts the overlay** over the running game. That part of the
  deploy waits until the game is closed, on game state, not on a timer. Daemon and Hub targets ship meanwhile.
- **The native module (better-sqlite3) lives only in the daemon.** The overlay never opens SQLite,
  so there is no Electron rebuild of it.
