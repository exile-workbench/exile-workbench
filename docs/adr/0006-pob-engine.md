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
