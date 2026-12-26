# PoE1 tapes (S22 AC3, S29)

The failure tapes the PoE1 client replays in `poe1-tapes.test.ts`. No PoE1 recording of these
answers exists, so each is a copy of its trade2 twin with the PoE1 path (spec constraints, "Tapes"):
the status, the headers and the body are the twin's byte for byte, only `path` names the PoE1 route. Each file names its twin in `"copies"`; the three `/api/leagues` failure tapes (fix
round W4) say `"copies": "synthetic"` and name their twin in `"twin"`, since their twins are
synthetic too. The leagues rows also read `poe1-html-403.json` and `poe1-429.json`: the client
classifies by status, headers and body, never by path.

| File                          | Copies                                                                                    | What                                                     |
| ----------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `poe1-429.json`               | `packages/trade/src/client/fixtures/synthetic/synthetic-429.json`                         | 429 with `retry-after: 60` and GGG's code 3 body         |
| `poe1-html-403.json`          | `packages/trade/src/client/fixtures/synthetic/synthetic-html-403.json`                    | Cloudflare's HTML 403                                    |
| `poe1-400-11-ids.json`        | `packages/contracts/fixtures/trade2/r6.json`                                              | 400 `Invalid query` (code 2), GGG's answer to 11 ids     |
| `poe1-leagues-401.json`       | `synthetic`, twin `packages/trade/src/client/fixtures/synthetic/synthetic-401.json`       | `/api/leagues` answering an `{error}` body (code 8, 401) |
| `poe1-leagues-502.json`       | `synthetic`, twin `packages/trade/src/client/fixtures/synthetic/synthetic-empty-502.json` | `/api/leagues` answering an empty 502                    |
| `poe1-leagues-bad-shape.json` | `synthetic`, twin `packages/trade/src/client/fixtures/synthetic/synthetic-result-x.json`  | `/api/leagues` answering a 200 that is no league list    |

## The stash answers (S29, D-S29-5)

`stash-list-4tabs.json`, `stash-tab-1.json`, `stash-tab-3.json` and `stash-bad-shape.json` are
synthetic (`"copies": "synthetic"`): no PoE1 stash answer is in the public repo. Their member names
are the ones the old service reads (`old: service-dotnet/src/Stash/StashParser.cs`,
`StashModels.cs`), their rate-limit headers the windows of the bank's `stash-items` seed
(`packages/trade/src/bank/constants.ts`, `STASH_ITEMS_SEED`), the account `Seller1#0001`. The list
holds four tabs, one `NormalStash`; `stash-bad-shape.json` is the list with a numeric `typeLine`.
S29's live check L12 replaces them with recordings. No live request was made for them.

The 200 answers (search, fetch, exchange, leagues) are not here: they live once in
`packages/contracts/fixtures/trade/` (`PROVENANCE.md` there), read by both the contract cases and
these tests. No live request was made for any tape.
