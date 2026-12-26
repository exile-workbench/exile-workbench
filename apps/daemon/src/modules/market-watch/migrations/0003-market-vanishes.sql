-- S12b market-watch, data: the market_vanishes table, append-only, one row per stranger listing a complete same-modVector replay no longer saw (module market-watch).
CREATE TABLE market_vanishes (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  league TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  mod_vector TEXT NOT NULL,
  prior_check_id INTEGER NOT NULL,
  check_id INTEGER NOT NULL,
  ask_amount REAL,
  ask_currency TEXT,
  ask_chaos REAL,
  indexed TEXT
) STRICT;

CREATE INDEX market_vanishes_league_listing_mod_idx ON market_vanishes (league, listing_id, mod_vector);
