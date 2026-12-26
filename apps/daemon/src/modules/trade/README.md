# trade module

The daemon side of the trade client. Logic lives in
`@exile-workbench/trade`, this folder wires it.

- One client per game over the own transport, its status part, and the leagues read at start.
- `session-route.ts`: `POST /trade/session` stores the POESESSID through the session store.
- `account-route.ts`: `GET /trade2/account`, the session's account from GGG's `/my-account` page, read
  once per daemon run through the trade client and the bank.
- `adapters.ts` maps the bank peers, the session source and the store's archive onto the client's function
  types; `rate-headers.ts` taps the last `x-rate-limit-*` headers per family for EE2's own limiter.
- Owns the `listing_snapshots` table. Migrations in `migrations/`.
