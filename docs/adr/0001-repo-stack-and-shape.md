# ADR-0001: One repository, one TypeScript stack, both games

Status: accepted.

Name: **Exile Workbench**. Repository `exile-workbench`, npm scope `@exile-workbench`. No "Path of" in any name: it is GGG's
trademark, "Exile" alone is not. "Workbench" is descriptive, so the name is free to use and not distinctive.
Exception (26.12.2026): a tool for Path of Building may carry that program's name, as `path-of-building-mcp` does, since it says
what the tool runs.

## Decision

- One git repository, written anew. The tools before it (an overlay with its price service, a browser extension) are frozen.
- One language: TypeScript on Node LTS (24) and Electron. ESM everywhere.
- pnpm monorepo:
  - `apps/daemon`: the Node process that owns all data, the trade bank, workers and the Hub (its web UI).
  - `apps/overlay`: one Electron overlay. Vendored upstream APT main, the APT renderer for PoE1 and
    the Exiled Exchange 2 renderer for PoE2 (ADR-0005). One process at a time, for the game being played.
  - `apps/pob-mcp`: the MCP server of Path of Building on its own, without the daemon (ADR-0006).
  - `apps/browser-ext`: one extension for both games, with features per page (trade and trade2, the PoE1 and PoE2 pages of
    pobb.in, poe.ninja).
  - `packages/`: `contracts` (zod), `game-data`, `trade` (client and bank), `pricing`, `store`, `pob` (ADR-0006),
    `vision`, `workers`, `ui`, `price-panel`, `plugin-api` (ADR-0013), `config` (lint, tsconfig and format presets).
- Licence MIT. No GGG assets in the repository (item art, fonts). Background requests are off by default. The use of the
  POESESSID cookie is stated in the README.

## Why

One logic in two languages was the largest cost of the tools before: 174 of 1,981 commits of the old price tool changed both its C#
and its TypeScript, and a second copy of a rule drifts from the first. Strict TS and C# are close enough in what they catch. The
cost of two languages is structural.

## Exceptions to "TypeScript only" (named, closed list)

1. PoB's own Lua and its `lua51.dll` (an upstream runtime, not our language), plus the Lua the engine protocol needs (ADR-0006).
2. SQL (SQLite, DuckDB).
3. Native addons we depend on but do not write:
   - daemon: better-sqlite3, DuckDB, koffi;
   - overlay (from upstream APT): `uiohook-napi`, `electron-overlay-window`, `velopack`.
   A patched native module is a patch plus a rebuild step in the overlay build, counted in the patch budget (ADR-0005).
4. Rust in `native/**` (ADR-0012).

Anything else is a new ADR.

## Counter-argument

C# with analyzers holds a large background system stricter than TS. The answer is strict TS:
`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, typed ESLint and zod at every
boundary (ADR-0007).
