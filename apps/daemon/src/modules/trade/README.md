# trade module

The daemon side of the trade client (S3 R3, R25, R26, R27; S22 R9; S27 R15, R20). Logic lives in
`@exile-workbench/trade`, this folder wires it.

- One client per game over the own transport, its status part, and the leagues read at start.
- `session-route.ts`: `POST /trade/session` stores the POESESSID through the session store (S3 R27).
- `account-route.ts`: `GET /trade2/account`, the session's account from GGG's `/my-account` page, read
  once per daemon run through the trade client and the bank (S16 R24).
- `adapters.ts` maps the bank peers, the session source and S5's archive onto the client's function
  types; `rate-headers.ts` taps the last `x-rate-limit-*` headers per family for EE2's own limiter (S6 R24).
- Owns the `listing_snapshots` table. Migrations in `migrations/`.
