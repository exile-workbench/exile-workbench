<div align="center">

<img src="packages/ui/brand/icon.svg" width="96" alt="">

# Exile Workbench

A toolkit for **Path of Exile 1 and 2** on Windows, not only a price checker: prices over the game,<br>
your sales and stash in the browser, and Path of Building for your AI assistant and your command line.

[Build from source](#build-from-source) · [First start](#first-start) · [What is missing](#what-is-missing) · [Your data](#your-data) · [For developers](#for-developers) · [Credits](#credits)

</div>

## What is inside

| Part                                                        | What it does                                                                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [Price overlay](#price-overlay)                             | Copy an item in the game and see what it sells for, how sure that is, and why.                               |
| [Hub](#hub)                                                 | A page in your browser: the economy, your listings against the market, your sales, what your stash is worth. |
| [Path of Building MCP server](#path-of-building-mcp-server) | Ask an AI assistant about your build; Path of Building itself calculates every number in the answer.         |
| [`ew-pob` command line](#the-ew-pob-command-line)           | The same questions typed in a terminal or a script, with JSON on request.                                    |
| [Browser extension](#browser-extension)                     | Click an item on pobb.in and its trade search opens; make a stash search from poe.ninja's prices.            |
| [Plugins](#plugins)                                         | Add your own data, jobs, Hub pages, overlay panels and commands.                                             |

> [!IMPORTANT]
> This is the first public version and it is source code only: you build it yourself, an installer follows. Until now it ran on
> its author's PC alone, so expect rough edges and please [report them](https://github.com/exile-workbench/exile-workbench/issues).

## Price overlay

|                                                                           Path of Exile 1                                                                            |                                                                      Path of Exile 2                                                                       |
| :------------------------------------------------------------------------------------------------------------------------------------------------------------------: | :--------------------------------------------------------------------------------------------------------------------------------------------------------: |
| <img src=".github/media/price-poe1.png" width="400" alt="The price window over a pair of rare boots: 45 Chaos Orbs, a range of 45 to 60, 18 similar items compared"> | <img src=".github/media/price-poe2.png" width="400" alt="The price window over a rare amulet: 45 exalted, a range of 45 to 65, 24 similar items compared"> |

The large number is what gets copied. In Path of Exile 2 it is the second cheapest ask, what the item likely sells at; where the range
starts higher, its low end is what to ask "if you can wait". In Path of Exile 1 it is the low end of the range. "market asks" is a usual
ask inside the range. The items, prices and rows in all pictures here are made up.

|                                                                                                                                 | PoE1 | PoE2 |
| ------------------------------------------------------------------------------------------------------------------------------- | :--: | :--: |
| **Price window** (<kbd>Ctrl</kbd> + <kbd>D</kbd>): the item's stats to search by, a price with its range, and the listings      | yes  | yes  |
| **Quick price** (<kbd>Caps Lock</kbd>): the price alone, in a small box at the cursor; it is copied, ready to paste as your own | yes  | yes  |
| **Unidentified uniques**: every unique it can be, with its poe.ninja price                                                      | yes  | yes  |
| **Price from the screen** (<kbd>Alt</kbd> + <kbd>G</kbd>): for names the game does not let you copy; off until you turn it on   | yes  | yes  |
| **Waystones**: what each modifier takes from the build you loaded, and a stash search for the deadly ones                       |  -   | yes  |

**How a price is made.** The daemon, a background program on your PC, asks the trade site for items like yours. It leaves out your
own listings and keeps prices that are clearly off out of the range. The price is the second cheapest ask in Path of Exile 2 and the low
end of the range in Path of Exile 1. When too few items match it loosens the search and says so. With too little to go on it says that instead of guessing. Currency and other stackable goods
come from poe.ninja.

**Rate limits.** Every request to the trade site goes through one "bank" that reads the site's own limits from its answers and waits
its turn. Requests to it that nobody clicked for are off until you turn on "Background requests on" in Configure. poe.ninja's prices
load by themselves once your e-mail is saved.

## Hub

The Hub is a page the daemon serves to your browser, on this PC only. Its header links to Configure, the page with the settings.

|                                                                        | PoE1 | PoE2 |
| ---------------------------------------------------------------------- | :--: | :--: |
| **Economy**: poe.ninja's prices with their week                        | yes  | yes  |
| **My market**: your listings against the market, with what to reprice  | yes  | yes  |
| **Sales**: what you sold, and for how much                             | yes  | yes  |
| **Stash and Snapshots**: what the tabs you picked are worth, over time | yes  |  -   |

![The Hub's My market page: eight listings with the ask, the market's range, a verdict and the next price cut](.github/media/hub-my-market.png)

<details>
<summary>More pages: Economy, Stash</summary>

![The Hub's Economy page: currency and uniques with their price and the last seven days](.github/media/hub-economy.png)

![The Hub's Stash page: the worth of the tracked tabs over one evening, and the tabs](.github/media/hub-stash.png)

</details>

My market, Sales and Stash need your account name in Configure, and their watch turned on in the Hub under Jobs, as well as
"Background requests on" in Configure.

## Path of Building MCP server

The daemon runs Path of Building itself, without its window, and gives an AI assistant 21 tools for it over [MCP](https://modelcontextprotocol.io).
The assistant finds the words; the numbers come from Path of Building, for both games. You can ask, for example:

- Is this item better than mine, and what does it break? Which anoint, support gem or rune is best?
- I have four passive points: where do they go? How do I reach this keystone?
- Why do I die? Where does my life come from? Why did my damage drop when I took this off?
- Which of the numbers rest on something that is only ticked in the config?
- What can I buy for this slot within a budget? This one searches the trade site, so it needs the trade session.

![A chat: a player gives a build and a ring; the assistant answers that the ring breaks cold resistance, shows five numbers before and after, and names the best anoint](.github/media/mcp-chat.png)

The build is a made-up one and the chat is drawn, but the numbers are what `load`, `try` and `rank` answered for it.

To have only these tools, without the rest of Exile Workbench: [`apps/pob-mcp`](apps/pob-mcp/README.md), 17 of them, as a server that a client starts itself.

**Connect Claude Code**, in PowerShell, with the program running:

```powershell
$token = Get-Content "$env:LOCALAPPDATA\ExileWorkbench\daemon-token"
claude mcp add --transport http --scope user exile-workbench http://127.0.0.1:17860/pob/mcp --header "X-APT-Token: $token"
```

**Any other client** on this PC that takes a remote server with a header of its own needs the same three things:

| Setting   | Value                                                                        |
| --------- | ---------------------------------------------------------------------------- |
| Transport | streamable HTTP                                                              |
| Address   | `http://127.0.0.1:17860/pob/mcp`                                             |
| Header    | `X-APT-Token`, with the text of `%LOCALAPPDATA%\ExileWorkbench\daemon-token` |

The token is a secret, and the client keeps it in its own settings file.

### The `ew-pob` command line

The same commands without an assistant. After a build from source `ew-pob` lies in `apps\daemon\dist`, and it needs the program running:

```powershell
cd apps\daemon\dist
.\ew-pob help                                # all commands: try a change, rank items, explain a number, search upgrades, the best set for a budget, ...
.\ew-pob load --file C:\path\to\build.xml    # reads a build and gives its id
.\ew-pob defence --build_id <id>             # the smallest hit that kills this build
```

`--json` prints the data instead of the text.

## Browser extension

On [pobb.in](https://pobb.in), a middle click on an item, a jewel or a gem of a build opens its trade search in a new tab, for both games.
Which click it is and how strict the search is can be changed in the extension's popup. On poe.ninja's PoE1 economy pages a "Create Filter"
button makes a stash search for the items above a price.

![A made-up build on pobb.in: a click on a ring opened a trade search with the ring's four lines as minimum values](.github/media/extension-click-to-trade.png)

The page is drawn with a made-up build; the search and the note in the corner are the extension's own.

To install it in Chrome, after steps 1 to 3 of [Build from source](#build-from-source):

1. `pnpm --filter @exile-workbench/browser-ext build`
2. Open `chrome://extensions` and turn on Developer mode.
3. Press "Load unpacked" and take the folder `apps\browser-ext\.output\chrome-mv3`.

That is enough for pobb.in: it takes the current league by itself, and its popup lets you pick another. The poe.ninja prices need the program:
with Exile Workbench running, open the Hub's About page in the same browser, press "Pair the browser extension" and confirm it in the
extension's popup. Paired, it uses the program's league, and its searches count against the same rate limits as the program's own.

## Plugins

A plugin can add its own data, background jobs, a Hub page, a panel in the overlay and commands. It is a folder with a `plugin.json`
and a JavaScript entry, put into `%LOCALAPPDATA%\ExileWorkbench\plugins\<name>\`. It runs only after you enable it on the Hub's Plugins page.

> [!WARNING]
> A plugin runs with all rights of the program and there is no sandbox. Enable only code you trust.

To write one, start with [`packages/plugin-api`](packages/plugin-api/README.md) and the decision behind it, [ADR-0013](docs/adr/0013-plugins.md).

## What is missing

- **An installer and updates.** You build it, and you update it with `git pull` and a new build.
- **Other systems and languages.** Windows 10 or 11 on x64, and the English game client.
- **PoE2 in the Hub:** no stash pages.
- **Three Hub pages:** Item and Dust are not built yet, so the menu does not show them. Meta shows up once a plugin fills it, and none is published.
- **More than one account.** It works with your one trade-site account.

## Build from source

Path of Building's data is large: allow about 5 GB of disk and, on a fast line, half an hour.

1. Install the programs it needs, in any terminal:

   ```powershell
   winget install -e --id Git.Git
   winget install -e --id OpenJS.NodeJS.24
   winget install -e --id pnpm.pnpm
   winget install -e --id Microsoft.PowerShell
   winget install -e --id Rustlang.Rustup
   winget install -e --id Microsoft.VisualStudio.2022.BuildTools --override "--passive --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
   ```

   | Program    | Version                                                                        |
   | ---------- | ------------------------------------------------------------------------------ |
   | Node.js    | 24, not newer                                                                  |
   | pnpm       | 12; inside the repository it switches to 12.10.1 by itself                     |
   | PowerShell | 7.6 or newer                                                                   |
   | Rust       | rustup fetches 1.99.1 by itself; it needs the C++ build tools of the last line |

   Without Rust and the C++ tools the program still builds and prices items. It then has no backups, no price from the
   screen and no `ew-pob`.

2. Open a **new** PowerShell 7 window (`pwsh`) and get the code:

   ```powershell
   git clone https://github.com/exile-workbench/exile-workbench.git
   cd exile-workbench
   git submodule update --init --depth 1
   ```

   `--depth 1` matters: the four submodules are then a download of about 0.8 GB, with their whole history it is over 3 GB.

3. Install the packages, and fetch the Node.js that the daemon runs on:

   ```powershell
   pnpm install --frozen-lockfile
   node scripts/fetch-node.mjs
   ```

4. Build and start:

   ```powershell
   pwsh -File scripts/start-overlay.ps1
   ```

   The first start builds the Rust programs, the daemon and the overlay, which takes about five minutes. Later starts build only what changed.

To update: quit the program from its tray icon, then `git pull`, `git submodule update --init --depth 1`, and steps 3 and 4 again.

## First start

1. The program asks once which game you play, unless one is running. It lives in the tray, next to the clock.
2. A window called Configure opens and lists what is still missing. Type your **e-mail** under "Trade site", Contact, and press Save. The trade site asks every tool for a contact:
   it goes with each request to the trade site and the two price sources, and nowhere else.
3. Under "Trade session" press **Log in** and sign in on the Path of Exile site, or paste your `POESESSID` cookie. The league then fills in by itself.
4. Start the game, hold the cursor over an item and press <kbd>Ctrl</kbd> + <kbd>D</kbd> or <kbd>Caps Lock</kbd>.

<kbd>Shift</kbd> + <kbd>Space</kbd> in the game opens the overlay with its settings, where every key can be changed. The tray icon opens the
Hub and Configure, and switches between the games.

## Your data

Nothing is sent to us: there is no account with us, no telemetry and no server.

- `%LOCALAPPDATA%\ExileWorkbench` holds the settings, prices, listings, sales, logs and backups.
  [How to restore a backup](docs/store/backup-and-restore.md).
- The trade session is a file in that folder, `poesessid.dpapi`, encrypted by Windows for your Windows account.
- `%APPDATA%\ExileWorkbench-overlay`, and `ExileWorkbench-overlay-poe1` beside it, hold the overlay's windows and hotkeys.

[`SECURITY.md`](SECURITY.md) lists the main files, the sites that are contacted, and how to report a hole.

## For developers

It is one TypeScript monorepo (pnpm), with three small programs in Rust.

| Folder             | What                                                                                |
| ------------------ | ----------------------------------------------------------------------------------- |
| `apps/daemon`      | the background program and the Hub                                                  |
| `apps/overlay`     | the overlay: the two upstream overlays with our patches from `patches/`             |
| `apps/browser-ext` | the browser extension                                                               |
| `packages/`        | pricing, the trade client and its rate limits, storage, game data, Path of Building |
| `native/`          | Rust: backups, the screen reader, `ew-pob`                                          |
| `vendor/`          | the upstream projects, as submodules                                                |

How to test a change: [`CONTRIBUTING.md`](CONTRIBUTING.md). The decisions: [`docs/adr/`](docs/adr/README.md). What changed:
[`CHANGELOG.md`](CHANGELOG.md).

Ids like `S38 R7` in test names come from design notes that are not published; the name says what is checked.
`ADR-` ids are in `docs/adr/`.

## Credits

This program stands on other people's work:

- [Awakened PoE Trade](https://github.com/SnosMe/awakened-poe-trade) by SnosMe: the overlay itself and its PoE1 price window.
- [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2) by Kvan7: the PoE2 price window and item data.
- [Path of Building Community](https://github.com/PathOfBuildingCommunity) for [PoE1](https://github.com/PathOfBuildingCommunity/PathOfBuilding) and
  [PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2): every number of a build, and modifier and item tables.
- [poe.ninja](https://poe.ninja): currency and unique prices. Grinding Gear Games: the trade site's data.

Every part with its licence is in [`THIRD_PARTY.md`](THIRD_PARTY.md). Our own code is under the MIT licence, see [`LICENSE`](LICENSE).

Exile Workbench is a fan project. It is not affiliated with or endorsed by Grinding Gear Games.
