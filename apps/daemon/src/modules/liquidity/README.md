# liquidity (S13, S30)

Learns from each game's stored price runs how much a market grows when a stat is dropped, and hands that
view to the next run. One drain per open store: PoE2's always, PoE1's while `storeFor('poe1')` is Ok.

- A drain reads its own store's unconsumed `run` rows in id order (chunks of 50) and writes
  `liquidity_samples`, `mod_liquidity` and `liquidity_runs` into the same file. It starts after ready
  and again at each `learnSoon` of its game. One game never reads or writes the other's file.
- Peers: `liquidity` is PoE2's `{ view, learnSoon, status }`. `liquidityFor(game)` answers that same
  object for `poe2`, and for `poe1` the PoE1 drain's, undefined with no PoE1 store.
- A failed read stays in its drain: the log line, and for PoE1 the status member `error` (its code, never its text), null again
  after the next drain that ends with no failure. The module row stays `ready`.
- `daemon --rebuild liquidity [--game poe1]` rebuilds one game's tables from its runs and its `export-pg`
  seed lines, with the daemon stopped.
- PoE1 learning starts cold: the old PoE1 `mod_liquidity` seed is M3d (S30 Q2, D-S30-3).
