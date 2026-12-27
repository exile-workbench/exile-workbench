# grading

One grading child job per game, `grading-poe2` and, while the PoE1 state file is open,
`grading-poe1`: once a day while the game is closed, the jobs module starts `worker/main.ts` (the bundle's
`grading-worker.mjs`) on the daemon's own `node.exe` with `--game`. The two may run at once.

|            | `grading-poe2`  | `grading-poe1`       |
| ---------- | --------------- | -------------------- |
| state file | `state-poe2.db` | `state-poe1.db`      |
| archive    | `archive\poe2\` | `archive\poe1\`      |
| scratch    | `grading\tmp\`  | `grading\poe1\tmp\`  |
| reports    | `grading\poe2\` | `grading\poe1\`      |
| truth rule | `docs/grading/` | `docs/grading/poe1/` |

- The child compacts closed archive days into `<day>.parquet` beside each JSONL, snapshots the state
  file into its scratch folder, grades in an in-memory DuckDB and writes one report
  `<reports>\<runStamp>.json`. Its summary is the last stderr line, `grading.report`, which lands in
  the job row's log tail.
- It writes nothing else: no table, no SQLite write, no GGG request.
- The truth rule is the newest file the folder's `rules.lock.json` names (the bundle copies
  `docs/grading` to `grading\`). A hash mismatch exits 2 `grading.rule-unlocked`, a rule of the other
  game exits 2 `grading.rule-invalid`. PoE1's rule is pre-registered in
  `docs/prereg/2026-11-30-s30-poe1-truth-rule.md`; with no PoE1 lock shipped `grading-poe1` is
  disabled.
- PoE2 grades under `truth-rule-v3.json`, v2 with the price shown as the number judged: its vanish source reads the archive's `trade2-search` stream, pairs each graded
  check's page with the next search of the same body, and takes no row of `market_vanishes`. A grade whose score does not
  beat its shuffled labels prints both scores and `decided: false`.
- PoE1's vanish truth reads `market_vanishes` and `scan_vanishes`, a listing once across both. Until
  the PoE1 listing input port there are no PoE1 market vanishes and no paired PoE1 sale: the report
  counts `market` 0 and every sale `unmatched`.
- Nothing on a live path imports `worker/` or `@exile-workbench/store/duckdb`: the daemon process
  loads only `index.ts`, the job spec and the path split (`depcruise.cjs` holds the rule).
- Exit codes: 0 report renamed, 1 a step failed after it started, 2 did not run (arguments, the rule,
  a missing state file).
