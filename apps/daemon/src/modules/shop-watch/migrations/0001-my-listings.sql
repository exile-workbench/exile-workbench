-- S12a shop-watch, data: the my_listings table, one row per own listing, its sightings and its gone stamp (module shop-watch).
CREATE TABLE my_listings (
  league TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  account TEXT NOT NULL,
  first_seen_ms INTEGER NOT NULL,
  last_seen_ms INTEGER NOT NULL,
  gone_at_ms INTEGER,
  gone_kind TEXT,
  gone_poll_id INTEGER,
  PRIMARY KEY (league, listing_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX my_listings_league_account_gone ON my_listings (league, account, gone_at_ms);
