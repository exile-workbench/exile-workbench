# Pre-registration: putDurable under synchronous FULL (S9 R39)

Fixed before the run. `put-durable-full.ts` runs once, in the user's benchmark window, never from a
test, a gate leg or a package script. It writes the numbers and the rule's answer into `## Results`.

## Setup

- The user's machine. The daemon is stopped.
- The game process is absent, by a process check: the program lists processes through a windowless
  `tasklist` and exits 2 while a `PathOfExile*` image runs.
- The live `state-poe2.db` exists in the data folder handed as `--data-dir`, else the program exits 2.
- A temp data folder on the live data folder's volume (`--temp-dir`, default the OS temp folder; the
  program exits 2 when its volume differs) holds a `snapshotStateFile` copy of the live
  `state-poe2.db`. Every write goes to the copy, the temp folder is removed at the end.
- The program builds its own writer over the copy (`synchronous=NORMAL`, WAL) and switches the arms
  through the writer's `durableFull` switch (`BatchRunnerDeps.durableFull`), not through `settings.json`.

## Arms

- `store.durableFull` false and true, alternating in 10 blocks of 100 `putDurable` calls per arm (false
  first, 2000 calls in all), no warm-up.
- Each `putDurable` value is as large as the copy's largest `meta` value (bytes of its UTF-8 text).
- Each call is preceded by one queued batch op inserting the 10 rows of
  `packages/contracts/fixtures/trade2/f/fetch-securable.json` (the `listing_snapshots` ingest op, a fresh
  archive ref per call).

## Metric

- `putDurable`: monotonic ms from the `putDurable` call to its resolve.
- Batch: monotonic ms from the `putDurable` resolve to the queued batch op's resolve. The durable op
  runs ahead of the queue (S5 R20), so this is the batch's own run after it.
- Per arm: p50, p99 (nearest rank) and max of both.

## Rule

- Switch on when, under `true`, the `putDurable` p99 <= 60 ms (S5 R20's bound, `S5:328`), its max <=
  250 ms (S2 R24's race, `S2:102`) and the batch p99 <= 50 ms (S5's batch budget, `S5:328`). Else keep
  it off and record the numbers in this file.
- Exit 0 when the rule passes, 1 when it fails, 2 when it did not run (the game running, a missing
  live file, a failed snapshot or write). On 0 the user sets `store.durableFull: true`.

## Results
