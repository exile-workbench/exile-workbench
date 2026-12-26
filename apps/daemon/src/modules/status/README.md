# status module

The daemon's status (S1 R18, R19, R26) and the Hub's logs routes (S15a).

- `GET /status`, open without a token: the strict `Status` built from synchronous in-memory reads
  (`build-status.ts`); a throwing part shows as its empty value with its owner module failed.
- `violations.ts` is the violation ledger: each GGG answer that fails its schema is counted per schema
  and logged at most once per schema per hour of the monotonic clock, never with its body.
- `routes-hub-logs.ts`: `GET /hub/data/logs/days` and `GET /hub/data/logs/lines` over the daemon's day
  files (S15a R12, R13, R17); the days take limit (1..3650, default 3650, newest first, TS-MOD-25).
- Owns no table.
