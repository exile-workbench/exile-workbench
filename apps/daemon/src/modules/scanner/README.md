# scanner (S29)

Re-fetches the stranger listings of recent PoE1 searches and records which of them vanished.

- Job `scanner-poe1`, defined while the PoE1 store is open: every 10 min, at most 3 queries first seen 30 min to 48 h
  ago, at most 10 listings each, paused while PoE2 runs, off until the section's `poe1Enabled`. Optional: a failed
  register marks its row `failed` and the start goes on.
- It only fetches: no search, at priority `background`, so the trade client's recorder writes the survivors to
  `listing_snapshots`. The module writes its two append-only tables, `scan_runs` and `scan_vanishes`.
- The scanner's own re-fetch rows never exclude a query: a query's earliest row decides whether it is picked. Listings
  of the trade section's `ownAccounts` are left out (letter case aside), and an empty list leaves out none. Queries
  never scanned come first, then the oldest scan.
- A partial answer judges nothing. Only a fetch that answered every asked id writes vanishes, one per null. An id with
  neither a listing nor a null (`unanswered`), and a refused, failed or cut fetch, writes a run `complete: 0` with a short error text (`client-error.ts`), never GGG's message.
- A listing vanishes once per league and query. A relisted id is not marked back.
- `scannerFor('poe1').vanishes(league, sinceMs)` is the read for grading and liquidity. PoE2 has no scanner.
