# price

`POST /price` (S6 R22): the body (S1 R11), the configured league (`ctx.poe2League()`, never a request member or the
`x-apt-poe2-league` header), `buildInput` over the one GameData, then a refusal or the unique-candidates answer.

- Refusals use S1's `PRICE_REFUSAL_STATUS`. Each is recorded once (`recordAsk`, kind `refused`).
- A failed GameData marks the module failed at register. Its route stays and answers 502 `upstream`.
- Candidates: `rateTableOf(ninja.view(league))` null answers 503 `no-rates`, else S4's `candidatesRun`, recorded as `run`.
- `ninja-uniques.ts` (S6 R49, R50): poe.ninja's stored prices of the candidates, and of an identified unique nobody lists,
  put on the answer after the run is recorded: no stored row, replay or grade holds them.
- An input that needs a paid run is Task 26's (`ask.ts`, single-flight). Until then it answers 502 `upstream`.
- Settings: section `price`, `trade` = TradeOptions, read once at start.
- Own listings: every run's `ownAccounts` is the `trade` section's `ownAccounts` (`ctx.ownAccounts()`, S4 R36), empty = none excluded.
