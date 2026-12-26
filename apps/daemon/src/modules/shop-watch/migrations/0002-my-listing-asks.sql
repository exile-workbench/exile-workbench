-- S12a shop-watch, data: the my_listing_asks table, append-only, derived from the trade2 fetch archive lines (module shop-watch).
CREATE TABLE my_listing_asks (
  id INTEGER PRIMARY KEY,
  league TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  at_ms INTEGER NOT NULL,
  account TEXT,
  amount REAL,
  currency TEXT,
  price_type TEXT,
  indexed_at_ms INTEGER,
  archive_file TEXT NOT NULL,
  archive_offset INTEGER NOT NULL,
  archive_length INTEGER NOT NULL,
  result_index INTEGER NOT NULL
) STRICT;

CREATE INDEX my_listing_asks_league_listing_id_at ON my_listing_asks (league, listing_id, at_ms);
