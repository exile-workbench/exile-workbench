# shop-watch

Watches the user's own Merchant shop, one job per game, through the bank (spec S12a, spec S28).

## What it owns

- The job `shop-watch-poe2`: in-process, game `poe2`, hourly with a 3 h ceiling, presence ignored. Every request is
  priority `background`, origin `shop-watch-poe2`, through the S3 trade2 client.
- The job `shop-watch-poe1` (S28 R3), defined while the PoE1 store is open: the same tick over the PoE1 client, league and
  store, origin `shop-watch-poe1`, paused while PoE2 runs, off until the section's `poe1Enabled`.
- One background search an hour of the default identity, kept for the enabled jobs that have an own account and a league at start, through `bankKeepSearch` (S2 R34).
- Three tables, written only through `ctx.store.shopWatch`:
  - `shop_polls`: one row per walk, with the judge's decision, the collapse count and the stamp evidence.
  - `my_listings`: one row per own listing, its sightings and its gone stamp.
  - `my_listing_asks`: one row per fetched own listing, derived from the trade2 archive.
- The peer `ctx.peers.shopWatch` (`ShopWatchPeer`, declared in `@exile-workbench/store`): `account`, `listings` and
  `lastBaseline`. S12b and S12c read the shop only through it. `account` and `lastBaseline` answer from memory and
  change only after a poll committed. `ctx.peers.shopWatchFor(game)` answers a game's peer, `shopWatch` is PoE2's.

## Rebuild

`my_listings` and `shop_polls` are not derived: no archive replay rebuilds them, and a restored snapshot loses the
polls after it. `my_listing_asks` is derived (`myListingAsksDeriver`): S9's repair rebuilds it from the archive.

## Gone kinds

- `vanished`: absent from two complete enumerations in a row and present at the one before them. A vanish is not
  a sale: the listing may be sold, moved or taken down.
- `delisted`: stamped on a re-base (a confirmed collapse or a stale baseline). Never evidence of a price.

A re-sighting clears the stamp and logs `shop-watch.relisted`.

## Live check

The one live tick (AC38) is pre-registered in `prereg-s12a-shop-watch-live-tick.md`. No test or gate
leg sends a GGG request: every test runs on the scripted market or a transport written in the test.
