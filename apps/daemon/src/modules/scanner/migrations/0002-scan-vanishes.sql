-- S29 scanner, data: the scan_vanishes table, append-only, one row per stranger listing a complete re-fetch no longer answered (module scanner).
CREATE TABLE scan_vanishes (
  id INTEGER PRIMARY KEY,
  vanished_at_ms INTEGER NOT NULL,
  league TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  query_id TEXT NOT NULL,
  scan_run_id INTEGER NOT NULL,
  last_seen_at_ms INTEGER NOT NULL,
  ask_amount REAL,
  ask_currency TEXT
) STRICT;

CREATE INDEX scan_vanishes_league_listing_id_idx ON scan_vanishes (league, listing_id);
CREATE INDEX scan_vanishes_league_vanished_at_ms_idx ON scan_vanishes (league, vanished_at_ms);
