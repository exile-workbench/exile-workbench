# ADR-0009: Packaging, signing, localhost auth, secrets

Status: accepted.

## Packaging

- **One installer** for a player who is no programmer. Defaults work with no choice.
- **Velopack.** Upstream's `electron-updater` is removed from the vendored main by a patch.
  The daemon runs on a pinned `node.exe` (Node 24 LTS) bundled with the installer, not on
  Electron's Node: better-sqlite3 is built for Node's ABI, so no Electron rebuild exists (ADR-0010).
- **Signing: unsigned first, then SignPath Foundation.**
  - Azure Artifact Signing takes individual developers from the United States and Canada only.
  - SignPath Foundation is free for an OSI-licensed public project with defined roles and MFA.
  - Until then Windows shows SmartScreen's "Windows protected your PC" with "Run anyway", and Smart App Control, when on,
    blocks unsigned files.

## Localhost auth

- The daemon binds `127.0.0.1` only and refuses another bind address.
- **Host header check** against `127.0.0.1:<port>` / `localhost:<port>`. This blocks DNS rebinding.
- **Origin allow-list, exact.** The Hub's own origin, the overlay's origin and the browser extension's fixed id
  (`chrome-extension://<id>`, pinned by the manifest `key`). A foreign
  origin gets 403.
- **The token is always required**, from browsers and non-browsers alike. An allowed origin never
  replaces it. The header stays `X-APT-Token`, the kept agent-door contract (ADR-0004).
  It is read from a per-user file in the app data folder, created at first start with a user-only
  ACL. The daemon's own pages carry it in their HTML, so any program on the PC that asks for `GET /hub/` reads it, one of
  another Windows account too. The token stops web pages, not local programs.
- Open without a token: `GET /status` only.
- CORS answers only the allow-listed origins.

## Secrets

- POESESSID is stored encrypted with Windows DPAPI (`CryptProtectData`, user scope),
  called through koffi from the daemon. Electron's `safeStorage` is not used: the daemon owns secrets
  and is not an Electron process.
- The login window that captures the cookie hands it to the daemon, which writes it. The daemon
  decrypts it back and compares before it reports success.
- Secrets are never written to logs or `/status` (only the length and a presence flag).
- Every trade request carries the user's own identity: their cookie and their contact in the
  User-Agent. Without a contact the trade module does not start.

## Legal

- GGG ToS and the third-party tool policy: no game memory reading, no input automation, one request per user action
  for clicks. Background workers are off by default in the public build, poe.ninja's price downloads apart (S2 R31).
- The User-Agent carries a contact.
- No GGG assets in the repo.
