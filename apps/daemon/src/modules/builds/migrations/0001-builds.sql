-- S35 builds, data: build_runs, build_characters and build_sightings, upserted by old id from the export-pg build streams (module builds, S35 R11, R12).
CREATE TABLE build_runs (
  id INTEGER PRIMARY KEY,
  league TEXT NOT NULL,
  version TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  ok INTEGER,
  error TEXT,
  characters INTEGER,
  source TEXT NOT NULL
) STRICT;

CREATE TABLE build_characters (
  id INTEGER PRIMARY KEY,
  league TEXT NOT NULL,
  account TEXT NOT NULL,
  name TEXT NOT NULL,
  class TEXT,
  main_skill TEXT,
  level INTEGER,
  item_set_hash TEXT NOT NULL,
  payload TEXT NOT NULL,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  last_run_id INTEGER NOT NULL
) STRICT;

CREATE INDEX build_characters_league_account_name_last_seen_at_idx ON build_characters (league, account, name, last_seen_at);

CREATE TABLE build_sightings (
  run_id INTEGER NOT NULL,
  character_id INTEGER NOT NULL,
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (run_id, character_id)
) STRICT, WITHOUT ROWID;
