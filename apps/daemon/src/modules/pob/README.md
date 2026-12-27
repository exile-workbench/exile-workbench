# pob module

Path of Building's commands over HTTP and MCP. The
commands, their schemas and texts are `packages/pob`'s. This file holds what the code cannot show.

## Who does what

- `packages/pob/src/host` opens Path of Building for the daemon and for `apps/pob-mcp` alike. Its `place.ts` reads
  `pob-place.json` beside the program: the folder and the commit of each game's checkout. The build (`tsdown.config.ts`) writes it, the ship build does not.
- Its `open.ts` builds the pool of engines, the stores of the data folder (`createStores`) and the `Pob`. Before the first command it
  ends the replaces a stop left open: the log line is `pob.saves-finished`, or `pob.saves-not-read` when the disk failed. The engine child is
  `pob-engine.mjs` beside `daemon.mjs`, its Lua files stand in `lua/`, the builds every engine proves itself on in
  `lua/reference/`. In `pob` of the data folder stand `builds`, `items`, `lines` (which builds are one character's, and in a file of its own the standing state `state` set, which nothing drops by itself),
  `saves` (what the module wrote last, a record a file), `copies` (the user's replaced files, never cleaned; of the login renewal's PoB2 Settings.xml copies the newest 3 stay), `saved` and `exports`.
- `machine.ts` is what the pool reads of the PC: processors, free memory, whether the game runs. The presence record tells
  nobody of a change, so it is looked at every 5 s.
- `doors.ts` is the way to GGG's characters, the build sites and the ladder archive: the peer `agentDoors`, read at each call. A ladder
  player is also looked for in the store of met players (`players.ts`), which a plugin adds with `ctx.agent.player`. With
  the agent module off those forms answer `off`, all else works.
- `loaded-build.ts` keeps the class, the main skill, the level and the league of the last `load` with `character` per game in the
  store's meta, `loaded_build:<game>`, with no name. The peer `loadedBuild` answers it to plugins, also while this module is off.
- `loaded-characters.ts` keeps the name, the export code and those facts of the last `load` of each character, 40 a game,
  in `loaded_characters:<game>`. The characters module reads them by the peer `loadedCharacters`.
- `fresh-character.ts` keeps an import of the PoE2 character the user plays for the waystone's dangers: each ask of theirs
  looks at the held one, and begins an import beside itself when that is old. `packages/pob`'s `refreshCharacter` makes it. When
  it was last tried is in memory alone; the held import's own time keeps the hour over a restart.
- `settings.ts`: `pob.enabled`, `pob.buildsFolder` (the folder each game's Path of Building lists its builds in, empty = saves stand
  in the data folder and Path of Building does not list them; read at the start), and `pob.maxEngines` (`"auto"` or 1 to 16), which is read again at every look at the cap.
- A held run (`rank`, `check-config`, `compare`, `defence`, `load` of a character or a link, the measuring of `why`) is in memory alone: its caller may go, `run` reads it by its id, the daemon's stop ends it.
  Its log line `pob.held-run` counts rows, engines, time and the rows that were measured in the last 24 hours.
  Four long ones work at once and four quick ones (`load`, `why`, `price` of one item) beside them; the next wait in order as `queued`, up to
  64 a kind, and their time limit starts with their work. An equal call that names a `page` reads the finished run and measures nothing.
- A single request waits for an engine in order too, up to 500 of a game or 160 MB: only past that is it refused as `busy`.
- The host's `runner.ts` runs one command for both faces. Its log line `pob.run` holds the command, the outcome and the time, never an
  argument. A command that throws is `pob.run-failed` with its cause, and the caller reads what to do.
- What `upgrades`, `search`, `outfit`, `listing` and `price` stand on: the port below, the found listings in `pob\listings` of the data
  folder, and the trade site's lines, read at their first use from `src/Data/TradeSiteStats.lua` of each checkout.
- `market-port.ts` asks the peer `agentDoors`, read at each call. Nothing here sends: a door does, through the bank. With a
  part off its calls answer `market-refused` and name it, and the rest of the commands go on.
- `GET /pob/status` is the module's state, from memory. `/status` has its row alone: an installed extension reads that one with
  a strict schema.
- `routes.ts` holds the doors. Every `Origin` is refused there, the Hub's and the extension's too.
- `mcp.ts` serves the host's MCP tools (`tools.ts`), the same list. No session: each request gets a fresh server.

## Off

`off` with its reason when `pob.enabled` is off, or when `pob-place.json`, a checkout, its `runtime\lua51.dll` or a file of
`lua/reference` is missing. The
doors stay: the list is answered and every command answers `off`, so `ew-pob` says why. So does `GET /pob/status`.

A game whose checkout stands on another commit than the build's (`.git` is read at the start and at each question to PoB)
answers `off` alone, the log line is `pob.game-off`; with both moved the module is off. A change that is not committed is not
noticed.

## An MCP client

`http://127.0.0.1:<port>/pob/mcp`, transport Streamable HTTP, header `X-APT-Token` with the text of `daemon-token` in the data
folder.

## Edges

- A wrong argument is refused by the command, not by the MCP SDK, so both faces say the same words.
- `/pob/run` takes 12 MB, `/pob/mcp` the daemon's 1 MB: a larger build goes by `file`.
- A client of the 2025 protocol that cancels a call but keeps its connection open does not end the command: with no session the
  cancel reaches nothing. A closed connection does end it, but for a held run: that one ends by `run` with `cancel`.
- The daemon's stop waits 5 s for its requests and then cuts their connections, before any module stops. A command still
  running then loses its caller; its engine is ended by the module's stop.
- `path` is no JSON Schema format. The MCP SDK and Ajv outside strict mode take it, Ajv with `strict: true` refuses the schema
  unless the format is named to it.
