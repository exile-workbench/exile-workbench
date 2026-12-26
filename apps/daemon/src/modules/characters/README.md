# characters module (S48 R35 to R38)

The characters of a game as one list: spec S48, the amendment of 20.12.2026.

- The peer `characters` joins two sources by name: the peer `loadedCharacters` of the pob module (the user's, with a
  build) and the names each game's client log showed. A name from the log alone is only "seen": the log names party
  members in the same lines as the user (the client-log notes).
- The job `characters` reads both logs every 30 s while they grow, up to every 5 min while they do not, and nothing while
  no plugin is ready, PoE2's while the pob module is on too (S40 R31). The parsing, the
  place in the file and the join are `packages/game-data`'s `characters` folder.
- The log stands where the setting `characters.clientLog.<game>` says, else in the `InstallLocation` of the game's Steam
  install in the registry (`log-place.ts`). A client installed without Steam needs the setting. A log that is not there is
  warned once, looked at again on each tick and its place searched for once an hour.
- `log-watch.ts` keeps the place and the names in the store's meta, `client_log:<game>`, in one value. It is written when
  a line named somebody or 1 MiB passed, so after a crash only lines that name nobody are read again.
- Nothing of the log but name, class, level, league and time is kept. The log lines `characters.log-unread`,
  `characters.seen-unread` and `characters.seen-not-kept` carry the game and the reason, no name.
- `characters.enabled` off: no log is read, the loaded characters alone are answered.
- Owns no table.
