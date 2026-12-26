# market-watch (S12b)

Reprices the user's unsold listings in the background, one job per game, and answers `GET /my-market`.

- Job `market-watch-poe2`: in-process, game `poe2`, every 30 min toward a 6 h ceiling, presence ignored. Enabled while
  the section's `enabled` is on, `trade.poe2League` is set and shop-watch watches an account. The bank's
  `background.enabled` is read by the bank itself: off, it refuses every background acquire and the tick answers
  `yielded`.
- Job `market-watch-poe1` (S28 R4), defined while the PoE1 store is open: the same passes over PoE1's store, league, shop and
  sales peers, stored poe.ninja pass and trade client, rows of origin `market-watch-poe1`, paused while PoE2 runs, off until
  the section's `poe1Enabled`. Its listing input (S28 R4a) is the row's own item text with the
  advanced headers rebuilt from its mod objects and checked against PoB1's affix table: a row with no readable text is
  a miss `archive` with no row, one that cannot be rebuilt a refused `unreadable-listing` row. The headers are unverified against
  a real in-game advanced copy. A cold start ranks by PoE1's
  learned liquidity (S30 R4); a background run asks no count oracle.
- A tick takes the queue's first 3 listings (oldest asked first, R3's 48 h window and the deferrals left out). A listing
  with a resendable source run replays its stored `queryBody` byte for byte (1 search, at most 20 ids fetched),
  then takes S4's currency sweep on PoE2 (S4 R48: at most 2 searches and 2 pages more; a failed one is a miss). It
  starts only while the bank has room for all its searches (3 on PoE2, 1 on PoE1), else the tick ends `yielded` with the
  listing undeferred. A listing without one takes a cold start through S4's ladder, as the tick's only pass, its input built from the
  archived trade2 row by game data's `buildListingInput` (E-S12b-6). It starts only while the bank has room for 5 searches, and the run ends at the room
  it started with, its sweeps included (R18): a price of what it has, never a refusal half-way. So a shop watch of more
  than 2 searches an hour holds cold starts back. When game data did not load, a cold start
  writes nothing and answers miss `no-input`.
- `buildListingInput` writes the archived row as the item's advanced copy and hands it to the price check's own `buildInput`:
  a class, a rune, enchant, crafted, desecrated or fractured line the price check reads is read here too, and there is no
  list of classes to extend (S12b's amendment of 13.12.2026). What is refused, each a refused row: what the price check
  itself refuses (Mageblood, an unrevealed modifier, an unidentified unique of several, an item of the
  currency exchange: `exchange-kind`), a stack above 1 (`stack-ask`: not known if its ask is for one piece or for all), and
  `unreadable-listing` for a row it cannot write (an item member or a modifier domain no recorded row carried, named by its path; an item GGG
  sends no class for, but waystones and trial coins; a summed line its mods do not add up to).
- A cut gem, a trial coin or a soul core is written as its Ctrl+D copy and costs one search (and the sweeps): by its
  name and what the price check asks of it (a gem: level, quality, sockets, corruption; a coin: its area level).
- A refused listing says why in My market's verdict column, in words (`refused.ts`, one per reason by type), and waits R3's
  48 h like any other run. Bump `LISTING_INPUT_VERSION` when a refused listing may build: an older refused row counts as
  no run.
- A listing only a poe.ninja pass can price (S19 D18) while that pass is under way or gave up a type writes no row and is
  deferred as `pass-incomplete`; after two such deferrals running (`pass-gap.ts`) it is answered as one with no line.
- Every pass writes one `price_checks` row (origin `market-watch`, kind `run` or `reprice`) through the price module's
  store API, with its `market_watch_runs` row, its `market_vanishes` rows and the deferral reset in one transaction.
  A miss doubles the listing's deferral from 2 to 32 intervals.
- Tables: `market_watch_deferrals` (mutable: misses, deferral, reason), `market_watch_runs` and `market_vanishes`
  (append-only).
- `GET /my-market?league=<id>` behind the token (`game=poe1` reads PoE1's store, 503 while it is not open): one row per listed own listing with its band, verdict and next cut; limit (1..10000, default 10000) keeps the first rows, and GET /hub/data/my-market/items takes the same query (TS-MOD-25).
  The cut is a hint only: nothing here changes a price in game.
- Settings section `market-watch`: `enabled` (false; an installation from before 26.12.2026 keeps true, S12b E-S12b-18), `poe1Enabled` (false), `cutPercent` (0..90, 10), `cutHours` (0..168, 12).
