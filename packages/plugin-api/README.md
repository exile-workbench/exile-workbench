# @exile-workbench/plugin-api

The types a plugin of Exile Workbench is written against (ADR-0013). Types only: nothing here runs.

- A plugin is a folder `<dataDir>\plugins\<name>\` with a `plugin.json` (`PluginManifest`) and an `.mjs` entry whose
  default export is a `PluginDefinition`. It runs once the user enabled it in the Hub.
- Its data lives in `<dataDir>\plugin-data\<name>\`: its `store.sqlite` (`PluginStore`, opened with
  `foreign_keys = ON`) and every file it writes. Removing the plugin's folder leaves its data.
- A plugin bundles its own zod and it must be zod 4: the daemon checks its `settings` schema by shape, not by
  `instanceof`.
- Every route sits under `/v1/plugins/<name>/` or `/hub/data/plugin-<name>/` and declares zod schemas for its input and
  every answer.
- API version: `api` in the manifest, one integer. A member added inside a major is optional and read by presence.
- Bank families: `ctx.trade.family({ name, window })` declares `plugin.<plugin>.<name>` during
  register. `ctx.trade.acquire(name, signal, { identity })` asks the bank for a grant on it at `background` and
  `ctx.trade.observe({ family: name, status, headers, identity })` reports the answer, with the same identity. Only the
  plugin's own declared names and the identities `own` (default) or the ones its `transports` handed are accepted, at
  `background` only; anything else throws `trade acquire: <rule>`. The grant carries no transport: the plugin sends
  on the transport it built for that identity. Declare the window under rule `''` or `self`: a later version's window then
  takes the old one's place at the next start, the spend kept; under any other rule both stay until the site answers
  with its own windows. When the saved windows carry other rules only (the site's, or an older declaration's under another
  name), the new window is not applied and the daemon logs `restore-declaration-not-applied` with the family, the saved
  windows and the declared one.
- Access restored: a 401 or 403 the plugin observed closes its family until the user's session changes or the
  daemon restarts, never for a time. Once a person restored access (signed in, passed a check), the plugin says so with
  `ctx.trade.accessRestored?.(name, { identity })` and the family may send again, at its pace; a 429's wait and a pause
  after invalid answers stay. Never call it on a timer, at start or because time has passed.
- Jobs: `ctx.jobs.define(spec)` does not start the job. A plugin that forgets `start()` stays idle; the
  daemon logs `plugin.job-not-started` with the plugin's and the job's name when the register window closes. The pattern:

  ```ts
  register: async (ctx) => {
    const job = ctx.jobs.define(spec);
    job.start();
    return { stop: async () => job.stop() };
  },
  ```

- A view in a built-in Hub screen: `slots` in the manifest,
  `[{ "slot": "market.meta", "games": ["poe2"], "page": "hub/meta.js", "assets": ["hub/meta.css"] }]`, with or without
  `hub`. The page's default export is `mount(element, hubApi, view)`: `hubApi` as a plugin screen's, `view` a
  `PluginView` (`slot`, `game`, `query`). It may answer a function (or a promise of one) that the Hub calls once when the
  view is left; a new game or query mounts it anew. Two plugins for one slot and game: the first by name is shown, the
  Plugins screen names it in the other's row. The `hub` and `slots` paths hold letters, digits, `_`, `-` and `.` only.
- Leagues: `ctx.leagues(game)` answers the held league list (`configured`, `listed`, `readAtMs`, `leagues`
  with `name`, `startAt`, `endAt`), null with no settings module. PoE2's list has no dates: both read null.
- The loaded build: `ctx.build?.(game)` answers `{ class, mainSkill, level, league?, loadedAtMs }` of the
  character the user last loaded with `load` and `character`, null when there is none. It is kept over a restart, never
  throws and may be called at any time, in a job's tick too. `class` is the ascendancy, the class while unascended;
  `mainSkill` is null when it is not known, and right after a first import it is the skill PoB took by itself.
- The characters: `ctx.characters?.(game)` answers `{ name, class, level, lastSeenAtMs, league?, build }` a
  character, the last seen first. `build` is `{ code, mainSkill, loadedAtMs }`, `code` being Path of Building's export
  code, for a character the user loaded with `load` and `character`: that one is certainly theirs. `build` is null for a
  name that was only seen in the game's client log. The log names party members in the same lines as the user, so treat
  such a one as "seen", never as theirs. Kept over a restart, never throws, may be called at any time.
- A build link: `await ctx.buildSite?.(link)` answers `{ ok: true, site, game, id, code, fetchedAt }` for a link
  of a build site the daemon reads (pobb.in, poe.ninja and six more), or `{ ok: false, code, message, retryAfterS? }`. It
  stands in the daemon's one line of that site with everybody else, so it can take up to 60 s, and two links of a plugin
  wait at most: a third gets `site-wait`. It never rejects.
- Met players: `ctx.agent.player?.((ask) => ...)`, during register, gives `load` with `ladder` the plugin's store of
  players: `ask` is `{ game, account, name }`, the answer `{ state: 'held', league, code, takenAtMs, changedAtMs }`,
  `{ state: 'no-code', metAtMs, reason, isAsked }` or `{ state: 'unknown', names }`. It is read from the plugin's own store at
  once, never awaited. One plugin has it, a second one is refused.
- Prices of uniques: `ctx.uniquePrices?.(game, names)` answers poe.ninja's prices by name from the pass the
  daemon stored last, `{ state: 'ready', league, downloadedAtMs, prices }`, or `{ state, league }` with why there are none.
  With `bases` over 1 the price is the cheapest of several: write it as "from". With `linesVary` it is one price for copies whose lines differ, and a copy can cost less or far more: write it as "about". Compare `league` with the one your data
  is of. PoE2 only. It sends nothing and never throws.
