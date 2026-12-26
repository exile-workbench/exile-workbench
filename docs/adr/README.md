# Architecture decisions of Exile Workbench

Each file is one decision, its reason and the strongest argument against it. A deviation is a new ADR, never a silent change.
The code also cites specs (`S38 R7`, `D-S12-4`): working papers that are not published. A citation marks lines that
belong to one requirement; the comment beside it says what it asks.

| ADR | Decision |
|---|---|
| [0001](0001-repo-stack-and-shape.md) | One TypeScript stack, pnpm monorepo, MIT, the name |
| [0002](0002-storage-and-migration.md) | SQLite (Kysely + better-sqlite3, SQL migrations) for every key-read table, archive files for raw payloads, DuckDB for analytics |
| [0003](0003-daemon-architecture.md) | Modular monolith: a folder, `defineModule`, one registry line. One job abstraction |
| [0004](0004-trade-bank-and-coexistence.md) | The bank owns the rate limits behind a transport interface. No probe of another program |
| [0005](0005-upstream-forks.md) | Upstream apps as submodules, our changes as patches applied at build |
| [0006](0006-pob-engine.md) | Path of Building as it is, in child processes behind a daemon module or its own MCP server, written anew |
| [0007](0007-code-standard-and-tooling.md) | Strict TS (7 for types, 6 for lint and vue-tsc), typescript-eslint, Prettier, checks in one config package |
| [0008](0008-tests.md) | vitest, in-memory SQLite, tests chosen by the import graph |
| [0009](0009-packaging-and-security.md) | Velopack, unsigned first, then SignPath. Host, Origin and token checks. DPAPI |
| [0010](0010-build-and-deploy-changed-only.md) | Build and deploy only what changed |
| [0011](0011-old-market-prices-with-a-warning.md) | An old market prices with a warning |
| [0012](0012-rust-for-the-backup-program.md) | Rust for the small programs in `native/`, behind a command line |
| [0013](0013-plugins.md) | Plugins: a folder with a manifest, the module contract, in process, enabled by the user |

## Terms

- **APT** = upstream Awakened PoE Trade (`SnosMe/awakened-poe-trade`), the git submodule `vendor/apt`.
- **EE2** = upstream Exiled Exchange 2 (`Kvan7/Exiled-Exchange-2`), a PoE2 fork of APT, the git submodule `vendor/ee2`.
- **The old pricer**, `old:` and `pts:` in comments = the tools this program replaced. Their code is not published; the
  comments say where a rule came from.
- `X-APT-Token` is only a header name, kept from the old pricer's contract (ADR-0004). It names neither app.

## Smaller decisions

- **Client languages**: English only.
- **Logging**: JSON lines per day, `/status`, a crash dump to a file. No metrics store.
