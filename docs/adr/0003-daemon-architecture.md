# ADR-0003: The daemon is a modular monolith

Status: accepted.

## Decision

- **One Node process** (`apps/daemon`) owns all data, the trade bank, workers and the Hub. Every
  other part is a client of its HTTP/WS API: the overlay, the browser extension, the command line, MCP clients and scripts.
- **A module = one folder, one public `index.ts`, one `defineModule({...})`.** Extension is the
  first rule: a new feature = a new folder + one line in `modules.ts` + the module's own
  migration folder, and nothing else is edited.
  - **Fields only where a consumer exists today**: `name`, `dependsOn`, zod `settings`, `optional`,
    `register(ctx)`. `register` adds routes (a Fastify plugin, scoped), jobs, event handlers and
    Hub screens. A module serves both games unless a job or a screen says otherwise: the old PoE1
    and PoE2 twins share one background allowance and one ninja window, so the game is a property
    of a job or a screen, and the bank arbitrates between twins. Further fields arrive with the
    first module that needs them.
    A full manifest kernel would be the largest thing built for nobody.
  - **Capability context.** `ctx` carries only:
    - settings, logger, clock, rng;
    - a `db` scoped to the module's own tables;
    - `bus`;
    - the APIs of the modules in `dependsOn`, typed through a registry type, so a call to an
      undeclared module does not compile.
  - **Cross-module calls use consumer-declared function types.** The caller declares the narrow
    function it needs and the composition root adapts the real one. No module imports another's internals.
  - **Events carry facts only. Commands are direct calls.** A fact that must survive a crash is
    written first and emitted second. A lint rule enforces the split.
  - **Explicit registry** (`modules.ts`), no directory auto-discovery. Modules are loaded eagerly:
    lazy `import()` saves little here and blinds knip and dependency-cruiser. Heavy parts (vision,
    DuckDB, PoB engines) are worker threads or child processes started on demand.
  - **Boundaries are checked three ways:**
    - types (the context);
    - dependency-cruiser (only `index.ts` crosses, packages never import apps, no cycles);
    - data (the scoped `db`).
    The check also runs in the edit/stop hook, so an agent never builds on a violation.
  - **Logic lives in packages, wiring in modules.** A module is a thin adapter (routes, jobs, events)
    over package logic. If two apps need it, it is a package. If it needs the bus, jobs or routes, it is a module.
- **HTTP**: Fastify 5 (npm 5.12.7) with a zod type provider. Each module's routes are an encapsulated plugin.
- **Composition root.** Dependencies are explicit (`createX(deps)`). No DI container, no global
  mutable singleton. The clock and rng are dependencies.
- **Concurrency.**
  - async/await and an `AbortController` on every I/O.
  - `p-queue` limits.
  - The bank is the single owner of rate-limit state (ADR-0004).
  - CPU-heavy JS runs in a piscina pool (the store's read workers excepted, see Notes). ONNX vision and DuckDB run in worker threads that exit when idle.
- **Background work** is one job abstraction, tested once. Its contract:
  - a random first wake inside the interval, ±30 % jitter, the interval doubling toward a ceiling
    on a tick that changed nothing;
  - outcomes `changed | unchanged | yielded | failed`. A budget refusal is `yielded`, never a failure.
    Three failures in a row stand the job down for 1 h;
  - `runNow({ force })` shares one gate with the schedule (an options object, no boolean parameter). `enabled()` is read by the tick and by `/status`;
  - a silence detector: no tick for 3× the ceiling marks the job degraded in `/status`;
  - a **presence policy per job** (`pause-while-playing`, `only-while-closed`, `ignore`) and its
    answer for unknown presence.
  - total order and the queue head live in the database. Deferral state that must survive a
    restart is persisted;
  - a second kind, **child-process jobs** (backup, data refresh): a windowless child in a Job
    Object, a timeout, a `progress n/m` line protocol, a catch-up run after start once the game is
    known closed, one row per run.
- **Errors.** `Result<T, E>` for expected refusals (budget refused, trade error body). "No market"
  is a correct price answer, not a refusal. `throw` for bugs.
- **Migrations and queries.** A module's migration folder lives in the module's folder. Its query
  code lives in `packages/store/src/<module>/`, because only the store imports Kysely (ADR-0002).
  A new feature therefore also adds that store folder.
- **Status.** `GET /status` (modules, job health, bank, store, game presence) plus structured JSON
  logs. No Grafana, no metrics store: one user reads neither. It is polled every few seconds, so it answers from memory with no disk read.
- **Events.** The bus is lossy by design. A Hub
  screen re-reads its data by HTTP on reconnect and on a gap, never trusting the bus alone.
  Telemetry frames (log lines, bank state) are not events.
- **Game presence** is pushed by the overlay, which sees the game window. The daemon keeps it with
  an age, and a stale report is `unknown`.
- **Start.** The daemon starts with no external dependency in under 5 s. Ready = the store open and the jobs scheduled. Vision,
  Path of Building, plugins and migration jobs attach later, and their failure never blocks
  the start.
- **Process model.** A per-user process, not a Windows service: the game window,
  the user's DPAPI and the overlay all live in the user session.
  - The overlay's launcher starts the daemon when none answers.
  - Autostart at logon is a setting, off by default.
  - Quit from the overlay stops the daemon, unless the setting "keep running in the background" is on.
  - The Hub has a Stop action, so the daemon can be stopped with the overlay closed.

## Budgets

Memory and speed targets come from measurements and are enforced as gate tests.

## Hub

- The Hub is the daemon's web UI. It works without the overlay.
- **Nav comes from the screens modules register.** Each screen names the games it serves, and the
  others are hidden for the current game.
- **Configure lives in the launcher**, not in the browser.

## Notes

- The store's read workers are a `node:worker_threads` pool inside `packages/store`, not piscina, so the store's runtime dependencies stay `better-sqlite3`, `kysely` and `zod`. piscina stays the pool for CPU-heavy JS.
