# trade-proxy

S6 R24, X35. The overlay's `/trade2/*` routes over S3's client facade (`ctx.peers.trade2`), priority
`click`, origin `overlay`. Wiring only: S3 validates, grants, sends and archives.

| Route                            | S3 call                                                     |
| -------------------------------- | ----------------------------------------------------------- |
| `POST /trade2/search/{league}`   | `search`                                                    |
| `GET /trade2/fetch/{ids}?query=` | `fetch` (configured league), answers `{ result: listings }` |
| `POST /trade2/exchange/{league}` | `exchange`                                                  |
| `GET /trade2/data/leagues`       | `leagues`                                                   |
| `GET /trade2/data/stats\|items`  | `tradeData(name)`                                           |

- An `Ok` is 200 `application/json` with S3's parsed answer. Everything else is GGG's error shape
  `{ "error": { "code", "message" } }` by R24's table (`error-map.ts`).
- A league other than `ctx.poe2League()` is 400 before the client is asked. A body over 65536
  bytes (`PROXY_BODY_CAP_BYTES`, S6 R24 as amended 10.12.2026) is 413.
- No trade module (`peers.trade2` absent): every route answers 503, code 1, `trade module off`.
- Every answer, a refusal included, carries GGG's latest `x-rate-limit-*` headers of the route's
  family (the trade module's tap, `peers.tradeRateHeaders`), whoever spent them: one shared budget.
  A family GGG has not answered yet carries none.
- The fetch route is the wildcard `/trade2/fetch/*`: ten 64-character ids exceed the router's
  100-character parameter limit, which answers 414 unlogged. At most 10 ids (`FETCH_MAX_IDS`, one GGG
  fetch, so a call stays inside the overlay's trade hop): more is 400 before any grant.

## PoE1: APT's `/trade/*` routes (S22 R10-R12)

The same rules over the PoE1 client (`ctx.peers.tradeFor('poe1')`), the league checked against
`ctx.leagueOf('poe1')`. Main's `/proxy/` maps APT's `www.pathofexile.com/api/trade/<rest>` here (S24).

| Route                           | PoE1 client call                                                      |
| ------------------------------- | --------------------------------------------------------------------- |
| `POST /trade/search/{league}`   | `search` (`securable` only)                                           |
| `GET /trade/fetch/{ids}?query=` | `fetch` (configured league), answers `{ result: listings }`           |
| `POST /trade/exchange/{league}` | `exchange`                                                            |
| `GET /trade/data/leagues`       | `leagues` (`GET /api/leagues?type=main&realm=pc`, `PoeLeaguesAnswer`) |

- No `trade.poe1League` set: every route but `/trade/data/leagues` answers 400, code 2,
  `no PoE1 league configured`, before any grant; the leagues list answers, so APT can show it.
- No PoE1 client (the trade module off, or the PoE1 store failed at start): 503, code 1.
- A `/trade/*` answer carries the same family's rate headers as a `/trade2/*` one: one limiter.

- No settings, no state of its own.
