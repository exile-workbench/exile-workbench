# own-shop bodies: provenance

- `bodies.json` is written by hand from S12a R5, with placeholder accounts only (E-S12a-14). It was never produced by a run of `ownShopBody`.
- One comparison with the old pricer fixture `pricer: service-dotnet/tests/fixtures/poe2/shop-query.json` (sha256 `a3446b957ba354aa44cc0ce3cdcc189360ff66b30657464c7539d053ae772b8a`, read on 31 October 2026): `ownShopBody` answered all of its cases byte for byte, 6 of its `cases` array (`cursor: null` as `first`, `{ currency, amount }` as `after`, the empty-account case through the pure builder only) and 3 of its `tail` array (as `tail`): 9 compared, 9 equal.
- The command, run from a scratch script outside this repo, with the worktree root and the pricer root as arguments: `node compare-shop-query.mjs <repo root> <pricer root>/service-dotnet/tests/fixtures/poe2/shop-query.json`. It imports `packages/trade/src/client/own-shop.ts`, builds each case's page from its `cursor` and prints only the counts and the sha256.
- The old file names the user's handle, so it is not copied here.
