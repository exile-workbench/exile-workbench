# ADR-0008: Tests are fast by construction and selected by tooling

Status: accepted. The amendments are worked into the text below. `docs/standard/tests.md` holds the rules that follow from it.

A change is tested by what it touches, fast, chosen by a tool and never by whoever wrote the change.

## Decision

- **vitest 5.** Tests sit next to the code, and one root config lists every package as a project. Pyramid: unit > module >
  contract > a few end-to-end.
- **Isolation.** Each test gets an in-memory SQLite cloned from one serialized, migrated buffer. It uses port 0, an injected clock,
  no network and recorded trade fixtures. Every test can run in parallel.
- **The scripts select.** They take no list of files from the caller, print why each file was chosen, and an empty selection on a
  code change fails.
- **Make the graph true.**
  - Internal packages resolve to source, not `dist`, with a test that fails on a `dist` import.
  - A lint rule bans computed `import()` paths and `fs` reads of repository data outside one registered helper.
  - Injected fakes are preferred to `vi.mock` factories, whose imports vitest does not record.
- **Run-all triggers** are one list, in vitest's `forceRerunTriggers` and the gate script: the lockfile, `pnpm-workspace.yaml`,
  the root tsconfig and lint config, vitest's config and setup files, and submodule pins. A patch of `patches/apt` or `patches/ee2`
  selects its readers instead: the patch tests of that vendor and the tests of the built programs that hold it.
- **Property tests** (fast-check) for parsers and price math. **Data factories** call production derivations, never hand-set values.
- **Flaky** = fix or delete, the same day.
- **No task runner** (Turborepo, Nx, moon) at the start. With three apps they mostly select everything downstream, and their
  `inputs` declarations are a new source of misses.

## Three commands

| Command | When | What |
|---|---|---|
| `pnpm t` (`scripts/touched.mjs`) | while you work | the changed tests, those beside a changed file and those that import one, the light tests that judge the whole tree, ESLint, Prettier, `tsc` and `vue-tsc` over the changed packages and their dependents, knip and dependency-cruiser |
| `node scripts/landing-check.mjs --base <main's tip> --before-install` | once, before a merge | the static checks over the whole tree and every test the change can reach |
| `pnpm gate --before-install` | once, before a deploy | the static checks, the affected tests, the native legs and the budgets |

- `pnpm t` never starts a real program: such a test is named, and `pnpm t --real <file> -t "<case>"` runs one case of it. It is never
  green for nothing: a changed code file without a test near it is named, and no change at all is "did not run" (exit 2).
- The types of a change are checked in every package that depends on the changed one, through others too, by the manifests
  (`scripts/workspaces.mjs`) and the imports by path. Its line names them. A test and prose reach nobody; a file of the root or of
  `packages/config` that everyone reads reaches every project. Not seen: an `import type` by path between packages no manifest
  links, and a file a script reaches by path only through an `import type` inside that file's package.
- The two whole checks refuse without `--before-install`, so that nobody runs them out of habit. A check that passed over a clean tree is
  kept by its commit and not run again without `--again`.
- The landing check reads the import graph and not vitest's recorded one: a fresh checkout has no record. What a test reads without
  importing it comes from the paths written in the sources (`scripts/landing/read-graph.mjs`) and from a table of the built programs
  (`scripts/landing/readers.mjs`). A changed file no rule knows a reader of runs everything.
- A skipped test is "did not run" unless `EXPECTED_SKIPS` (`scripts/landing/skips.mjs`) gives its reason.

## Budgets

- A reporter names a test file over its time budget, and the gate names a run over its ceiling. Both are warnings, scaled by a calibration
  of the machine: a slow or busy machine is no defect. Hangs fail through the leg's timeout.
- What must hold a bound of real seconds stands alone in `apps/daemon/test/budget`.

## Unit files share a worker

Half of a unit file's time was a new process and the import of the same modules. The unit files of the overlay and the Hub run with
`isolate: false`: a worker takes one file after another and keeps its modules. Every other layer keeps a fresh worker per file.

- The split is read from the files (`scripts/unit-files.mjs`): the `// @layer unit` header.
- A test with a page stays isolated: a shared worker has one page for all of them, and the Hub's code keeps state for its life.
- `ISOLATED_UNIT` names the files kept apart, each with its reason.
- `packages/config/testing/shared-worker-guard.ts` fails a file that leaves fake timers on or a global changed. State inside a module
  is not seen by it: TS-SHAPE-13 and TS-SHAPE-14 refuse such state.

## Workers and order

- **A worker for each logical processor**, below normal priority. Memory is the one bound: one worker per free GB. Node sees no
  memory cap of a Windows job, so a run under one names it in `EW_MEMORY_GB`.
- **The longest files start first** (`packages/config/testing/longest-first.ts`), over all projects, by the times the last run left.
  PoB's files come after all others: a PoB engine per worker leaves browsers and windows no processor.
- **One place for the bounds on a browser or an Electron** (`packages/config/testing/program-limits.ts`), each stretched by the
  measured load.
- **The cargo legs wait for each other**: parallel compiles took more memory than a desktop has.
- **A confirmed kill is the end of a test's child** (`packages/config/testing/end-process.ts`): on a busy machine Windows can take
  many seconds to remove a dead process, and good files were red for it.

## Counter-argument

With in-memory, parallel tests a selection adds the risk of a miss. The answer: the inner loop gains minutes on every change, the landing
check widens the selection to everything the change can reach, and a changed file without a known reader runs the whole suite.
