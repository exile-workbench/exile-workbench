# vision module (S39)

`POST /vision/read` names what the game draws but does not copy, and prices it by name. Behaviour:
spec S39 R15-R23 and "The program's contract". This file holds what the code cannot show.

## Who does what

- `reader.ts` runs `ew-vision.exe` once per read through S10's child runner (`runChild`): 3000 ms, then it is ended;
  the caller's hang-up, a newer read and the daemon's stop end it too. No child lives between reads.
- `apps/daemon/src/vision-output.ts` turns the whole stdout into lines or a refusal. One bad line refuses the read.
- `apps/daemon/src/vision-program.ts` finds the exe and checks its hash; the build (`tsdown.config.ts`) writes both files.
- `packages/vision` decides (a list, an item or "not sure"), with no price and no I/O.
- `prices.ts` prices an accepted name from the held poe.ninja passes: `peers.ninja` (PoE2), `peers.ninjaPoe1` (PoE1). It
  touches neither a trade client nor the bank.
- A gem of a list with no price there carries `ask`, the item text of `gemTextOf` (game-data). The overlay sends it to `POST /price`
  itself after the list is drawn (R26, `apps/overlay/src/main/gem-prices.ts`) and makes the list anew with
  `listAnswerOf` (contracts), the same function `answer.ts` makes it with.
- `answer.ts` joins both, and `loggedOf` is the only text of a read that may reach the log.

## Off

The module is `off` and its route answers `not-sure` with reason `off` when the switch `vision.enabled` is off (the
default), when `ew-vision.exe` or `ew-vision.sha256` beside `daemon.mjs` is missing, when the exe is not the file the hash
names, and when `--check` at the start cannot run, fails or says the PC has no English recogniser (log line
`vision.check-failed`). `ew-vision.sha256` is the exe's sha256 in lower-case hex; the build that ships the exe writes it.
The overlay's Alt+G still answers then: its press shows the route's reason (`apps/overlay/src/main/screen-price.ts`).

## Edges

- A new switch value applies after a restart: the program file is checked once, at register.
- With `vision.keepUnsure` on (R24, D-S39-7) the program gets `--keep-unsure <data dir>` and a piped stdin. It waits after
  `done` or `bad-picture`; the decision is made then, once, and `keep` is said for a "not sure" alone, `drop` for any
  other. The picture never reaches the daemon. With the switch off the child has no stdin and no flag.
- A picture that could not be written, or whose program hung after the verdict, is the log line `vision.keep-failed`; the
  answer stands.
- `kept-pictures.ts` drops the pictures past 14 days at each start, with the switches off too.
