# ADR-0005: Upstream apps as git submodules, our changes as patches applied at build

Status: accepted.

## Context

- The old pricer was a fork of APT, 2,289 commits and 117k lines past its base, with 79 upstream files edited. After 12 merges it
  stopped merging and took single upstream commits by hand.
- The shape that worked: 19 files of EE2 patched with ~205 changed lines that mount a package of our own.
- Exiled Exchange 2 (Kvan7, MIT) is a fork of APT, 760 commits ahead and 201 behind APT `master`.
- **Neither app has an extension API**: no
  plugins, no custom widgets, no configurable item URL. Widget types are a fixed set.
  - The only outside surface is an undocumented local WebSocket `/events` and an HTTP `/config` on a random port.
  - A client that connects to `/events` becomes the "last active client" and takes the item text
    away from the overlay (`main/src/server.ts:84-86`).
- Both default to the same price-check hotkeys (Ctrl+D hold, Ctrl+Alt+D), so two overlays at once conflict.
- Both auto-update from their own GitHub (`electron-updater`).

So a user's own installed APT/EE2 cannot be extended safely. We ship our own build.

## Decision

- **Submodules**:
  - `vendor/apt` and `vendor/ee2` are git submodules pointing straight at the upstream repos
    (`SnosMe/awakened-poe-trade`, `Kvan7/Exiled-Exchange-2`), never at a repo with our commits;
  - no mirrors (an upstream deletion is unlikely). Accepted risk: a deleted or
    force-pushed upstream loses the pinned commit, and a mirror is made then from any local clone;
  - each submodule is pinned to a commit.
  Path of Building is a submodule too, for the `game-data` generators and the engine (ADR-0006).
  `vendor/pob2` alone points at a repo with our commits: the branch `ew` of our public fork, because the engine runs it as it is
  and no build step could patch it (`apps/overlay/VENDOR.md`, "The fork of Path of Building 2").
- **Patches**: our changes are `patches/<vendor>/NNNN-<topic>.patch` files in our repo. The build
  copies the submodule tree into `build/vendor/<name>/` and applies the patches there, so the submodule
  stays clean. `scripts/vendor-sync.mjs <vendor> <commit>` moves the pin, re-applies every patch and
  names each one that fails (exit 0/1/2).
- **Patch budget**: a gate check fails when a vendor carries more than 15 patches or a patch passes
  200 changed lines. Bigger work is our own package, mounted through a patch that only adds the mount
  point (a menu entry, a route, a component slot). The budget fits mounts of the PoE2 kind. It does
  not fit edits of upstream's pricing core, which the old fork made.
- **Fresh start for PoE1.** The old fork's changes are not ported. Each used feature is made again as our own package plus a
  mount patch. Our packages import upstream's parser and filter builder as they are, through an alias. Rejected: a second parser and
  filter builder of ours, which would drift from upstream. Upstream's trade client is replaced: its calls go through
  main's `/proxy/` to the daemon's bank.
- **One overlay app, one process at a time**. APT `main/` hosts both renderers (APT
  for PoE1, EE2 for PoE2) in one executable and one Electron version.
  - The game is picked at start, from the running game or the last choice. A switch relaunches the
    overlay in the other profile.
  - The `HostConfig` adapter between APT and EE2 main is kept. EE2 adds `readClientLog`,
    `libraryAlpha` and `hideOverlayOnBlur`, and lacks `launcher`.
- **Our build replaces the user's.**
  - Its auto-update points at our releases.
  - The installer detects an installed APT or EE2 and offers to import its settings and to turn off
    its autostart, because their hotkeys clash. The import is ours to write: EE2 only documents a
    manual copy of `apt-data/config.json`, and no import code exists. It runs through upstream's
    `configVersion` migration chain.
- **Upstream hook, optional.** Offer APT and EE2 a small "price provider" extension point by
  pull request. If accepted, stock APT/EE2 + our daemon becomes possible. No plan depends on it.

## Alternatives rejected

- Vendored copy + patches: one tree that grep and the graph see directly, but every re-sync is a
  large diff of someone else's code in our history.
- A fork with a patch branch rebased per release: git-native, but our delta is less visible and less
  budgetable than patch files.
- A companion to the user's installed copy over `/events`: unsupported, steals item text, schema unversioned.
