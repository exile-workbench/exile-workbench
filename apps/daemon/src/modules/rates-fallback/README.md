# rates-fallback module (S37)

PoE2 rates for a price run when poe.ninja has none for the league: GGG's hourly currency-exchange digest first, live
bulk-exchange offers second. Behaviour: spec S37. This file holds what the code cannot show.

## Who calls what

- `index.ts` is the module: `modules.ts` registers it after `trade`, `ninja` and `ninja-poe1` and before `price`
  (optional: a throwing register marks it failed, never the start). Its one peer is `ratesFallback.ratesOf(league)`;
  only the price module reads it (S37 R12). It never wraps or replaces the `ninja` peer, so market-watch, sales-watch,
  stash and the agent rates door keep S8's table alone.
- `fallback-state.ts` holds the digest hour and the last exchange read in memory and is the tick of the in-process
  job `rates-fallback` (poe2, every 60000 ms, presence ignored; a `/status` row, the `enabled` setting turns it off,
  a refused grant yields, a failed read counts toward stand-down). A tick does nothing while poe.ninja has a table
  for the configured league.
- `digest-cycle.ts` asks `web.poecdn.com/api/currency-exchange/poe2/<hour>` on the `cdn` family through the guarded
  CDN transport (`ctx.trade.cdn`, the poe.ninja transport factory with GGG's CDN as its host), newest ended hour
  first, one hour back per 404, at most 4 hours.
- `exchange-refresh.ts` sends two bulk-exchange searches through the trade2 client (`exchange` family) at the
  caller's priority: the tick's `background`, only while the digest serves nothing for the league and a price check
  missed within 15 min; or a paid run's `click`/`agent` (R7a).
- R7a: the peer's `ratesNow(ask, signal)` (type `RatesAsk` in `define-module.ts`) is awaited by the price module's
  `marketNow` (`modules/price/market.ts`), which `paidRun` (`ask.ts`) calls instead of `marketFor`. A PoE2 miss starts one refresh per league (later misses join it), at most one per 120000 ms per
  league; the refresh runs under the module's stop signal, so an ask's cancel ends only its own wait.
- The pure reading of both sources (rates, servable ages, warning and refusal texts) is `packages/pricing/src/rates-fallback/`.

## Persisted

Only the wall ms of the last exchange refresh, in store meta `rates-fallback.exchange-at` (written before the
requests), so the 600000 ms spacing holds across a restart; a missing or future value waits the full spacing.
The rates themselves are memory only: after a restart the first tick reads one digest hour again (one CDN request).
