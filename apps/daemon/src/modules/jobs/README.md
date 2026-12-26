# jobs module

The daemon side of S10's jobs. The job engine and the registry live in `@exile-workbench/workers`,
this folder wires them.

- Owns the one job registry of the daemon and hands it to other modules as the `workers` peer.
- Owns two tables: `job_runs` (one append-only row per ended child run, R10) and `job_state` (the
  durable state of a job, R16). Migrations in `migrations/`.
- `store-adapter.ts` maps the store's `JobsStore` to the registry's history and state ports and to
  the runs page: `JobRunDraft` to the `job_runs` columns, the insert's id back to the engine, a stored
  row to the contracts `JobRunRow`. A row with an unknown word reads as a store read error, a half-set
  progress pair as no progress.
- Routes (`routes.ts`, R20-R22): `GET /jobs` from memory (no store read, CR7), `GET /jobs/:name/runs`
  paged by `limit` (1..100, default 20) and `before` (an id), `POST /jobs/:name/run` and
  `POST /jobs/:name/stop`. Every refusal is the daemon's `ApiError` from its one handler: 404
  `not_found` with `details.job`, 400 `bad_request` for a refused query or body, 409 `conflict` with
  `details.job` and `details.reason`. The token guard of `createServer` runs before each route.
- Registry order: every module that defines a job registers after `jobs`.
- Deploy rule (R1, spec Q5): the daemon and the overlay ship from one commit, as `WorkerStatus`
  gained `kind` and `progress` and the overlay parses `/status` with the strict schema.
