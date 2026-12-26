# path-of-building-mcp

An MCP server for Path of Building, Path of Exile 1 and 2. An AI assistant loads a build and asks: what does it do, what
does a change give, which of these items is better, where does a number come from. Every number is Path of Building's own:
the server runs its code, without its window. It sends nothing anywhere and needs no Exile Workbench.

## Install

Windows, 64 bit. Node 24, pnpm and git.

```powershell
git submodule update --init --depth 1 vendor/pob1 vendor/pob2   # Path of Building itself: 700 MB to download, 2.1 GB on disk
pnpm install
pnpm --filter @exile-workbench/pob-mcp build
claude mcp add --scope user path-of-building -- node C:\path\to\clone\apps\pob-mcp\dist\path-of-building-mcp.mjs
```

Claude Desktop, Cursor and others take the same command in their JSON:

```json
{
  "mcpServers": {
    "path-of-building": {
      "command": "node",
      "args": ["C:\\path\\to\\clone\\apps\\pob-mcp\\dist\\path-of-building-mcp.mjs"]
    }
  }
}
```

Then ask: "Load C:\builds\my-build.xml and tell me what holds its damage back."

## What it takes

A build file of Path of Building (`.xml`, or `.txt` with an export code), an export code, the XML text, or the JSON of a
character from GGG's API. Not a link and not a character's name: those ask a site, and this server asks none. Copy the export
code from the page, or import the character in Path of Building and give the saved file. Prices, upgrades from the trade site
and the list of your characters are in Exile Workbench.

## Flags

| Flag                                               | What it sets                                                                                                    | Without it                            |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `--data-dir <folder>`                              | held builds, copies of replaced files, the log                                                                  | `%LOCALAPPDATA%\path-of-building-mcp` |
| `--builds-poe1 <folder>`, `--builds-poe2 <folder>` | the folder that Path of Building lists its builds in: saved builds go into its subfolder `path-of-building-mcp` | saves stand in the data folder        |
| `--max-engines <1-16>`                             | the most Path of Building processes at once                                                                     | by processors and free memory         |

## Edges

- A file that is there is replaced only when it is a Path of Building build, inside the folders of `--builds-poe1` and `--builds-poe2` or the data folder. One of yours goes only on your own words, and a copy is kept in the data folder.
- The first question of a game starts Path of Building, some 5 seconds. An engine takes up to 1.5 GB; idle ones end.
- Every client starts a server of its own. Each works in a numbered folder of the data folder (`1`, `2`, ...) and holds
  it while it runs, so a build held in one is not known in another. The next server takes the first free one.
- The log is `server.log` in that folder, 2 MB and one older file. It names commands and times, never a build or a path you gave.
- The server ends when its client closes the pipe, and its engines with it.
- The build remembers the commit of each Path of Building checkout. After an update of one, build again: until then that game answers `off`.
- Whether the game runs is not looked at. The engines run below normal priority; `--max-engines 2` keeps them fewer still.
