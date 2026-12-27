# pob

Runs Path of Building itself and answers a build's numbers. It knows no
daemon, no store and no trade: the clock, the log, the doors to a site and the settings come in as dependencies.

| Folder          | Holds                                                                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `src/host/`     | what a program does to run the commands: opens Path of Building (`open.ts`), runs a command with its log line, shows them as MCP tools |
| `build/`        | what the build of such a program puts beside it                                                                                        |
| `src/commands/` | the commands, one file each, and their list (`registry.ts`)                                                                            |
| `src/engine/`   | the Lua host, PoB's boot file, the engine child and the messages to it (`protocol.ts`), the pool of engines (`pool.ts`)                |
| `src/changes/`  | a change, a candidate and a list by name in the caller's words (`change.ts`)                                                           |
| `src/measure/`  | the one way a candidate is measured (`measure.ts`), its row (`row.ts`), the order of rows                                              |
| `src/compare/`  | what a row says beside its numbers: what breaks, why nothing moved, what two builds differ in                                          |
| `src/answers/`  | what a command answers (`answer.ts`), the basis and the headline                                                                       |
| `src/why/`      | what makes a number: the formulas (`formulas.ts`), their proof, the sources                                                            |
| `src/builds/`   | a held build (`build.ts`): reading, its id, the store                                                                                  |
| `src/lines/`    | the builds of one character over time, and what an earlier one hands on                                                                |
| `src/same/`     | whether two texts are the same build, and what differs                                                                                 |
| `src/import/`   | a character of GGG's JSON, a link or a ladder build made into a build, with what is missing                                            |
| `src/save/`     | a build written into a file, an old file never lost (`replace.ts`), the export code                                                    |
| `src/items/`    | the item texts and their ids                                                                                                           |
| `src/market/`   | the commands `upgrades`, `search`, `outfit` (`outfit/`) and `price`: plans, searches, sets of items, prices, stored listings           |
| `src/plan/`     | where passive points go                                                                                                                |
| `src/waystone/` | what the modifiers of a PoE2 waystone cost a build                                                                                     |
| `src/config/`   | the config options and what on a character can produce each                                                                            |
| `src/defence/`  | the report of `defence`                                                                                                                |
| `src/guide/`    | the guide's own item beside the ones that are tried                                                                                    |
| `src/runs/`     | work that outlives the call that started it                                                                                            |
| `src/doors/`    | the port to the characters, links and ladder builds of the daemon                                                                      |
| `src/files/`    | one file at a time, its errors named                                                                                                   |

- One process holds one PoB: `openLua` refuses a second one, since PoB owns the working folder and its DLLs.
- PoB writes no file: every attempt is refused and counted. Its prints go to a list of the last 200 lines.
- A change has three forms: the caller's words (`AskedChange`), ids with open ends (`OpenChange`), and whole (`Change`).
  Only a whole one is measured, stored and shown. A new kind is a member and an entry in `changes/change.ts`,
  `engine/protocol.ts` and `engine/change-schema.ts`.
- Windows only: PoB's `runtime/lua51.dll` through koffi.

## A new file in `src/engine/lua/`

`child.ts` loads every `.lua` of the folder, the files with the open lists first, the others by name. A file adds entries
and returns nothing. It edits no other file.

| Adds                                               | Gets and returns                                                                                                                                                                                                                                            |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `require("ew.changes").kinds[<kind>]`              | a table of the functions below                                                                                                                                                                                                                              |
| `require("ew.list").named[<list>]`                 | `{ read, narrower }`. `read(ask)` runs on the loaded build and returns `rows, note`. A row is `{ id, name, changes, marks }`, its changes may be open: `fix` makes them whole. Sorting and the limit of 1,500 are done for it, `narrower` names an argument |
| `require("ew.serve").requests[<op>]`               | `function(request)`, the build in `request.xml`, not loaded yet. Returns the value `decode.ts` checks                                                                                                                                                       |
| `require("ew.notes").readers[<kind of a touched>]` | `function(touched, said)`: gives each line of that thing to `notes.addLine(said, line)`                                                                                                                                                                     |

The functions of a kind, all on the loaded build:

- `fix(change, place)`, only in `list`: the open change in, the whole `Change` out. `place.positionOf(group)` turns the
  caller's group into its position now, `place.marks` takes marks of the row. It changes nothing in the build. The earlier
  changes of the candidate are made already. Without `fix` the change is whole as it comes.
- `target(change)`: a text for what the change sets, for example `slot Ring 1`. Two changes of one target are rebuilt and
  read back one after the other. Without it everything before the change is: for a kind that reads what PoB calculated.
- `apply(change, draft)`: makes the whole change as PoB's window does and returns `touched, made`: a list of `Touched` (a
  group as `{ kind = "group", group = <PoB's table> }`) and any value for `readBack`. `draft` takes `carried`, `leftBehind`,
  `assumed`, `removed` (lists) and `path`, as in `TryNotes`.
- `readBack(change, made, draft)`, after the rebuild: returns nothing when PoB holds the change, else it refuses with
  `not-applied`.

Every one refuses with `changes.refuse(code, message, names)`, which does not return; the codes are those of
`ChangeRefusal`. An `error` is a defect and costs the engine. `try` answers a refusal and throws away what was made.

Never in `apply`: a load or a save; a `pcall` around PoB; the quick calculator; a write into what a load does not replace
(PoB's game data, `main`'s databases, a tree), for `held.lua` puts back the build alone; a choice that rests on the order of `pairs`; a
pick of PoB's that the change does not name. `apply` does not rebuild: one rebuild follows the whole list.
`changes.rebuild()` is for a kind that cannot go on without the numbers.

The next request may stand on the same build, put back. So a file keeps nothing of a build in a table of its own,
but in one of `changes.marks()`, which is emptied with it.

A table sent out is a record, a list is marked with `encode.list`, "there is none" is `encode.null`.

## What the engine says for the market

| Asked          | Answers                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------- |
| `weights`      | 20 lines of PoB's `QueryMods.lua` at a time, each with its gain on a blank item in the slot     |
| `read-listing` | a listing's JSON or an item text as PoB reads it: the text, the item, what PoB does not read    |
| list `uniques` | PoB's uniques that fit a slot, each as a change of the kind `item`, with its variant and league |

- `weights.lua` alone may call PoB's quick calculator, and its numbers only make a trade query: none is printed.
- A line with `understood: false` is one PoB does not read in full. Its gain of 0 is not measured.
- An empty slot is weighed on the best base its wearer can wear, the character or the Squire: `on.types`, without the subtypes in `on.apart`.
- A stat `Squire.<name>` takes a second pass with him as the main skill, unless he is it. A slot of his gets the item in his own set.
- `query-lines.lua` makes the lines of the shields and the quarterstaff, which PoB 2's file does not have.
- `read-listing` starts no request: PoB's reader gets the stored JSON. `fits` is PoB's rule for the slot, no use is said.
- `item-text.lua` replaces PoB's `Item:BuildRaw`: one item has one text in every process.
- `gem-variants.lua` stands before PoB's `SkillsTab:LoadSkill`: a gem saved without its variant is the plain one in every process.
