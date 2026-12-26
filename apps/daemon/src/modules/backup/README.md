# backup module

The daemon side of the store's backup program: one child job per game runs `ew-backup.exe`:
`backup` for PoE2 always, `backup-poe1` while the PoE1 store is open at register.

- Settings section `backup`: `enabled` (default true) and `dir`. `dir` absent = `<dataDir>\backups`.
- Target guard (`target.ts`), rules in this order:
  `not-absolute` (no drive or share prefix), `root` (a drive or share root), `under-install` (in an
  installed copy, its folder or below: an uninstall deletes it, judged here alone), `is-data-dir`,
  `contains-data-dir`, `under-archive` (`<dataDir>\archive` or below), `under-vision`.
  Paths compare as real paths through the `realpath` port (`fs.realpathSync.native`, wired in
  `index.ts`): an absent folder takes its nearest existing ancestor's real path, a path with no
  existing ancestor (an absent volume) is compared as written, then trailing separators are removed,
  case is folded and each segment loses its trailing dots and spaces. The TS guard compares paths
  only: file identity (a `\\localhost\C$` alias) is the Rust guard's. A root as written is refused before the port runs, so a share root reaches no
  network. A port error other than an absent path throws.
- A refused target marks the module `off` naming the rule and defines no job of either game. The Rust program
  re-judges the folder itself from the same `target-cases.json`, and also by file identity.
- The jobs (`backup-job.ts`) differ in name, game and `--game` only: daily, jitter 0.1, only while the
  game is closed, paused while presence is unknown, timeout 1 h, degraded after 72 h with no `changed`
  run. Both may run at once: the program takes one lock per game.

## Edges

- A fresh install: no `dir`, so `<dataDir>\backups` passes the guard and the jobs are defined. The
  first run waits for presence to read the game closed, and the program creates the folder.
- A `dir` under an absent volume passes here: the program's folder creation fails and exits 2
  `backup.target_unavailable`.
