# hub module (S14)

Serves the Hub, the daemon's browser UI, on its own origin. Optional: a refused build listing marks the
row `off` with the reason, and `GET /hub/` answers 404 `the Hub is not built`.

- Documents: every `*.html` at the root of the Hub build, `index.html` at `/hub/`, the others at
  `/hub/<name>.html`. The token is written into the `ew-token` placeholder per answer, only for a
  top-level page load (`sec-fetch-site` absent, `none` or `same-origin`, `sec-fetch-dest` absent or
  `document`), with the R3 headers. `GET /hub` answers 308 to `/hub/`.
- Assets: one exact route per file under `assets/`, the listed type, the immutable cache headers.
- Open set: `openPaths(build)` lists the exact route urls the root guards pass without a token (`/`, `/hub`,
  `/hub/`, each document and asset, `/bus`), GET only. Never a prefix.
- Bus: `GET /bus` takes a WebSocket upgrade only (400 otherwise). The first frame is the auth frame
  within 2000 ms (4401), then push only (4400). 8 authenticated and 8 pending sockets (4429), inbound
  frames up to 1024 bytes (1009), a ping every 30000 ms. Stop closes every socket 1001 within 1000 ms.
- `ctx.hubHost` (the token and the root bus) is set on this module's context only.

Seams (spec S14, Hub seams):

- HS1: `ctx.hub.screen(screen)` registers, `GET /hub/screens` lists them in registration order.
- HS2: `apps/daemon/hub/src/screens.ts` maps each id to its component; the e2e check compares the sets.
- HS3: a screen's own routes are `/hub/data/<screen-id>/<name>`, token required.
- HS4: `ctx.bus.publish` / `telemetry` / `subscribe`; frames in `packages/contracts/src/hub/bus.ts`.
