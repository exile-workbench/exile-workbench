-- S29 stash, data: the stash_snapshots table, one row per walk, closed once (closed_at_ms NULL = open) (module stash).
CREATE TABLE stash_snapshots (
  id INTEGER PRIMARY KEY,
  league TEXT NOT NULL,
  taken_at_ms INTEGER NOT NULL,
  complete INTEGER,
  total_chaos REAL,
  divine_chaos REAL,
  pass_at_ms INTEGER,
  tabs_walked INTEGER,
  error TEXT,
  closed_at_ms INTEGER
) STRICT;

CREATE INDEX stash_snapshots_league_taken_idx ON stash_snapshots (league, taken_at_ms);
