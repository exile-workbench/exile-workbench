# stash (S15d, S29)

Walks the user's tracked PoE1 stash tabs into snapshots with a wealth total, and registers the Hub's Wealth screens
`stash` and `snapshots` for PoE1 with no empty-state reason (`noData: {}`, S31). Optional: a failed register marks its row `failed`
and the start goes on.

- Job `stash-watch-poe1`, defined while the PoE1 store is open: every 10 min, paused while PoE2 runs, off until the
  section's `poe1Enabled`, with a PoE1 league and an own account. A scheduled tick skips while a complete snapshot is
  younger than 5 min, and with `onlyWhilePoe1Runs` while PoE1 is known closed. A Run now passes both skips.
- Every call names the account, so it goes through home only. A transport that is not ready ends the
  tick `yielded` with nothing written.
- A walk reads `tracked` once, at its start: a toggle during a walk applies to the next one. A `NormalStash` tab starts
  untracked.
- Nothing is written before the tab list answered whole. A list shorter than GGG's own count is no list. With no tab
  tracked no snapshot opens.
- The close is write-once. A refused or failed tab closes the snapshot incomplete with no total: a partial walk never
  reads as a smaller stash. Every call asks the list too: an answer naming another tab at the index (`tab moved`) and an
  item id read twice in the walk (`item repeated`) end it.
- Job `stash-prune-poe1`, hourly, always on: items past 7 days go, the last complete snapshot of each local day keeps its
  own, every header and total stays. At most 500 items per transaction, a pause after each; a stop leaves a marked
  snapshot (`stash_item_prunes`) the next run finishes.
- A snapshot a crash left open is closed `interrupted` at the next register, never resumed.
- Prices (`price.ts`) come off the raw blocks of the stored poe.ninja pass, whose download instant the snapshot keeps.
  A unique with several lines left takes the cheapest as `approx`. An unpriced item is `none` with no price, and the total
  is over the priced ones. Magic and rare items, and lines with a variant (bases, gems), match nothing, except a 3.30
  Viscera: its name and the one `Viscera` variant its listed modifier line reads as (numbers as `#`, S29 R14a); none or
  two variants matched leave it `none`. The modifier lines are read for the price and never stored.
- A pass over 30 min old is asked anew, one over 24 h old counts as none: the items stay `none`, the total is null.
- `PUT /stash/tabs/:id` is the only route that writes. Rows and log lines never hold the account.
- `GET /stash/tabs` and `PUT /stash/tabs/:id` take `limit` (1..1000, default 1000): the first tabs of the answer (TS-MOD-25).
- PoE2 stash waits on an open question (whether GGG's stash endpoints serve PoE2): `game=poe2` answers 404.
