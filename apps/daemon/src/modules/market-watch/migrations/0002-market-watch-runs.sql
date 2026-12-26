-- S12b market-watch, data: the market_watch_runs table, append-only, one row per price_checks row this module wrote (module market-watch).
CREATE TABLE market_watch_runs (
  check_id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  league TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT,
  verdict TEXT
) STRICT;

CREATE INDEX market_watch_runs_league_listing_check_idx ON market_watch_runs (league, listing_id, check_id);
