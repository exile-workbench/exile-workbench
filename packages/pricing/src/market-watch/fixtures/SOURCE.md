# Source of reprice.json

A byte copy from the old pricer repo `old-pricer/` at commit
`6348fa105c959180e2e292a2d7d35c283bf39de6`, never edited.

| File           | Source                                                                      | sha256                                                             |
| -------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `reprice.json` | `contract-fixtures/reprice.json` (16,742 bytes, last changed in `8f3fa8bd`) | `e0fbd5fff600bfc112cf957cfd043ad81ed61435a3cb263e235a026de1bf2442` |

The old generator is `scripts/gen-contract-fixtures.mjs`, over the reference `ipc/reprice.ts`.
Its cases price the ask in chaos: `verdict.test.ts` runs them with chaos as the ask currency.
