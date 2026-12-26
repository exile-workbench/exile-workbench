# ninja-poe1 module (S23)

Keeps the configured PoE1 league's poe.ninja dense overview (`/poe1/api/economy/current/dense/overviews`, APT's request)
fresh in the PoE1 file and serves it. Behaviour: spec S23 R25, R26, R30. This file holds what
the code cannot show.

## Who calls what

- `index.ts` is the module: `modules.ts` registers it after `ninja` and before `price` (optional). With
  `storeFor('poe1')` not Ok it is `off`: no job, no route, no peer.
- `job.ts` is the job's tick, defined through `ctx.jobs.define` (`ninja-poe1` row, 60000 ms interval). The tick paces
  itself: at most one send per 1800000 ms monotonic, only while presence reports PoE1 running or the `wanted` mark is set.
- `store-pass.ts` builds the `ninja_passes` row (D-S23P-3) and keeps the newest stored pass per league in memory.
- `route.ts`: `GET /ninja/poe1/dense?league=`, behind the token; it reads memory only and never sends.
- `provides.ninjaPoe1`: `latest(league)` (a status read, never marks), `asked(league)` (the read of every PoE1 ask: no pass younger than the window marks it wanted), `passAgeMs()`
  (wall ms since the stored row, read by the status module as `ninja.poe1PassAgeMs`).

## Invariants

- Every row and archive line goes to the PoE1 file (`storeFor('poe1')`): the PoE2 store, its league and its readers never
  see a PoE1 pass.
- Every send is one `ninja` grant at `background` and is observed once; every answer, a failure included (`body: null`),
  is one archive line in `archive\poe1\` before anything is stored.
- Only a 200 whose body splits into a supported block (`splitDense`, APT's `{"type":"` marker) is stored; anything else is
  logged and the last stored pass stays.
- PoE2's NOT NULL columns get neutral values: `exalted_per_divine` 0, `prices_v` 0, `prices` and `parts` `{}`, `missing`
  `[]`; `payload` is the body byte for byte and `currency_sha256` its sha256.
