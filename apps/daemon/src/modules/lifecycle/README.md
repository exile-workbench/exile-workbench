# lifecycle module

The daemon's stop and restart doors (S7 R8, the Hub's restart).

- `POST /shutdown`, behind the token, answers `{ ok: true }` at once and starts the daemon's stop path.
- `POST /restart`, behind the token, the same, ending the process with `DAEMON_RESTART_EXIT_CODE` (75): the overlay's
  supervisor starts it again at once. A daemon no overlay watches stays stopped, as after `/shutdown`.
- Owns no table.
