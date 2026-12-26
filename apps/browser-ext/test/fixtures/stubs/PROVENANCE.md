# The e2e harness's trade stubs (S32 R18, R19)

provenance: hand-written for the e2e harness on 09.12.2026; no request to a GGG host was made, and no GGG markup, asset or
script is kept (`ADR-0009:58`).

| File              | Source                   | What it holds                                                                                                                                                                                                                                                                                                                           |
| ----------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `trade-poe1.html` | hand-written, 09.12.2026 | the PoE1 trade page's two requests: `POST /api/trade/search/Standard`, then `GET /api/trade/fetch/stub1,stub2?query=stubquery`                                                                                                                                                                                                          |
| `trade-poe2.html` | hand-written, 09.12.2026 | the same for PoE2: `POST /api/trade2/search/poe2/Standard`, then `GET /api/trade2/fetch/stub1,stub2?query=stubquery`                                                                                                                                                                                                                    |
| `answers.ts`      | hand-written, 09.12.2026 | the stub server's routes; the pacing headers are read at run time from the recorded tapes `packages/contracts/fixtures/trade/poe1-search.json`, `poe1-fetch.json` (PoE1), `packages/contracts/fixtures/trade2/r3.json`, `r5.json` (PoE2), and the 429 case from `packages/contracts/fixtures/bank/observe-429.json` (S2 AC2's counters) |

The answer bodies are minimal hand-written JSON: no item, account or seller data.
