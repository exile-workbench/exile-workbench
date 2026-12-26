# ADR-0013: Plugins

Status: accepted. Replaces S27's
local-module seam. Adds a second, closed exception to TS-MOD-10 and TS-MOD-12 (`docs/standard/modules.md`).

## Decision

- **Anyone may write a plugin.** This repo holds the mechanism only: the plugin contract, the loader, the Hub and
  overlay slots and the checks. It names no plugin, holds no plugin code and describes no plugin's content.
- **One contract.** A plugin can do what a daemon module does: the same `defineModule` shape (routes, settings, jobs,
  migrations, bus, Hub screens), plus trade transports for the bank. There is no second,
  smaller contract.
- **Install = a folder.** `<dataDir>\plugins\<name>\` with a manifest `plugin.json` (name, version, plugin API version,
  entry). A found plugin runs only once the user enabled it in the Hub; the enabled list persists in `settings.json`. The folder holds code only; a plugin's data lives in `<dataDir>\plugin-data\<name>\` and outlives a removal of its code until the user deletes it.
  `local-modules.json` goes away.
- **In process, no sandbox.** A plugin runs in the daemon's process and reaches the daemon only through the context it
  is handed. Nothing stops its code from importing `node:fs` or `node:net`; the boundary is a contract, not a security
  wall. That is why a plugin is enabled explicitly, never by its presence.
- **A plugin never stops the start.** A plugin that fails to load, to register or to start is marked failed, shown in
  `/status` and the Hub, and the daemon goes on. A plugin is always optional.
- **UI from the start.** A plugin may add one Hub page (its own ES module, served by the daemon on the Hub's origin) and
  one overlay panel (its own ES module, loaded into the overlay renderer through overlay main's `/ew/` routes; the token stays in main). A plugin also registers MCP commands, declares its own bank family and may write the public stores.
  A plugin may also fill a declared slot of a built-in Hub screen (S48 R31), through the same page host.

## Why

- Features of one user that are of no use to others need routes, settings, jobs and
  tables, which S27's local modules (`apps/daemon/src/start/local-modules.ts`: a list of `.mjs` paths, `{ name, start }`,
  transports only) do not offer. Two contracts would drift; the module contract already exists and is tested.
- A folder with a manifest is what an outside author can ship without editing this repo or a JSON list by hand.
- A process boundary (a child per plugin, IPC for every context member) would rebuild the module context as a
  protocol: transports on the bank's hot path, jobs, routes and the bus all crossing it. In process it is.

## Counter-argument

In-process plugins can crash the daemon (an uncaught exception takes S7 R9's fatal path), read every file the user can
read and slow every route. A sandbox (a worker thread or a child process with a capability bridge) would contain that.
The answer: the user enables each plugin by name and version, a crash attributed to a plugin disables it at the next
start and a crash no stack attributes soon after a start makes the next start a safe one without plugins (S48 R17,
R21), and the contract, not the runtime, is what the repo promises. The rejected alternatives are a child
process per plugin (a protocol for the whole context) and keeping S27's local modules beside a second plugin contract.

## Scope of the exception to TS-MOD-10 and TS-MOD-12

- One computed `import()` in the daemon, the plugin loader's (`apps/daemon/src/start/plugins.ts`), of an entry a
  manifest names inside its own plugin folder; one in the Hub, the plugin page host's, of a URL the daemon lists; and
  one in the overlay renderer, `ew-plugin-panel`'s, of a URL overlay main serves.
- One directory read for discovery: the children of `<dataDir>\plugins\`. Built-in modules stay listed in `modules.ts`.
- No other file gains either exception; the lint and fitness checks name these three files and refuse a fourth.

## Exception to S14 R19

S14 R19 keeps the daemon token in the Hub shell's memory only (`apps/daemon/hub/src/shell/token.ts:1-15`). A plugin's Hub
page runs in the same page and realm and can capture the token by wrapping `fetch` (the shell sends it on every call,
`apps/daemon/hub/src/shell/api.ts:58-61`). That is accepted for enabled plugins only, as the same trust D4 gives their
daemon half, and the Hub's enable dialog says so (S48 R12). No built-in screen changes.

## Exception to TS-MOD-16

A plugin may write the public stores through its context, so a public table can
have a writer beside its owning module. The rows carry no writer; each plugin write is counted and logged with the
plugin's name (S48 R22). Built-in modules keep TS-MOD-16 unchanged.
A plugin's SQL could also `ATTACH` a public store file to its own store's connection; better-sqlite3 cannot refuse that,
and it is inside this exception and the no-sandbox line above, not a second hole.
