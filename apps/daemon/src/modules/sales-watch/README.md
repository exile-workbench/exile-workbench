# sales-watch (S12c)

Reads the account's merchant history twice an hour, one job per game, and keeps each game's sales ledger.

- Owns: job `sales-watch-poe2` (in-process, 30 min, doubling to 2 h on an unknown shape), the tables `merchant_sales` and `sold_stamps` (its migrations), `GET /sales`, and the peer `salesWatch` (`soldOf`, `soldMap`).
- S28: the job `sales-watch-poe1`, defined while the PoE1 store is open: the same tick over the PoE1 client's history, league, rates and store, paused while PoE2 runs, off until the section's `poe1Enabled`. `GET /sales?game=poe1` reads its ledger, `salesWatchFor(game)` a game's peer (`salesWatch` = PoE2's).
- The history budget is the account's, both games' together (`headroom.ts`): while both jobs are enabled, a tick with fewer than `min(3, backgroundMax)` background slots on the longest history window, or no window to read, answers `yielded` and logs `sales-watch.headroom`. With the other job off no gate applies.
- Both tables are append-only (no UPDATE, no DELETE). Neither is derived from the archive in M2 (E-S12c-15): a lost state file loses the ledger, and the backup is the only copy.
- A sale is only `soldOf`'s answer (`peer.ts`): the newest sold stamp, unless the listing's newest ask was indexed after it. A `vanished` or `delisted` stamp of shop-watch is never a sale (R16). Every reader of "sold" calls the peer.
- A stamp is written only for a ledger row the same transaction inserted, so a re-served record stamps nothing.
- The spend gate: no request without a shop-watch baseline and at least one own listing the peer does not read as sold.
- `background.enabled` is the bank's: with it off the bank refuses `background-off` and the tick answers `yielded`.
- The section `sales-watch` is `{ enabled, poe1Enabled }`, both default off until the user's live checks (E-S12c-6, L11).
