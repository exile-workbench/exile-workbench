# Security

## Report a problem

Use GitHub's private report: the repository's **Security** tab, **Report a vulnerability**
(<https://github.com/exile-workbench/exile-workbench/security/advisories/new>). Please open no public issue for a hole.
Never put your `POESESSID`, your `daemon-token` file or a full log into a report.

There is no release yet, so only the newest commit of `main` gets fixes.

## What is stored, and where

All of it stays on your PC. There is no telemetry and no server of ours.

| Folder or file                          | What it holds                                                                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `%LOCALAPPDATA%\ExileWorkbench`         | the data folder of the background program (the "daemon")                                                                                   |
| `...\poesessid.dpapi`                   | your trade-site session, encrypted                                                                                                         |
| `...\daemon-token`                      | the secret local programs show to the daemon; see "The local server"                                                                       |
| `...\settings.json`                     | your settings, your contact e-mail and your account names, as plain text                                                                   |
| `...\state-poe1.db`, `state-poe2.db`    | price checks, your listings and sales, stash snapshots, not encrypted                                                                      |
| `...\archive`                           | the trade site's answers as they came, sellers' account names among them                                                                   |
| `...\logs`                              | the daemon's log                                                                                                                           |
| `...\pob`                               | the builds you loaded, and copies of the files it replaced                                                                                 |
| `...\grading`                           | reports on how good past prices were                                                                                                       |
| `...\vision\unsure`                     | pictures of the game window that the price from the screen could not read, only if you turn on keeping them; the last 100, at most 14 days |
| `...\plugin-crash.json`                 | the last crash with plugins on: which plugins, and the error                                                                               |
| `...\backups`                           | copies of the databases and the archive, for each game                                                                                     |
| `...\plugins`, `plugin-data`            | the plugins you put there, and their data                                                                                                  |
| `%APPDATA%\ExileWorkbench-overlay`      | the overlay's windows and hotkeys, PoE2                                                                                                    |
| `%APPDATA%\ExileWorkbench-overlay-poe1` | the same for PoE1                                                                                                                          |

Delete `poesessid.dpapi` to make the program forget your session. To end the session itself, log out on
pathofexile.com.

The daemon also reads the game's own log, `Client.txt`: PoE2's from the first start, while Path of Building is on, and that of both
games once a plugin is on. It finds a Steam install through the Windows registry and keeps the name, class, level and league of
each character it saw, party members among them, and when it saw it. To stop it, turn off "Read the characters from the game logs" under
"Characters" in Configure and restart the program.

## The trade session

- You sign in on pathofexile.com, in a window of the overlay that may show only that site and its Steam and Epic sign-in
  pages. The window keeps its cookies in memory, not in a file. You can also paste the `POESESSID` cookie by hand.
- The daemon encrypts the cookie with Windows' data protection (DPAPI) for your Windows account before it is written,
  reads it back and compares. Another Windows account, or the file on another PC, cannot decrypt it.
- The cookie is not written to the log, and the pages never show it again.
- It goes to pathofexile.com only.

This does not protect you from a program that already runs under your own Windows account: DPAPI decrypts for it too.

## Path of Building 2's login

Off by default. To load PoE2 characters by name, you can set "PoB2 settings file", under "Path of Building 2 settings" in Configure, to the `Settings.xml` of your own Path of
Building 2. The daemon then uses the login you gave that program:

- It reads the access token there and sends it to `api.pathofexile.com`, under Path of Building's client name `pob`.
- An expired one it renews at `www.pathofexile.com`, as Path of Building does, and **writes the new login into that `Settings.xml`**, after
  keeping a copy of the old file in `...\pob\copies`. It does so only while Path of Building 2 is closed, and the newest three copies stay.
- The login stands in `Settings.xml` and its copies as Path of Building stores it, not encrypted by us. It is not written to our log.

Leave the field empty and none of this happens.

## The local server

The daemon listens on `127.0.0.1` only, on port 17860 unless you change it. It refuses a request with a foreign `Host` or
`Origin`, and every request without the token from `daemon-token`, but for `GET /status`, the files of the Hub page and a
browser's `GET /`, which it sends on to the Hub.

**The token stops web pages, not programs on your PC.** The file is readable by your Windows account alone, but the Hub page carries the
token in its HTML, so any program that asks for `http://127.0.0.1:17860/hub/` gets it, one of another Windows account on the same
PC too. With it a program can do what the Hub can: read your prices, listings and sales, change settings and send trade requests in your
name. It cannot read the `POESESSID` back. On a PC you share with people you do not trust, do not run this program.

## Plugins

A plugin runs inside the daemon with all of its rights. **There is no sandbox**: it can read every file you can. A plugin runs
only after you enable it on the Hub's Plugins page. Enable only code you trust.

## What is contacted

By the daemon:

- `www.pathofexile.com`: the trade site and your account's pages.
- `api.pathofexile.com`: PoE2 characters, only with "PoB2 settings file" set.
- `poe.ninja`: prices.
- `web.poecdn.com`: GGG's currency exchange history, when poe.ninja has no PoE2 rates.
- A build site such as pobb.in, when you load a build by its link.

All but the build sites get your contact e-mail in the User-Agent. With no contact set, the daemon sends nothing to any
of them.

By the overlay, also with no contact set, and never with your contact:

- `web.poecdn.com`: item pictures.
- `i.imgur.com`: a picture of the map's layout, when you use the PoE1 map check on some maps.
- `www.pathofexile.com` and its Steam and Epic sign-in pages, in the sign-in window.
- A site you open by a button or key, such as a wiki, in your browser. Some of these links carry the item's text.

By the browser extension: `pobb.in` and `www.pathofexile.com`, the pages you use it on. It reads the trade site's rate-limit numbers
from your own searches there and tells them to the daemon. With no program paired it asks the
trade site for its two league lists, when you open its popup or
click an item on pobb.in, and at most once a day.

Requests to the trade site that nobody clicked for are off until you turn on "Background requests on" in Configure.
