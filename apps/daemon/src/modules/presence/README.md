# presence module

The game presence record (S1 R21).

- `POST /game/presence` takes the overlay's strict `GamePresenceReport`; its record is `/status.game`.
- `presence-record.ts` holds the one presence record of the daemon: the last accepted report with its
  receipt on both clocks.
- Owns no table.
