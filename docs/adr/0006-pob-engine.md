# ADR-0006: Path of Building runs as it is, in child processes behind one daemon module

Status: accepted.

## Context

- Path of Building Community (PoB) is MIT (Copyright (c) 2016 David Gowor, `LICENSE.md` of its repository). The same file carries
  third-party notices, among them Lua-cURL, libcurl and base64.lua under LGPL 2, and font licences.
- The calculations are PoB's own Lua. It needs PoB's own LuaJIT fork (`runtime/lua51.dll`, `x += 1` syntax): a stock LuaJIT does
  not parse `Modules/Main.lua`, and WASM Lua and fengari are Lua 5.3/5.4.
- An MCP server for PoB exists under GPL-3.0. An MIT repository cannot hold code derived from it.

## Decision

- **Written anew**, from what PoB itself does. No code, tool text or schema of the GPL server is taken.
- **The engine is a Node child process** that loads `lua51.dll` through koffi (FFI). One process per engine: a crash never takes the
  daemon, and a pool is N processes.
- **Node owns the loop.** The child takes requests over Node's IPC channel and calls one Lua entry function per request. Lua never
  reads standard input and a stray `print` of PoB cannot corrupt the protocol. The timeout of a request lives in Node.
- **A daemon module, not a second daemon.** The module `pob` (both games, optional) starts engines on demand and stops them
  when idle. One command list feeds the command line and the MCP endpoint `/mcp`.
- **Measurement loops run inside the engine.** One call carries a whole list of candidates and returns the differences: crossing the
  process boundary per number is the cost to avoid.
- **TypeScript with the official `@modelcontextprotocol/sdk`.** Every alternative still reaches PoB through FFI or a process
  boundary. Rejected: Python with lupa (a stock LuaJIT), a server inside LuaJIT (no SDK), Rust with mlua (a second language for no gain).

## Amendment: a second host, the MCP server on its own

`apps/pob-mcp` serves the same commands to an MCP client over standard input and output, for a user without Exile Workbench.

- **One host, two programs.** Opening Path of Building, running a command and showing the commands as tools stand in
  `packages/pob/src/host`; the daemon module and `apps/pob-mcp` each bring a clock, a log, the doors and the transport.
- **No port, no token, no request to a site.** The client owns the process: a closed pipe ends it. The commands that ask a site
  (`characters`, `upgrades`, `search`, `outfit`, `listing`, `price`) are not listed, and `load` takes no link and no character's name.
- **A folder a process.** The stores have one writer, and every client starts a server of its own. Each server holds a
  numbered folder by a file Windows shares with nobody, so a killed server leaves no lock behind.
- **Rejected: one shared server on a port.** It would need a start, a stop and a token, which is the daemon.

Strongest argument against: a build held in one client is not known in another. A build is loaded again in a second, and two
writers of one store lose saves.

## Parallel evaluation

PoB is single-threaded, so parallelism is processes. Measured before the decision, on a 32-thread desktop: one pass 6 ms (median),
218 ms (p90); an engine start 3 s, a build load 0.4 s; 1 engine 1.32 items/s, 12 engines 10.33 items/s, flat up to 20.

- **Sized by the machine it runs on, read again per call**: logical cores, free memory less a reserve, the engine's own measured
  memory, whether the game runs. `pob.maxEngines` (default `auto`) caps it. While the game runs the pool shrinks and drops
  below normal priority.
- **Small chunks, one queue.** Results come in the candidates' order. Below a measured number of candidates one warm engine is faster.
- **Correctness.** Every task starts from a wiped calculation cache, so results do not depend on order. Before a batch each
  engine's base numbers must equal the first one's: one that drifted is loaded again, never trusted.

## Counter-argument

The module shares the daemon's process, so a fault in it could take the daemon. The engines, where PoB's own faults are, stay outside
in child processes, and a second daemon would need its own port, token, start and stop.

PoB's MIT data (mod tiers, bases, uniques) is generated into `packages/game-data`. It needs no engine.
