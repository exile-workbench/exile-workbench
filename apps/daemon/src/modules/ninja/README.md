# ninja module

Keeps the configured PoE2 league's poe.ninja overviews (15 exchange types, 8 unique types) fresh and serves one view of them.
This file holds what the code cannot show.

## Who calls what

- `index.ts` is the module: `modules.ts` registers it after `bank`, `presence` and `jobs` (optional: a
  throwing register marks it failed, never the start). It provides the `ninja` peer (view, the pricing run reads,
  `passAgeMs`), which the status module reads per request. Its job is defined through `ctx.jobs.define`.
- `ninja-job.ts` composes the parts below into one ADR-0003 job (`@exile-workbench/workers`).
- A view read (`runtime.ts`) answers from memory. With no servable stored pass it calls the job's
  `runNow`, which shares the job's one gate: a read never downloads itself.
- `ee2-routes.ts`: `GET /ninja/ee2/namespace-map` and `GET /ninja/ee2/overview?league=`,
  behind the token, GET only. The overview reads the view, then the served row's payload once through
  `ctx.store.ninja.payloadOf`; the runtime keeps one blob per league keyed by row id. No servable stored pass,
  a held body or an unreadable payload answers 503 `{ ok: false, reason, error }`. The overlay's EE2 page
  reads these through the daemon client: nothing here or there asks the EE2 price host.
- `provides.uniquePrices`: a plugin's read of unique prices, off the newest stored row and never the view: it
  marks no interest and starts nothing. The price route asks it with the item's `base`: a price with no line of
  that base comes back marked `offBase`, one of a unique whose lines differ from copy to copy marked `linesVary`.
- `provides.ninja.uniquesAgeMs`: the served row's age when it read a unique type, for `/status`.

## One tick, in order

1. `start-read.ts` `guardTick`: until the league's newest row has read, retry the read once and yield.
2. `due.ts` `decideTick`: idle, drop the pass under way, or download at `click` / `background`.
3. While the pass and the pacing allow: one `download-step.ts` run (acquire, guarded send, observe,
   archive line, check). A fill sends up to 3 in a tick, a refresh 1.
4. A complete pass goes to `store-pass.ts` `submit`: `stored` ends the pass, `refused` fails the tick,
   `pending` (an insert in flight or the 300000 ms hold) yields.

## Invariants

- Every wait, pacing stamp, interest stamp and hold is monotonic (`ctx.clock.monoMs`). The wall clock
  stamps rows and ages them, nothing else. A wall step never moves a hold or the spacing.
- At most 3 downloads in any rolling 60000 ms, background ones 61000 ms apart (`pacingAllows`).
- One pass gives one row: one `insertPass` in flight, a refused row retried after 300000 ms.
- A Currency answer serves its rates `held` until a row holds them.
- `/status` parts read memory only: 0 store calls.
- A dropped pass (league change, interest lapse, a pass older than 1 h, stop) is never stored.
- A fill at `click` asks the 15 exchange types. A row that did not ask every type of the table (a fill, or a row
  from before a type was added) is refresh-due, so the next pass asks all 23 at `background` at once.
- The cold move: each stored pass empties `payload` of the league's rows past the newest 7 in the
  same write. A row with `payload` `''` still serves its `prices`. Its EE2 blob answers `unreadable-payload`.
  The archive lines stay the bodies' source.
