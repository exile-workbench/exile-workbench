# price

`POST /price`: the body, the configured league (`ctx.poe2League()`, never a request member or the
`x-apt-poe2-league` header), `buildInput` over the one GameData, then a refusal or the unique-candidates answer.

- Refusals use the contract's `PRICE_REFUSAL_STATUS`. Each is recorded once (`recordAsk`, kind `refused`).
- A failed GameData marks the module failed at register. Its route stays and answers 502 `upstream`.
- Candidates: `rateTableOf(ninja.view(league))` null answers 503 `no-rates`, else the pricing run's `candidatesRun`, recorded as `run`.
- `ninja-uniques.ts`: poe.ninja's stored prices of the candidates, and of an identified unique nobody lists,
  put on the answer after the run is recorded: no stored row, replay or grade holds them.
- A paid run goes through `ask.ts`: the 48 h cache, then one run at a time per game, league and search body.
- Settings: section `price`, `trade` = TradeOptions, read once at start.
- Own listings: every run's `ownAccounts` is the `trade` section's `ownAccounts` (`ctx.ownAccounts()`), empty = none excluded.
